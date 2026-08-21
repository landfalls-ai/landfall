// prometheus-source.spec.ts — 20260824-otel-collector, T024: wiring 'prometheus' into
// TenantCredentialResolver's SOURCE_TO_INTEGRATION/buildRegistry, mirroring
// sentry-source.spec.ts's/github-source.spec.ts's resolve()/configuredSources() coverage.
//
// This is also SC-002's structural proof: an org with a connected Prometheus adapter gets
// 'prometheus' in configuredConnections()/listFor() with ZERO change to any file under
// libs/diagnosis-agent/** or apps/core-api/src/diagnosis/** — this spec exercises exactly the
// discovery path the agent's tools actually consume (TenantPluginRegistry.listFor ->
// resolver.configuredConnections/resolve), and touches no agent file at all.
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '55555555-5555-4555-8555-555555555555';

function prometheusRow(overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'prometheus',
    connectionId: 'default',
    configured: true,
    nonSecrets: { baseUrl: 'http://prometheus:9090' },
    secrets: {},
    secretKeys: [],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('TenantCredentialResolver — prometheus source (20260824-otel-collector)', () => {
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

  it("SOURCE_TO_INTEGRATION maps 'prometheus' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.prometheus).toBe('prometheus');
  });

  it('resolves a configured prometheus connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, prometheusRow());
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'prometheus');
    expect(resolution.status).toBe('ok');
    if (resolution.status !== 'ok') throw new Error('expected ok');

    const plugin = resolution.registry.get('prometheus');
    expect(plugin).toBeDefined();
    expect(plugin?.source).toBe('prometheus');

    const result = await resolution.registry.invoke('prometheus', 'listMetrics', {}, { tenantId: TENANT, actorId: 'agent' });
    expect(result.partial).toBeUndefined();
  });

  it("'prometheus' is offered by configuredSources() once configured, and not before", async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    expect(await resolver.configuredSources(TENANT)).not.toContain('prometheus');
    await store.save(TENANT, prometheusRow());
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('prometheus');
  });

  it('refuses (never crashes) when baseUrl is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, prometheusRow({ nonSecrets: {} }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'prometheus');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different baseUrls get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '66666666-6666-4666-8666-666666666666';
    await store.save(TENANT, prometheusRow({ nonSecrets: { baseUrl: 'http://prometheus-a:9090' } }));
    await store.save(TENANT_B, prometheusRow({ nonSecrets: { baseUrl: 'http://prometheus-b:9090' } }));

    let capturedUrls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => ({ status: 'success', data: [] }) } as unknown as Response;
    }) as unknown as typeof fetch;

    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const a = await resolver.resolve(TENANT, 'prometheus');
    const b = await resolver.resolve(TENANT_B, 'prometheus');
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

    await a.registry.invoke('prometheus', 'listMetrics', {}, { tenantId: TENANT, actorId: 'agent' });
    await b.registry.invoke('prometheus', 'listMetrics', {}, { tenantId: TENANT_B, actorId: 'agent' });

    expect(capturedUrls[0]).toContain('prometheus-a:9090');
    expect(capturedUrls[1]).toContain('prometheus-b:9090');
  });

  // SC-002: the structural discovery proof this feature's spec explicitly requires — a
  // connected Prometheus adapter reaches the SAME TenantPluginRegistry.listFor() every other
  // source (Datadog/CloudWatch/Sentry) already reaches the agent through, with zero code under
  // libs/diagnosis-agent/** or apps/core-api/src/diagnosis/** touched by this feature.
  it('SC-002: an org with a connected prometheus adapter gets prometheus in listFor(), with no agent-side code involved', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, prometheusRow());
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const registry = new TenantPluginRegistry(resolver, store);

    const listed = await registry.listFor(TENANT);
    expect(listed.some((p) => p.source === 'prometheus')).toBe(true);
  });

  it('SC-002 (negative): an org with NO prometheus connection never lists prometheus', async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const registry = new TenantPluginRegistry(resolver, store);

    const listed = await registry.listFor(TENANT);
    expect(listed.some((p) => p.source === 'prometheus')).toBe(false);
  });
});
