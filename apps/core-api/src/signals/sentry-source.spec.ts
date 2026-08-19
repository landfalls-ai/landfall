// sentry-source.spec.ts — feature 20260819-121117: wiring 'sentry' into
// TenantCredentialResolver's SOURCE_TO_INTEGRATION/buildRegistry, mirroring
// github-source.spec.ts's resolve()/configuredSources() coverage.
//
// This is also SC-004's structural proof: an org with a connected Sentry
// adapter gets `sentry` in configuredConnections()/listFor() with ZERO
// change to any file under libs/diagnosis-agent/** — this spec exercises
// exactly the discovery path the agent's tools actually consume
// (TenantPluginRegistry.listFor -> resolver.configuredConnections/resolve),
// and touches no agent file at all.
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '33333333-3333-4333-8333-333333333333';

function sentryRow(overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'sentry',
    connectionId: 'default',
    configured: true,
    nonSecrets: { orgSlug: 'acme-inc', projectSlug: 'backend' },
    secrets: { authToken: 'sntrys_abc123' },
    secretKeys: ['authToken'],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('TenantCredentialResolver — sentry source (feature 20260819-121117)', () => {
  // The plugin's default fetchImpl is globalThis.fetch — stubbed so nothing
  // here ever makes a real network call.
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = (async () =>
      ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ([]) }) as unknown as Response) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("SOURCE_TO_INTEGRATION maps 'sentry' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.sentry).toBe('sentry');
  });

  it('resolves a configured sentry connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, sentryRow());
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'sentry');
    expect(resolution.status).toBe('ok');
    if (resolution.status !== 'ok') throw new Error('expected ok');

    const plugin = resolution.registry.get('sentry');
    expect(plugin).toBeDefined();
    expect(plugin?.source).toBe('sentry');

    const result = await resolution.registry.invoke('sentry', 'listIssues', {}, { tenantId: TENANT, actorId: 'agent' });
    expect(result.partial).toBeUndefined();
  });

  it("'sentry' is offered by configuredSources() once configured, and not before", async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    expect(await resolver.configuredSources(TENANT)).not.toContain('sentry');
    await store.save(TENANT, sentryRow());
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('sentry');
  });

  it('refuses (never crashes) when authToken is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, sentryRow({ secrets: {}, secretKeys: [] }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'sentry');
    expect(resolution.status).toBe('invalid-config');
  });

  it('refuses (never crashes) when orgSlug is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, sentryRow({ nonSecrets: { projectSlug: 'backend' } }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'sentry');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different orgSlugs get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '44444444-4444-4444-8444-444444444444';
    await store.save(TENANT, sentryRow({ nonSecrets: { orgSlug: 'org-a', projectSlug: 'backend' }, secrets: { authToken: 'token-a' } }));
    await store.save(TENANT_B, sentryRow({ nonSecrets: { orgSlug: 'org-b', projectSlug: 'backend' }, secrets: { authToken: 'token-b' } }));

    let capturedUrls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      capturedUrls.push(url);
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => [] } as unknown as Response;
    }) as unknown as typeof fetch;

    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const a = await resolver.resolve(TENANT, 'sentry');
    const b = await resolver.resolve(TENANT_B, 'sentry');
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

    await a.registry.invoke('sentry', 'listIssues', {}, { tenantId: TENANT, actorId: 'agent' });
    await b.registry.invoke('sentry', 'listIssues', {}, { tenantId: TENANT_B, actorId: 'agent' });

    expect(capturedUrls[0]).toContain('/projects/org-a/');
    expect(capturedUrls[1]).toContain('/projects/org-b/');
  });

  // SC-004: the structural discovery proof this feature's spec explicitly
  // requires — a connected Sentry adapter reaches the SAME
  // TenantPluginRegistry.listFor() every other source (Datadog/CloudWatch)
  // already reaches the agent through, with zero code under
  // libs/diagnosis-agent/** touched by this feature.
  it('SC-004: an org with a connected sentry adapter gets sentry in listFor(), with no agent-side code involved', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, sentryRow());
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const registry = new TenantPluginRegistry(resolver, store);

    const listed = await registry.listFor(TENANT);
    expect(listed.some((p) => p.source === 'sentry')).toBe(true);
  });

  it('SC-004 (negative): an org with NO sentry connection never lists sentry', async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const registry = new TenantPluginRegistry(resolver, store);

    const listed = await registry.listFor(TENANT);
    expect(listed.some((p) => p.source === 'sentry')).toBe(false);
  });
});
