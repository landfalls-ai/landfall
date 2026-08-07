// integrations.service.spec.ts — feature 051, T006: `resolveIntegrationConfig`'s
// four outcomes, and that a secrets-backend error PROPAGATES rather than
// collapsing to `not-configured` (contracts/voice-provider-api.md §4). Everything
// else IntegrationsService needs (Prisma, mailer, config) is faked — the important
// gate is that this new method reuses `resolveConnection` exactly like every
// existing caller of the (now-thin-wrapper) `configWithSecrets`.
import type { PrismaService } from '@landfall/persistence';
import { AwsIntegrationAdapter, InMemoryConfigStore, type ConfigStore } from '@landfall/integrations';
import { IntegrationsService } from './integrations.service';

const TENANT = '0199a0f0-0000-7000-8000-0000000000aa';

function fakePrisma(orgs: Record<string, string>): PrismaService {
  return {
    async $queryRaw(_strings: TemplateStringsArray, slug: string) {
      return [{ id: orgs[slug] ?? null }];
    },
  } as unknown as PrismaService;
}

function build(store: ConfigStore) {
  const prisma = fakePrisma({ acme: TENANT });
  const mailer = { send: async () => undefined } as unknown as import('../onboarding/mailer.service').MailerService;
  const config = { publicBaseUrl: 'https://app.test', nodeEnv: 'test' } as unknown as import('@landfall/config').AppConfigService;
  return new IntegrationsService(prisma, store, mailer, config, new AwsIntegrationAdapter());
}

function storedConnection(overrides: Partial<Parameters<ConfigStore['save']>[1]> = {}) {
  return {
    integrationId: 'livekit',
    connectionId: 'default',
    configured: true,
    nonSecrets: { url: 'wss://livekit.acme.example' },
    secretKeys: ['apiKey', 'apiSecret'],
    secrets: { apiKey: 'k', apiSecret: 's' },
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('IntegrationsService.resolveIntegrationConfig (051, T006)', () => {
  it('not-configured: no connection for this provider', async () => {
    const service = build(new InMemoryConfigStore());
    const r = await service.resolveIntegrationConfig('acme', 'livekit');
    expect(r.status).toBe('not-configured');
  });

  it('ok: exactly one connection resolves, carrying the MERGED non-secret + secret config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, storedConnection());
    const service = build(store);

    const r = await service.resolveIntegrationConfig('acme', 'livekit');
    expect(r).toMatchObject({
      status: 'ok',
      connectionId: 'default',
      config: { url: 'wss://livekit.acme.example', apiKey: 'k', apiSecret: 's' },
    });
  });

  it('ambiguous: two unnamed connections for the same provider', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, storedConnection({ connectionId: 'a' }));
    await store.save(TENANT, storedConnection({ connectionId: 'b' }));
    const service = build(store);

    const r = await service.resolveIntegrationConfig('acme', 'livekit');
    expect(r.status).toBe('ambiguous');
    if (r.status === 'ambiguous') expect(r.reason).toMatch(/ambiguous/i);
  });

  it('unknown-connection: a named connection that does not exist — never a fallback to whatever remains', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, storedConnection({ connectionId: 'default' }));
    const service = build(store);

    const r = await service.resolveIntegrationConfig('acme', 'livekit', 'nope');
    expect(r.status).toBe('unknown-connection');
  });

  it('a secrets-backend error PROPAGATES — never collapses to not-configured', async () => {
    const boom = new Error('secrets backend unreachable');
    const store: ConfigStore = {
      save: async () => undefined,
      list: async () => [
        {
          integrationId: 'livekit',
          connectionId: 'default',
          configured: true,
          nonSecrets: {},
          secretKeys: ['apiSecret'],
          configuredAt: new Date().toISOString(),
        },
      ],
      get: async () => {
        throw boom;
      },
      remove: async () => undefined,
      recordHealth: async () => undefined,
    };
    const service = build(store);

    await expect(service.resolveIntegrationConfig('acme', 'livekit')).rejects.toBe(boom);
  });

  it('an unknown organization slug 404s, same as every other method on this service', async () => {
    const service = build(new InMemoryConfigStore());
    await expect(service.resolveIntegrationConfig('nope', 'livekit')).rejects.toThrow(/Organization not found/);
  });
});
