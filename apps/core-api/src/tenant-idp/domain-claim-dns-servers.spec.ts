import { createSocket, type Socket } from 'node:dgram';
import type { AddressInfo } from 'node:net';
import type { AppConfigService } from '@landfall/config';
import type { AuditService } from '@landfall/observability';
import type { PrismaService } from '@landfall/persistence';
import { verificationRecordName, verificationRecordValue } from '@landfall/tenant-idp';
import { DomainClaimService } from './domain-claim.service';

/**
 * A one-zone DNS server: answers a TXT query for each name in `records`, NXDOMAIN for any
 * other. Enough of RFC 1035 for Node's resolver, and nothing more.
 */
function startTxtServer(records: Record<string, string>): Promise<Socket> {
  const socket = createSocket('udp4');
  socket.on('message', (query, peer) => {
    // Question name: length-prefixed labels from offset 12, ended by a zero byte.
    const labels: string[] = [];
    let i = 12;
    while (query[i] !== 0) {
      const len = query[i]!;
      labels.push(query.subarray(i + 1, i + 1 + len).toString('ascii'));
      i += len + 1;
    }
    const questionEnd = i + 5; // zero byte + QTYPE + QCLASS
    const name = labels.join('.').toLowerCase();
    const text = records[name];
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2); // ID
    header.writeUInt16BE(text === undefined ? 0x8183 : 0x8180, 2); // response, RD+RA, NXDOMAIN or NOERROR
    header.writeUInt16BE(1, 4); // QDCOUNT
    header.writeUInt16BE(text === undefined ? 0 : 1, 6); // ANCOUNT
    const question = query.subarray(12, questionEnd);
    const parts = [header, question];
    if (text !== undefined) {
      const rdata = Buffer.concat([Buffer.from([Buffer.byteLength(text)]), Buffer.from(text, 'ascii')]);
      const answer = Buffer.alloc(12);
      answer.writeUInt16BE(0xc00c, 0); // pointer to the question name
      answer.writeUInt16BE(16, 2); // TXT
      answer.writeUInt16BE(1, 4); // IN
      answer.writeUInt32BE(60, 6); // TTL
      answer.writeUInt16BE(rdata.length, 10);
      parts.push(answer, rdata);
    }
    socket.send(Buffer.concat(parts), peer.port, peer.address);
  });
  return new Promise((resolve) => socket.bind(0, '127.0.0.1', () => resolve(socket)));
}

// `DOMAIN_CLAIM_DNS_SERVERS` points verification at a local DNS server, so a laptop can
// prove a test domain (a local identity provider's `*.test` users) that no public DNS holds.
describe('DomainClaimService — the TXT lookup and DOMAIN_CLAIM_DNS_SERVERS', () => {
  const domain = 'landbright.test';
  const token = 'tok_local_proof';
  let dns: Socket;
  let server: string;

  beforeAll(async () => {
    dns = await startTxtServer({ [verificationRecordName(domain)]: verificationRecordValue(token) });
    server = `127.0.0.1:${(dns.address() as AddressInfo).port}`;
  });

  afterAll(() => dns.close());

  function serviceWith(servers: string[]): { lookupProves(domain: string, token: string): Promise<boolean> } {
    const config = { domainClaimDnsServers: servers } as unknown as AppConfigService;
    return new DomainClaimService(config, {} as PrismaService, {} as AuditService) as never;
  }

  it('proves a claim through the configured server', async () => {
    await expect(serviceWith([server]).lookupProves(domain, token)).resolves.toBe(true);
  });

  it('does not prove a claim whose token the record does not carry', async () => {
    await expect(serviceWith([server]).lookupProves(domain, 'tok_someone_else')).resolves.toBe(false);
  });

  it('does not prove a domain the server has no record for', async () => {
    await expect(serviceWith([server]).lookupProves('other.test', token)).resolves.toBe(false);
  });

  it('asks the system resolver when no server is configured (and .test never resolves there)', async () => {
    await expect(serviceWith([]).lookupProves(domain, token)).resolves.toBe(false);
  });
});
