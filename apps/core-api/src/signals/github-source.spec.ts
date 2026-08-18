// github-source.spec.ts — feature 20260818 (T011): wiring 'github' into
// TenantCredentialResolver's SOURCE_TO_INTEGRATION/buildRegistry (review
// finding M2 — the four hardcoded switches a new signal source must be
// threaded through). Mirrors the resolve()/configuredSources() coverage
// tenant-isolation.spec.ts and datadog-migration.spec.ts already have for
// aws/datadog.
import { AwsIntegrationAdapter, GithubAppAuth, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';

const TENANT = '11111111-1111-4111-8111-111111111111';

function githubRow(installationId: string, connectionId = 'default'): StoredIntegrationWithSecrets {
  return {
    integrationId: 'github',
    connectionId,
    configured: true,
    nonSecrets: { orgLogin: 'acme', installationId },
    secrets: {},
    secretKeys: [],
    configuredAt: new Date().toISOString(),
  };
}

function fakeGithubAppAuth(): GithubAppAuth {
  return {
    enabled: true,
    installationToken: async (installationId: string) => `itok-for-${installationId}`,
    evict: () => {},
    clearCache: () => {},
  } as unknown as GithubAppAuth;
}

describe('TenantCredentialResolver — github source (feature 20260818, T011)', () => {
  // The plugin's default fetchImpl is globalThis.fetch (createPluginRegistry
  // passes no override) — stubbed for every test in this file so nothing
  // here ever makes a real network call; these tests assert on WHICH
  // installationId got minted, never on an actual GitHub response.
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = (async () =>
      ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) }) as unknown as Response) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("SOURCE_TO_INTEGRATION maps 'github' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.github).toBe('github');
  });

  it('resolves a configured github connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, githubRow('inst-42'));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter(), Date.now, fakeGithubAppAuth());

    const resolution = await resolver.resolve(TENANT, 'github');
    expect(resolution.status).toBe('ok');
    if (resolution.status !== 'ok') throw new Error('expected ok');

    const plugin = resolution.registry.get('github');
    expect(plugin).toBeDefined();
    expect(plugin?.source).toBe('github');
    // No credential leaks out of the registry — only a plugin that can act.
    // (The stubbed fetch above returns 200/{}, so this proves the whole path
    // — auth.installationToken() → the plugin → a real HTTP call attempt —
    // actually runs end to end, not just that resolve() itself succeeds.)
    const result = await resolution.registry.invoke('github', 'getFileContents', {}, { tenantId: TENANT, actorId: 'agent' });
    expect(result.partial).toBeUndefined();
  });

  it("'github' is offered by configuredSources() once configured, and not before", async () => {
    const store = new InMemoryConfigStore();
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter(), Date.now, fakeGithubAppAuth());

    expect(await resolver.configuredSources(TENANT)).not.toContain('github');
    await store.save(TENANT, githubRow('inst-42'));
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('github');
  });

  it('refuses (never crashes) when installationId is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, { ...githubRow(''), nonSecrets: { orgLogin: 'acme' } });
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter(), Date.now, fakeGithubAppAuth());

    const resolution = await resolver.resolve(TENANT, 'github');
    expect(resolution.status).toBe('invalid-config');
  });

  it('refuses cleanly when GithubAppAuth was never wired into this resolver instance', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, githubRow('inst-42'));
    // No 4th constructor arg at all — the "several existing spec files never
    // pass one" case this feature deliberately keeps working (optional param).
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'github');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different installationIds get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '22222222-2222-4222-8222-222222222222';
    await store.save(TENANT, githubRow('inst-A'));
    await store.save(TENANT_B, githubRow('inst-B'));

    let mintedFor: string[] = [];
    const auth = {
      enabled: true,
      installationToken: async (installationId: string) => {
        mintedFor.push(installationId);
        return `itok-${installationId}`;
      },
      evict: () => {},
      clearCache: () => {},
    } as unknown as GithubAppAuth;
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter(), Date.now, auth);

    const a = await resolver.resolve(TENANT, 'github');
    const b = await resolver.resolve(TENANT_B, 'github');
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

    await a.registry.invoke('github', 'getFileContents', {}, { tenantId: TENANT, actorId: 'agent' });
    await b.registry.invoke('github', 'getFileContents', {}, { tenantId: TENANT_B, actorId: 'agent' });

    expect(mintedFor).toEqual(['inst-A', 'inst-B']);
  });
});
