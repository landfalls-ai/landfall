// grafana-source.spec.ts — 20260822-124217-grafana, T019/T025: wiring 'grafana' into
// TenantCredentialResolver's SOURCE_TO_INTEGRATION/buildRegistry, mirroring
// loki-source.spec.ts's resolve()/configuredSources() coverage exactly.
//
// This is also SC-001's structural proof: an org with a connected Grafana adapter gets 'grafana'
// in configuredConnections()/listFor() with ZERO change to any file under
// libs/diagnosis-agent/** or apps/core-api/src/diagnosis/** — this spec exercises exactly the
// discovery path the agent's tools actually consume (TenantPluginRegistry.listFor ->
// resolver.configuredConnections/resolve), and touches no agent file at all
// (contracts/grafana-signal-plugin.md's "reaching the agent" section).
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '99999999-9999-4999-8999-999999999999';

function grafanaRow(overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'grafana',
    connectionId: 'default',
    configured: true,
    nonSecrets: { baseUrl: 'http://grafana:3000' },
    secrets: { serviceAccountToken: 'glsa_test' },
    secretKeys: ['serviceAccountToken'],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('TenantCredentialResolver — grafana source (20260822-124217-grafana)', () => {
  // The plugin's default fetchImpl is globalThis.fetch — stubbed so nothing here ever makes a
  // real network call.
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = (async () =>
      ({ ok: true, status: 200, headers: { get: () => null }, json: async () => [] }) as unknown as Response) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("SOURCE_TO_INTEGRATION maps 'grafana' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.grafana).toBe('grafana');
  });

  it('resolves a configured grafana connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow());
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'grafana');
    expect(resolution.status).toBe('ok');
    if (resolution.status !== 'ok') throw new Error('expected ok');

    const plugin = resolution.registry.get('grafana');
    expect(plugin).toBeDefined();
    expect(plugin?.source).toBe('grafana');

    const result = await resolution.registry.invoke('grafana', 'listDatasources', {}, { tenantId: TENANT, actorId: 'agent' });
    expect(result.partial).toBeUndefined();
  });

  it("'grafana' is offered by configuredSources() once configured, and not before", async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    expect(await resolver.configuredSources(TENANT)).not.toContain('grafana');
    await store.save(TENANT, grafanaRow());
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('grafana');
  });

  it('refuses (never crashes) when baseUrl is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow({ nonSecrets: {} }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'grafana');
    expect(resolution.status).toBe('invalid-config');
  });

  it('refuses (never crashes) when serviceAccountToken is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow({ secrets: {}, secretKeys: [] }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'grafana');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different baseUrls get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '00000000-0000-4000-8000-000000000000';
    await store.save(TENANT, grafanaRow({ nonSecrets: { baseUrl: 'http://grafana-a:3000' } }));
    await store.save(TENANT_B, grafanaRow({ nonSecrets: { baseUrl: 'http://grafana-b:3000' } }));

    let capturedUrls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, json: async () => [] } as unknown as Response;
    }) as unknown as typeof fetch;

    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const a = await resolver.resolve(TENANT, 'grafana');
    const b = await resolver.resolve(TENANT_B, 'grafana');
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

    await a.registry.invoke('grafana', 'listDatasources', {}, { tenantId: TENANT, actorId: 'agent' });
    await b.registry.invoke('grafana', 'listDatasources', {}, { tenantId: TENANT_B, actorId: 'agent' });

    expect(capturedUrls[0]).toContain('grafana-a:3000');
    expect(capturedUrls[1]).toContain('grafana-b:3000');
  });

  it('sends the bearer token from the stored secret on every request', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow({ secrets: { serviceAccountToken: 'glsa_acme' } }));

    let capturedHeaders: Record<string, string> = {};
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return { ok: true, status: 200, json: async () => [] } as unknown as Response;
    }) as unknown as typeof fetch;

    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const resolution = await resolver.resolve(TENANT, 'grafana');
    if (resolution.status !== 'ok') throw new Error('expected ok');
    await resolution.registry.invoke('grafana', 'listDatasources', {}, { tenantId: TENANT, actorId: 'agent' });

    expect(capturedHeaders['Authorization']).toBe('Bearer glsa_acme');
  });

  // SC-001 / contracts/grafana-signal-plugin.md "reaching the agent": the structural discovery
  // proof this feature's spec explicitly requires — a connected Grafana adapter reaches the SAME
  // TenantPluginRegistry.listFor() every other source (Datadog/CloudWatch/Sentry/Prometheus/Loki)
  // already reaches the agent through, with zero code under libs/diagnosis-agent/** or
  // apps/core-api/src/diagnosis/** touched by this feature.
  it('SC-001: an org with a connected grafana adapter gets grafana in listFor(), with no agent-side code involved', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow());
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const registry = new TenantPluginRegistry(resolver, store);

    const listed = await registry.listFor(TENANT);
    expect(listed.some((p) => p.source === 'grafana')).toBe(true);
  });

  it('SC-001 (negative): an org with NO grafana connection never lists grafana', async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const registry = new TenantPluginRegistry(resolver, store);

    const listed = await registry.listFor(TENANT);
    expect(listed.some((p) => p.source === 'grafana')).toBe(false);
  });
});
