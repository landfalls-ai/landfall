// config-store.spec.ts — feature 018f: the store persists non-secret config + a
// configured status, and listings NEVER expose secret values.
import { InMemoryConfigStore, redact } from '../src';

describe('integration config store (feature 018f)', () => {
  it('save/get round-trips incl. secrets internally; list omits secret values', async () => {
    const store = new InMemoryConfigStore();
    await store.save('t-1', { integrationId: 'slack', connectionId: 'default', configured: true, nonSecrets: { defaultChannel: '#inc' }, secretKeys: ['botToken'], secrets: { botToken: 'xoxb-SECRET' }, configuredAt: '2026-07-23T00:00:00Z' });
    const full = await store.get('t-1', 'slack', 'default');
    expect(full?.secrets.botToken).toBe('xoxb-SECRET'); // internal use only (health check)

    const list = await store.list('t-1');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ integrationId: 'slack', configured: true, secretKeys: ['botToken'] });
    expect(JSON.stringify(list)).not.toContain('xoxb-SECRET'); // no secret value ever leaves
    expect((list[0] as { secrets?: unknown }).secrets).toBeUndefined();
  });

  it('redact() strips secret values', () => {
    const safe = redact({ integrationId: 'x', connectionId: 'default', configured: true, nonSecrets: {}, secretKeys: ['k'], secrets: { k: 'v' }, configuredAt: 'now' });
    expect((safe as { secrets?: unknown }).secrets).toBeUndefined();
    expect(safe.secretKeys).toEqual(['k']);
  });

  it('tenant isolation: one tenant cannot see another tenant config', async () => {
    const store = new InMemoryConfigStore();
    await store.save('t-1', { integrationId: 'slack', connectionId: 'default', configured: true, nonSecrets: {}, secretKeys: [], secrets: {}, configuredAt: 'now' });
    expect(await store.list('t-2')).toEqual([]);
    expect(await store.get('t-2', 'slack', 'default')).toBeUndefined();
  });
});
