// loki-source.spec.ts — 20260821-160438-loki, T018/T024: wiring 'loki' into
// TenantCredentialResolver's SOURCE_TO_INTEGRATION/buildRegistry, mirroring
// prometheus-source.spec.ts's resolve()/configuredSources() coverage exactly.
//
// This is also SC-002's structural proof: an org with a connected Loki adapter gets 'loki' in
// configuredConnections()/listFor() with ZERO change to any file under libs/diagnosis-agent/** or
// apps/core-api/src/diagnosis/** — this spec exercises exactly the discovery path the agent's
// tools actually consume (TenantPluginRegistry.listFor -> resolver.configuredConnections/resolve),
// and touches no agent file at all (contracts/loki-signal-plugin.md's "reaching the agent"
// section).
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '77777777-7777-4777-8777-777777777777';

function lokiRow(overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'loki',
    connectionId: 'default',
    configured: true,
    nonSecrets: { baseUrl: 'http://loki:3100' },
    secrets: {},
    secretKeys: [],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('TenantCredentialResolver — loki source (20260821-160438-loki)', () => {
  // The plugin's default fetchImpl is globalThis.fetch — stubbed so nothing here ever makes a
  // real network call.
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = (async () =>
      ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ status: 'success', data: [] }) }) as unknown as Response) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("SOURCE_TO_INTEGRATION maps 'loki' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.loki).toBe('loki');
  });

  it('resolves a configured loki connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, lokiRow());
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'loki');
    expect(resolution.status).toBe('ok');
    if (resolution.status !== 'ok') throw new Error('expected ok');

    const plugin = resolution.registry.get('loki');
    expect(plugin).toBeDefined();
    expect(plugin?.source).toBe('loki');

    const result = await resolution.registry.invoke('loki', 'listLabels', {}, { tenantId: TENANT, actorId: 'agent' });
    expect(result.partial).toBeUndefined();
  });

  it("'loki' is offered by configuredSources() once configured, and not before", async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    expect(await resolver.configuredSources(TENANT)).not.toContain('loki');
    await store.save(TENANT, lokiRow());
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('loki');
  });

  it('refuses (never crashes) when baseUrl is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, lokiRow({ nonSecrets: {} }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'loki');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different baseUrls get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '88888888-8888-4888-8888-888888888888';
    await store.save(TENANT, lokiRow({ nonSecrets: { baseUrl: 'http://loki-a:3100' } }));
    await store.save(TENANT_B, lokiRow({ nonSecrets: { baseUrl: 'http://loki-b:3100' } }));

    let capturedUrls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ status: 'success', data: [] }) } as unknown as Response;
    }) as unknown as typeof fetch;

    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const a = await resolver.resolve(TENANT, 'loki');
    const b = await resolver.resolve(TENANT_B, 'loki');
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

    await a.registry.invoke('loki', 'listLabels', {}, { tenantId: TENANT, actorId: 'agent' });
    await b.registry.invoke('loki', 'listLabels', {}, { tenantId: TENANT_B, actorId: 'agent' });

    expect(capturedUrls[0]).toContain('loki-a:3100');
    expect(capturedUrls[1]).toContain('loki-b:3100');
  });

  it('sends X-Scope-OrgID (research.md R11) when the stored connection carries a tenantId', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, lokiRow({ nonSecrets: { baseUrl: 'http://loki:3100', tenantId: 'acme' } }));

    let capturedHeaders: Record<string, string> = {};
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return { ok: true, status: 200, json: async () => ({ status: 'success', data: [] }) } as unknown as Response;
    }) as unknown as typeof fetch;

    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const resolution = await resolver.resolve(TENANT, 'loki');
    if (resolution.status !== 'ok') throw new Error('expected ok');
    await resolution.registry.invoke('loki', 'listLabels', {}, { tenantId: TENANT, actorId: 'agent' });

    expect(capturedHeaders['X-Scope-OrgID']).toBe('acme');
  });

  // SC-002 / contracts/loki-signal-plugin.md "reaching the agent": the structural discovery proof
  // this feature's spec explicitly requires — a connected Loki adapter reaches the SAME
  // TenantPluginRegistry.listFor() every other source (Datadog/CloudWatch/Sentry/Prometheus)
  // already reaches the agent through, with zero code under libs/diagnosis-agent/** or
  // apps/core-api/src/diagnosis/** touched by this feature.
  it('SC-002: an org with a connected loki adapter gets loki in listFor(), with no agent-side code involved', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, lokiRow());
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const registry = new TenantPluginRegistry(resolver, store);

    const listed = await registry.listFor(TENANT);
    expect(listed.some((p) => p.source === 'loki')).toBe(true);
  });

  it('SC-002 (negative): an org with NO loki connection never lists loki', async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const registry = new TenantPluginRegistry(resolver, store);

    const listed = await registry.listFor(TENANT);
    expect(listed.some((p) => p.source === 'loki')).toBe(false);
  });
});
