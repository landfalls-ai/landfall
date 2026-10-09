// tenant-isolation.spec.ts — feature 046, SC-001/SC-011/SC-015.
//
// The isolation proof, asserted AT THE OUTBOUND BOUNDARY.
//
// The spec is emphatic about this: "asserted at the boundary the call actually
// left through, not by inspecting configuration". That is not pedantry — the bug
// class this feature fixes is precisely CONFIGURATION THAT LOOKED RIGHT AND WAS
// NOT USED. Three module-scope registries were each built from correct-looking
// config; the defect was that the config was global. A test that reads
// configuration back would have passed against the broken code.
//
// So these tests intercept the AWS SDK's own `requestHandler` on the client the
// plugin actually constructed, and assert on the HOST and CREDENTIAL of the
// request that left the process.

import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import {
  AwsIntegrationAdapter,
  InMemoryConfigStore,
  type StsClientFactory,
  type StoredIntegrationWithSecrets,
} from '@landfall/integrations';
import { TenantCredentialResolver } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

/** What actually left the process, per call. */
interface SentRequest {
  hostname: string;
  authorization: string;
}

const sent: SentRequest[] = [];

/**
 * Replace the SDK's HTTP layer on every client the plugin built. This is the
 * lowest point in the stack that is still ours: below it is a socket, above it
 * is the very machinery under test.
 */
function interceptOutbound(plugin: unknown): void {
  const clients = Object.values(plugin as Record<string, unknown>).filter(
    (v): v is { config: { requestHandler: unknown } } =>
      typeof v === 'object' && v !== null && 'config' in (v as object),
  );
  for (const client of clients) {
    client.config.requestHandler = {
      handle: (request: { hostname: string; headers: Record<string, string> }) => {
        sent.push({
          hostname: request.hostname,
          authorization: request.headers.authorization ?? request.headers.Authorization ?? '',
        });
        return Promise.resolve({
          response: { statusCode: 200, headers: {}, body: undefined },
        });
      },
      updateHttpClientConfig: () => undefined,
      httpHandlerConfigs: () => ({}),
    };
  }
}

function awsConnection(
  connectionId: string,
  endpoint: string,
  accessKeyId: string,
  over: Record<string, unknown> = {},
): StoredIntegrationWithSecrets {
  return {
    integrationId: 'aws',
    connectionId,
    configured: true,
    nonSecrets: { authMode: 'keys', region: 'us-east-1', endpoint, accessKeyId, ...over },
    secretKeys: ['secretAccessKey'],
    secrets: { secretAccessKey: `secret-for-${accessKeyId}` },
    configuredAt: '2026-08-02T00:00:00.000Z',
  };
}

/** STS double for the assumed-role case, so nothing touches the network. */
const stsFactory: StsClientFactory = () => ({
  send: ((command: { constructor: { name: string } }) => {
    if (command.constructor.name === 'AssumeRoleCommand') {
      return Promise.resolve({
        Credentials: {
          AccessKeyId: 'ASIA-ASSUMED',
          SecretAccessKey: 'temp-secret',
          SessionToken: 'temp-token',
        },
      });
    }
    return Promise.resolve({ Account: '111122223333' });
  }) as never,
});

function build() {
  const store = new InMemoryConfigStore();
  const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter(stsFactory));
  return { store, resolver, registry: new TenantPluginRegistry(resolver, store) };
}

/** Resolve, patch the transport, then invoke — so the assertion is on the wire. */
async function readThrough(
  resolver: TenantCredentialResolver,
  registry: TenantPluginRegistry,
  tenantId: string,
  connectionId?: string,
): Promise<void> {
  const resolved = await resolver.resolve(tenantId, 'cloudwatch', connectionId);
  if (resolved.status !== 'ok') throw new Error(`expected a resolution, got ${resolved.status}: ${resolved.reason}`);
  interceptOutbound(resolved.registry.get('cloudwatch'));
  await registry.invoke(
    'cloudwatch',
    'describeLogGroups',
    {},
    { tenantId, actorId: 'actor', ...(connectionId ? { connectionId } : {}) },
  );
}

beforeEach(() => {
  sent.length = 0;
});

