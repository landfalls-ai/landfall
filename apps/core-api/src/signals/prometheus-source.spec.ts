// prometheus-source.spec.ts — 20260824-otel-collector, T024: wiring 'prometheus' into
// TenantCredentialResolver's SOURCE_TO_INTEGRATION/buildRegistry, mirroring
// sentry-source.spec.ts's/github-source.spec.ts's resolve()/configuredSources() coverage.
//
// This is also SC-002's structural proof: an org with a connected Prometheus adapter gets
// 'prometheus' in configuredConnections()/listFor() with ZERO change to any file under
// libs/diagnosis-agent/** or apps/core-api/src/diagnosis/** — this spec exercises exactly the
// discovery path the agent's tools actually consume (TenantPluginRegistry.listFor ->
// resolver.configuredConnections/resolve), and touches no agent file at all.
//
// specs/107-url-read-time-revalidation (epic #331): `TenantCredentialResolver` now guards
// 'prometheus' reads with a REAL address/scheme re-validation (`guardedFetch`, never
// interceptable by stubbing `globalThis.fetch` — it dials `node:http`/`node:https` directly). So
// every test that actually invokes a read runs against a REAL local `node:http` server on
// loopback (permitted by the guard's own dev-exemption when `nodeEnv` is not `'production'`,
// which every resolver built here leaves unset) rather than a stubbed global fetch.
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '55555555-5555-4555-8555-555555555555';

interface CapturedRequest {
  url?: string;
}

/** A real local Prometheus-shaped server: any GET answers `{status:'success',
 * data: []}`, capturing every request. */
function startFakePrometheus(): { server: Server; requests: CapturedRequest[] } {
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'success', data: [] }));
  });
  return { server, requests };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function prometheusRow(baseUrl: string, overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'prometheus',
    connectionId: 'default',
    configured: true,
    nonSecrets: { baseUrl },
    secrets: {},
    secretKeys: [],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('TenantCredentialResolver — prometheus source (20260824-otel-collector)', () => {
  let fake: ReturnType<typeof startFakePrometheus>;
  let baseUrl: string;

  beforeAll(async () => {
    fake = startFakePrometheus();
    const port = await listen(fake.server);
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => fake.server.close(() => resolve()));
  });

  beforeEach(() => {
    fake.requests.length = 0;
  });

  it("SOURCE_TO_INTEGRATION maps 'prometheus' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.prometheus).toBe('prometheus');
  });

  it('resolves a configured prometheus connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, prometheusRow(baseUrl));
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
    await store.save(TENANT, prometheusRow(baseUrl));
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('prometheus');
  });

  it('refuses (never crashes) when baseUrl is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, prometheusRow(baseUrl, { nonSecrets: {} }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'prometheus');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different baseUrls get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '66666666-6666-4666-8666-666666666666';
    const fakeA = startFakePrometheus();
    const fakeB = startFakePrometheus();
    const portA = await listen(fakeA.server);
    const portB = await listen(fakeB.server);
    try {
      await store.save(TENANT, prometheusRow(`http://127.0.0.1:${portA}`));
      await store.save(TENANT_B, prometheusRow(`http://127.0.0.1:${portB}`));

      const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
      const a = await resolver.resolve(TENANT, 'prometheus');
      const b = await resolver.resolve(TENANT_B, 'prometheus');
      if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

      await a.registry.invoke('prometheus', 'listMetrics', {}, { tenantId: TENANT, actorId: 'agent' });
      await b.registry.invoke('prometheus', 'listMetrics', {}, { tenantId: TENANT_B, actorId: 'agent' });

      // Each tenant's read reached ONLY its own server — never the other's.
      expect(fakeA.requests).toHaveLength(1);
      expect(fakeB.requests).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve) => fakeA.server.close(() => resolve()));
      await new Promise<void>((resolve) => fakeB.server.close(() => resolve()));
    }
  });

  // SC-002: the structural discovery proof this feature's spec explicitly requires — a
  // connected Prometheus adapter reaches the SAME TenantPluginRegistry.listFor() every other
  // source (Datadog/CloudWatch/Sentry) already reaches the agent through, with zero code under
  // libs/diagnosis-agent/** or apps/core-api/src/diagnosis/** touched by this feature.
  it('SC-002: an org with a connected prometheus adapter gets prometheus in listFor(), with no agent-side code involved', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, prometheusRow(baseUrl));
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
