// buzz-adapter.contract-spec.ts — the Buzz IntegrationAdapter's verify() through
// an injected relay client: no network, no key ever leaves the test. Covers the
// three refusals (bad relay URL, bad channel id, no identity yet), the connected
// answer, and the "not admitted" translation of a 401/403.
import { RelayHttpError, type RelayClient } from '@landfall/buzz-bridge';
import { BuzzIntegrationAdapter, isAcceptableRelayUrl } from '../src';

const CHANNEL = '11111111-2222-4333-8444-555555555555';
const SECRET = 'a'.repeat(64);
const ctx = { tenantId: '00000000-0000-4000-8000-000000000001' };

function fakeRelay(behaviour: 'ok' | 'denied' | 'down'): RelayClient {
  return {
    publish: async () => {
      throw new Error('verify must never publish');
    },
    query: async () => [],
    count: async () => {
      if (behaviour === 'denied') throw new RelayHttpError(403, '/count', 'not a member');
      if (behaviour === 'down') throw new Error('ECONNREFUSED');
      return 7;
    },
  };
}

describe('BuzzIntegrationAdapter', () => {
  it('describes itself as a chat provider with non-secret addressing only', () => {
    const a = new BuzzIntegrationAdapter();
    expect(a.id).toBe('buzz');
    expect(a.capabilities).toEqual(['chat']);
    expect(a.configSchema.fields.map((f) => f.key)).toEqual(['relayUrl', 'channelId']);
    expect(a.configSchema.fields.some((f) => (f.type as string) === 'secret')).toBe(false);
  });

  it('refuses an http relay outside test, and accepts https', () => {
    expect(isAcceptableRelayUrl('https://acme.communities.buzz.xyz')).toBe(true);
    expect(isAcceptableRelayUrl('http://localhost:8084')).toBe(false);
    expect(isAcceptableRelayUrl('http://localhost:8084', true)).toBe(true);
    expect(isAcceptableRelayUrl('not a url')).toBe(false);
  });

  it('fails closed before any relay call when addressing or identity is missing', async () => {
    const calls: string[] = [];
    const a = new BuzzIntegrationAdapter(() => {
      calls.push('client');
      return fakeRelay('ok');
    });
    expect((await a.verify({ relayUrl: 'ftp://x', channelId: CHANNEL, secretKey: SECRET }, ctx)).status).toBe('failed');
    expect((await a.verify({ relayUrl: 'https://r', channelId: 'nope', secretKey: SECRET }, ctx)).status).toBe('failed');
    const noKey = await a.verify({ relayUrl: 'https://r', channelId: CHANNEL }, ctx);
    expect(noKey.status).toBe('failed');
    expect(noKey.detail).toMatch(/no bot identity/);
    expect(calls).toEqual([]);
  });

  it('reports connected when the relay accepts a signed read', async () => {
    const a = new BuzzIntegrationAdapter(() => fakeRelay('ok'));
    const r = await a.verify({ relayUrl: 'https://r', channelId: CHANNEL, secretKey: SECRET }, ctx);
    expect(r).toMatchObject({ ok: true, status: 'connected' });
    expect(r.detail).toContain('7 messages');
  });

  it('translates a 401/403 into the add-member instruction', async () => {
    const a = new BuzzIntegrationAdapter(() => fakeRelay('denied'));
    const r = await a.verify({ relayUrl: 'https://r', channelId: CHANNEL, secretKey: SECRET }, ctx);
    expect(r.status).toBe('failed');
    expect(r.detail).toMatch(/bot member/);
  });

  it('surfaces a transport failure verbatim-but-short', async () => {
    const a = new BuzzIntegrationAdapter(() => fakeRelay('down'));
    const r = await a.verify({ relayUrl: 'https://r', channelId: CHANNEL, secretKey: SECRET }, ctx);
    expect(r).toMatchObject({ status: 'failed', detail: 'ECONNREFUSED' });
  });
});
