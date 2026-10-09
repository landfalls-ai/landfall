// slack-secrets.spec.ts — feature 091 (GitHub issue #308, epic #307, senior
// design review M2): `SlackWebhookSecrets` is a second, identically-shaped
// per-tenant signing-secret cache fed by the same `ConfigStore` writes the
// credential-resolver cache is, discovered as sharing the exact defect this
// story exists to fix. Mirrors the equivalent coverage in
// `pagerduty-webhook.spec.ts`'s `describe('PagerDutyWebhookSecrets ...')`.
import { SlackWebhookSecrets } from './slack-secrets';

const SECRET = 'a-signing-secret';

function store(overrides: Partial<Record<'list' | 'get', jest.Mock>> = {}) {
  return {
    list:
      overrides.list ??
      jest.fn().mockResolvedValue([
        {
          integrationId: 'slack',
          connectionId: 'default',
          configured: true,
          secretKeys: ['signingSecret'],
          nonSecrets: {},
          configuredAt: '',
        },
      ]),
    get: overrides.get ?? jest.fn().mockResolvedValue({ secrets: { signingSecret: SECRET } }),
    save: jest.fn(),
    remove: jest.fn(),
    recordHealth: jest.fn(),
  };
}

describe('SlackWebhookSecrets — fails closed, and cheaply', () => {
  it('resolves the signing secret for a configured connection', async () => {
    const s = store();
    const secrets = new SlackWebhookSecrets(s as never);
    await expect(secrets.forTenant('t1')).resolves.toEqual([SECRET]);
  });

  it('an org with no signing secret configured gets the empty set, not an error', async () => {
    const s = store({
      list: jest.fn().mockResolvedValue([
        { integrationId: 'slack', connectionId: 'default', configured: true, secretKeys: ['botToken'], nonSecrets: {}, configuredAt: '' },
      ]),
    });
    const secrets = new SlackWebhookSecrets(s as never);
    await expect(secrets.forTenant('t1')).resolves.toEqual([]);
    expect(s.get).not.toHaveBeenCalled();
  });

  it('caches so a flood cannot amplify into the secret store', async () => {
    const s = store();
    const secrets = new SlackWebhookSecrets(s as never);
    for (let i = 0; i < 25; i += 1) {
      await secrets.forTenant('t1');
    }
    expect(s.list).toHaveBeenCalledTimes(1);
    expect(s.get).toHaveBeenCalledTimes(1);
  });

  it('re-reads after an explicit invalidate, so a rotation takes effect', async () => {
    const s = store();
    const secrets = new SlackWebhookSecrets(s as never);
    await secrets.forTenant('t1');
    secrets.invalidate('t1');
    await secrets.forTenant('t1');
    expect(s.list).toHaveBeenCalledTimes(2);
  });

  // feature 091 (senior design review M2): registers with the dependency-free hub.
  describe('registers with the credential-invalidation hub (feature 091)', () => {
    it('a hub-driven invalidate("t1", "slack") clears the cache — the store IS re-read', async () => {
      const s = store();
      const registered: Array<(tenantId: string, integrationId: string) => void> = [];
      const invalidator = { register: jest.fn((cb) => registered.push(cb)), invalidate: jest.fn() };
      const secrets = new SlackWebhookSecrets(s as never, invalidator as never);
      expect(invalidator.register).toHaveBeenCalledTimes(1);

      await secrets.forTenant('t1');
      registered[0]('t1', 'slack');
      await secrets.forTenant('t1');

      expect(s.list).toHaveBeenCalledTimes(2);
    });

    it('a hub-driven invalidate for a DIFFERENT integration leaves this cache untouched', async () => {
      const s = store();
      const registered: Array<(tenantId: string, integrationId: string) => void> = [];
      const invalidator = { register: jest.fn((cb) => registered.push(cb)), invalidate: jest.fn() };
      const secrets = new SlackWebhookSecrets(s as never, invalidator as never);

      await secrets.forTenant('t1');
      registered[0]('t1', 'pagerduty');
      await secrets.forTenant('t1');

      expect(s.list).toHaveBeenCalledTimes(1);
    });

    it('constructing without an invalidator (existing single-argument callers) is unaffected', () => {
      const s = store();
      expect(() => new SlackWebhookSecrets(s as never)).not.toThrow();
    });
  });
});