describe('SC-001 — two organizations read only their own AWS, asserted on the wire', () => {
  it('each call leaves for its own endpoint', async () => {
    const { store, resolver, registry } = build();
    await store.save(ORG_A, awsConnection('default', 'http://org-a.aws.test', 'AKIA-ORG-A'));
    await store.save(ORG_B, awsConnection('default', 'http://org-b.aws.test', 'AKIA-ORG-B'));

    await readThrough(resolver, registry, ORG_A);
    await readThrough(resolver, registry, ORG_B);

    expect(sent).toHaveLength(2);
    expect(sent[0].hostname).toBe('org-a.aws.test');
    expect(sent[1].hostname).toBe('org-b.aws.test');
  });

  it('each call is SIGNED with its own credential — SC-001\'s "never another organization\'s credentials"', async () => {
    const { store, resolver, registry } = build();
    await store.save(ORG_A, awsConnection('default', 'http://org-a.aws.test', 'AKIA-ORG-A'));
    await store.save(ORG_B, awsConnection('default', 'http://org-b.aws.test', 'AKIA-ORG-B'));

    await readThrough(resolver, registry, ORG_A);
    await readThrough(resolver, registry, ORG_B);

    // SigV4 puts the access key id in the Credential= scope of the Authorization
    // header. Asserting on it proves the SIGNING key was per-organization, which
    // configuration inspection cannot.
    expect(sent[0].authorization).toContain('AKIA-ORG-A');
    expect(sent[0].authorization).not.toContain('AKIA-ORG-B');
    expect(sent[1].authorization).toContain('AKIA-ORG-B');
    expect(sent[1].authorization).not.toContain('AKIA-ORG-A');
  });
});

describe('SC-011 — one organization, two AWS accounts, on the wire', () => {
  it('a read against each connection reaches the right account', async () => {
    const { store, resolver, registry } = build();
    await store.save(ORG_A, awsConnection('production', 'http://prod.aws.test', 'AKIA-PROD'));
    await store.save(ORG_A, awsConnection('staging', 'http://staging.aws.test', 'AKIA-STAGING'));

    await readThrough(resolver, registry, ORG_A, 'production');
    await readThrough(resolver, registry, ORG_A, 'staging');

    expect(sent[0].hostname).toBe('prod.aws.test');
    expect(sent[0].authorization).toContain('AKIA-PROD');
    expect(sent[1].hostname).toBe('staging.aws.test');
    expect(sent[1].authorization).toContain('AKIA-STAGING');
  });

  it('with two connections and none named, NOTHING leaves the process at all', async () => {
    const { store, registry } = build();
    await store.save(ORG_A, awsConnection('production', 'http://prod.aws.test', 'AKIA-PROD'));
    await store.save(ORG_A, awsConnection('staging', 'http://staging.aws.test', 'AKIA-STAGING'));

    const result = await registry.invoke('cloudwatch', 'describeLogGroups', {}, { tenantId: ORG_A, actorId: 'a' });

    expect(result.error).toContain('ambiguous');
    expect(sent).toHaveLength(0); // refused before any network call — FR-023
  });
});

describe('SC-015 — two accounts by two different METHODS', () => {
  it('a static-key connection and an assumed-role connection each reach the right account', async () => {
    const { store, resolver, registry } = build();
    await store.save(ORG_A, awsConnection('by-keys', 'http://keys.aws.test', 'AKIA-STATIC'));
    await store.save(ORG_A, {
      integrationId: 'aws',
      connectionId: 'by-role',
      configured: true,
      nonSecrets: {
        authMode: 'role',
        region: 'us-east-1',
        endpoint: 'http://role.aws.test',
        roleArn: 'arn:aws:iam::444455556666:role/LandfallRead',
      },
      secretKeys: ['externalId'],
      secrets: { externalId: 'ext-1' },
      configuredAt: '2026-08-02T00:00:00.000Z',
    });

    await readThrough(resolver, registry, ORG_A, 'by-keys');
    await readThrough(resolver, registry, ORG_A, 'by-role');

    expect(sent[0].hostname).toBe('keys.aws.test');
    expect(sent[0].authorization).toContain('AKIA-STATIC');

    // The role connection signs with the SHORT-LIVED credentials STS returned —
    // which is the whole point of FR-026(b): the customer never handed over a
    // long-lived key, and what Landfall holds expires on its own.
    expect(sent[1].hostname).toBe('role.aws.test');
    expect(sent[1].authorization).toContain('ASIA-ASSUMED');
    expect(sent[1].authorization).not.toContain('AKIA-STATIC');
  });
});

