// remote-source.spec.ts, 20260906-204144-data-source-sdk (T057): wiring 'remote' into
// TenantCredentialResolver's SOURCE_TO_INTEGRATION/buildRegistry, mirroring
// grafana-source.spec.ts's resolve()/configuredSources()/listFor() coverage. The stored row is
// what `IntegrationsService.configureForTenant` writes for a `remote-source` connection: the
// URL and transport as non-secrets, the bearer as a secret, and the capabilities captured at
// verify time (data-model §2). Network calls go to a real reference server on an ephemeral port.
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { startReferenceServer, type ReferenceServer } from '@landfall/signals';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '99999999-9999-4999-8999-999999999999';

let server: ReferenceServer;
beforeAll(async () => {
  server = await startReferenceServer({ token: 'dev-token' });
});
afterAll(async () => {
  await server.stop();
});

function remoteRow(overrides: Partial<StoredIntegrationWithSecrets> = {}, transport: 'http' | 'grpc' = 'http'): StoredIntegrationWithSecrets {
  const { source: sourceName, ...capabilities } = server.capabilities;
  return {
    integrationId: 'remote-source',
    connectionId: 'acme',
    configured: true,
    nonSecrets: {
      baseUrl: transport === 'http' ? server.httpUrl : server.grpcAddress,
      transport,
      sourceName,
      capabilities: { ...capabilities, capturedAt: '2026-09-06T12:00:00.000Z' },
    },
    secrets: { bearerToken: 'dev-token' },
    secretKeys: ['bearerToken'],
    configuredAt: new Date().toISOString(),
    lastHealthStatus: 'connected',
    ...overrides,
  };
}

// nodeEnv 'test': a plaintext endpoint is acceptable outside production (the wizard's own gate).
const resolverFor = (store: InMemoryConfigStore) => new TenantCredentialResolver(store, new AwsIntegrationAdapter(), Date.now, undefined, 'test');

describe('TenantCredentialResolver, remote source (20260906-204144-data-source-sdk)', () => {
  it("SOURCE_TO_INTEGRATION maps 'remote' to 'remote-source'", () => {
    expect(SOURCE_TO_INTEGRATION.remote).toBe('remote-source');
  });

  it.each(['http', 'grpc'] as const)('resolves a configured %s connection to a working registry that answers from the stored catalog', async (transport) => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, remoteRow({}, transport));
    const resolver = resolverFor(store);

    const resolution = await resolver.resolve(TENANT, 'remote', 'acme');
    expect(resolution.status).toBe('ok');
    if (resolution.status !== 'ok') throw new Error('expected ok');
    expect(resolution.connectionId).toBe('acme');

    const listed = resolution.registry.list();
    expect(listed[0].source).toBe('remote');
    expect(listed[0].kinds).toEqual(['metrics', 'logs']);
    expect(listed[0].operations.map((d) => d.operation)).toEqual(['listMetrics', 'rangeQuery', 'listStreams', 'queryRange']);

    const result = await resolution.registry.invoke('remote', 'listMetrics', { match: 'latency' }, { tenantId: TENANT, actorId: 'agent', connectionId: 'acme' });
    expect(result.partial).toBeUndefined();
    expect(result.raw).toEqual({ status: 'success', data: ['fake_latency_ms'] });

    const unknown = await resolution.registry.invoke('remote', 'listAlarms', {}, { tenantId: TENANT, actorId: 'agent', connectionId: 'acme' });
    expect(unknown.partial).toBe(true);
    expect(unknown.error).toMatch(/unknown operation/);
  });

  it("'remote' is offered by configuredSources() once configured, and not before", async () => {
    const store = new InMemoryConfigStore();
    const resolver = resolverFor(store);
    expect(await resolver.configuredSources(TENANT)).not.toContain('remote');
    await store.save(TENANT, remoteRow());
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('remote');
  });

  it('refuses (never crashes) a row with no captured capabilities, or an unusable URL', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, remoteRow({ nonSecrets: { baseUrl: server.httpUrl, transport: 'http' } }));
    const noCaps = await resolverFor(store).resolve(TENANT, 'remote', 'acme');
    expect(noCaps.status).toBe('invalid-config');
    expect((noCaps as { reason: string }).reason).toMatch(/captured capabilities/);

    await store.save(TENANT, remoteRow({ nonSecrets: { transport: 'http' } }));
    const noUrl = await resolverFor(store).resolve(TENANT, 'remote', 'acme');
    expect(noUrl.status).toBe('invalid-config');
  });

  it('a rejected credential degrades to a partial read, never a throw', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, remoteRow({ secrets: { bearerToken: 'wrong' } }));
    const resolution = await resolverFor(store).resolve(TENANT, 'remote', 'acme');
    if (resolution.status !== 'ok') throw new Error('expected ok');
    const result = await resolution.registry.invoke('remote', 'listMetrics', {}, { tenantId: TENANT, actorId: 'agent', connectionId: 'acme' });
    expect(result).toMatchObject({ partial: true, error: 'credentials rejected' });
  });

  it('two connections of one organization are two catalog entries reaching two services', async () => {
    const store = new InMemoryConfigStore();
    const other = await startReferenceServer({ token: 'other-token' });
    try {
      await store.save(TENANT, remoteRow());
      const { source: otherName, ...otherCaps } = other.capabilities;
      await store.save(
        TENANT,
        remoteRow({
          connectionId: 'beta',
          nonSecrets: { baseUrl: other.httpUrl, transport: 'http', sourceName: otherName, capabilities: { ...otherCaps, capturedAt: 'x' } },
          secrets: { bearerToken: 'other-token' },
        }),
      );
      const resolver = resolverFor(store);
      const registry = new TenantPluginRegistry(resolver, store);
      const listed = (await registry.listFor(TENANT)).filter((p) => p.source === 'remote');
      expect(listed.map((p) => p.connectionId).sort()).toEqual(['acme', 'beta']);
      const beta = await resolver.resolve(TENANT, 'remote', 'beta');
      if (beta.status !== 'ok') throw new Error('expected ok');
      const r = await beta.registry.invoke('remote', 'listStreams', {}, { tenantId: TENANT, actorId: 'agent', connectionId: 'beta' });
      expect(r.partial).toBeUndefined();
    } finally {
      await other.stop();
    }
  });

  it('SC-001 (negative): an org with NO remote connection never lists remote', async () => {
    const store = new InMemoryConfigStore();
    const registry = new TenantPluginRegistry(resolverFor(store), store);
    expect((await registry.listFor(TENANT)).some((p) => p.source === 'remote')).toBe(false);
  });
});
