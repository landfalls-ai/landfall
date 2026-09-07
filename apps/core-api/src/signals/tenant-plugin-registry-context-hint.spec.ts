// tenant-plugin-registry-context-hint.spec.ts — feature 20260818-202035 (US5,
// T035/T038). Bare mocks for `resolver`/`store` (not the real
// TenantCredentialResolver/InMemoryConfigStore — those need a real
// GithubAppAuth to resolve a 'github' connection, which is exactly the kind
// of heavy setup this file avoids), isolating just the NEW contextHint
// assembly logic in listFor()/contextHintFor().
import { TenantPluginRegistry } from './tenant-plugin-registry';
import { createDefaultSourceFactoryRegistry } from '@landfall/signals';
import type { TenantCredentialResolver } from './tenant-credential-resolver';
import type { ConfigStore } from '@landfall/integrations';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

function githubOperations() {
  return [{ operation: 'searchCode', kind: 'changes' as const, description: 'x', params: {} }];
}

function makeFakes(repoMappings: Array<{ service: string; owner: string; repo: string }> | undefined) {
  const resolver = {
    // pluggable-core US4: the hint text lives on the source factories; the registry looks
    // the factory up through the resolver.
    factories: createDefaultSourceFactoryRegistry(),
    configuredConnections: jest.fn().mockResolvedValue([{ source: 'github', connectionId: 'default' }]),
    resolve: jest.fn().mockResolvedValue({
      status: 'ok',
      source: 'github',
      integrationId: 'github',
      connectionId: 'default',
      registry: { list: () => [{ source: 'github', operations: githubOperations(), kinds: ['changes'] }] },
    }),
  } as unknown as TenantCredentialResolver;
  const store = {
    get: jest.fn().mockResolvedValue({ configured: true, nonSecrets: repoMappings ? { repoMappings } : {} }),
  } as unknown as ConfigStore;
  return { resolver, store };
}

describe('TenantPluginRegistry.listFor — contextHint assembly (feature 20260818-202035, US5, T035)', () => {
  it('a GitHub connection with repoMappings gets a contextHint summarizing them', async () => {
    const { resolver, store } = makeFakes([
      { service: 'checkout', owner: 'acme', repo: 'checkout' },
      { service: 'billing', owner: 'acme', repo: 'billing-service' },
    ]);
    const registry = new TenantPluginRegistry(resolver, store);

    const [plugin] = await registry.listFor(TENANT_ID);

    expect(plugin.contextHint).toBe(
      "Known service→repository mappings for this organization's connected GitHub: checkout → acme/checkout, billing → acme/billing-service.",
    );
  });

  it('a GitHub connection with NO repoMappings gets no contextHint at all (not an empty string)', async () => {
    const { resolver, store } = makeFakes([]);
    const registry = new TenantPluginRegistry(resolver, store);

    const [plugin] = await registry.listFor(TENANT_ID);

    expect(plugin.contextHint).toBeUndefined();
  });

  it('a store failure degrades to no hint, never a thrown error (best-effort, matches this method\'s existing posture)', async () => {
    const { resolver, store } = makeFakes(undefined);
    (store.get as jest.Mock).mockRejectedValue(new Error('store down'));
    const registry = new TenantPluginRegistry(resolver, store);

    const result = await registry.listFor(TENANT_ID);

    expect(result).toHaveLength(1);
    expect(result[0].contextHint).toBeUndefined();
  });

  it('a non-GitHub source never gets a contextHint (the mechanism is generic but only GitHub populates it today)', async () => {
    const resolver = {
      factories: createDefaultSourceFactoryRegistry(),
      configuredConnections: jest.fn().mockResolvedValue([{ source: 'cloudwatch', connectionId: 'default' }]),
      resolve: jest.fn().mockResolvedValue({
        status: 'ok',
        source: 'cloudwatch',
        integrationId: 'aws',
        connectionId: 'default',
        registry: { list: () => [{ source: 'cloudwatch', operations: [], kinds: [] }] },
      }),
    } as unknown as TenantCredentialResolver;
    const store = { get: jest.fn() } as unknown as ConfigStore;
    const registry = new TenantPluginRegistry(resolver, store);

    const [plugin] = await registry.listFor(TENANT_ID);

    expect(plugin.contextHint).toBeUndefined();
    expect(store.get).not.toHaveBeenCalled(); // never even attempted for a non-github source
  });
});