function coralogixConnection(apiKey: string, apiBase: string): StoredIntegrationWithSecrets {
  return {
    integrationId: 'coralogix',
    connectionId: 'default',
    configured: true,
    // specs/107-url-read-time-revalidation: an explicit `apiBase` override —
    // Coralogix keeps the STRICT 'public-only' AddressPolicy tier (E1), and
    // its default host construction from `domain` would otherwise be the
    // real `api.<domain>` (a genuine public host), which the read-time guard
    // (`guardedFetch`) would really dial. `coralogixApiBase`'s override-wins
    // precedent (`libs/signals/src/plugins/coralogix/factory.ts`, story #277
    // R4) is exactly how a test harness points the tenant-resolved path at a
    // local server instead.
    nonSecrets: { domain: 'coralogix.com', apiBase },
    secretKeys: ['apiKey'],
    secrets: { apiKey },
    configuredAt: '2026-08-09T00:00:00.000Z',
  };
}

// specs/107-url-read-time-revalidation (epic #331): `TenantCredentialResolver` now guards
// 'coralogix' reads with a REAL address/scheme re-validation (`guardedFetch`, never
// interceptable by stubbing `globalThis.fetch` — it dials `node:http`/`node:https` directly). So
// this proof now runs against TWO real local `node:http` servers on loopback (permitted by the
// guard's own dev-exemption when `nodeEnv` is not `'production'`, which `build()`'s resolver
// leaves unset) — the SAME "asserted at the boundary the call actually left through" standard
// this file's own header comment sets, just with a real socket standing in for "the wire" instead
// of a global-fetch stub (which the guard bypasses entirely).
describe('SC-001-coralogix — two organizations, two Coralogix keys, on the wire', () => {
  it('each read leaves for its own host, signed with its own key', async () => {
    const captured: { server: 'a' | 'b'; url?: string; authorization: string }[] = [];
    const makeServer = (tag: 'a' | 'b'): Server =>
      createServer((req, res) => {
        captured.push({ server: tag, url: req.url, authorization: req.headers.authorization ?? '' });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ result: [] }));
      });
    const serverA = makeServer('a');
    const serverB = makeServer('b');
    const listen = async (server: Server): Promise<number> => {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      return (server.address() as AddressInfo).port;
    };
    const portA = await listen(serverA);
    const portB = await listen(serverB);

    try {
      const { store, resolver, registry } = build();
      await store.save(ORG_A, coralogixConnection('cxtp-org-a', `http://127.0.0.1:${portA}`));
      await store.save(ORG_B, coralogixConnection('cxtp-org-b', `http://127.0.0.1:${portB}`));

      const a = await resolver.resolve(ORG_A, 'coralogix');
      const b = await resolver.resolve(ORG_B, 'coralogix');
      if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both resolutions to succeed');

      await registry.invoke('coralogix', 'query', { query: 'source logs' }, { tenantId: ORG_A, actorId: 'a' });
      await registry.invoke('coralogix', 'query', { query: 'source logs' }, { tenantId: ORG_B, actorId: 'b' });

      expect(captured).toHaveLength(2);
      // Each tenant's read reached ONLY its own server.
      expect(captured[0].server).toBe('a');
      expect(captured[0].url).toBe('/api/v1/dataprime/query');
      expect(captured[0].authorization).toBe('Bearer cxtp-org-a');
      expect(captured[1].server).toBe('b');
      expect(captured[1].url).toBe('/api/v1/dataprime/query');
      expect(captured[1].authorization).toBe('Bearer cxtp-org-b');
      // Never each other's key.
      expect(captured[0].authorization).not.toContain('cxtp-org-b');
      expect(captured[1].authorization).not.toContain('cxtp-org-a');
    } finally {
      await new Promise<void>((resolve) => serverA.close(() => resolve()));
      await new Promise<void>((resolve) => serverB.close(() => resolve()));
    }
  });
});

describe('SC-002/FR-028 — no environment credential can reach the wire', () => {
  it('a process AWS_ACCESS_KEY_ID does not sign a tenant read', async () => {
    const previous = process.env.AWS_ACCESS_KEY_ID;
    process.env.AWS_ACCESS_KEY_ID = 'AKIA-PROCESS-WIDE';
    try {
      const { store, resolver, registry } = build();
      await store.save(ORG_A, awsConnection('default', 'http://org-a.aws.test', 'AKIA-ORG-A'));
      await readThrough(resolver, registry, ORG_A);
      expect(sent[0].authorization).toContain('AKIA-ORG-A');
      expect(sent[0].authorization).not.toContain('AKIA-PROCESS-WIDE');
    } finally {
      if (previous === undefined) delete process.env.AWS_ACCESS_KEY_ID;
      else process.env.AWS_ACCESS_KEY_ID = previous;
    }
  });
});
