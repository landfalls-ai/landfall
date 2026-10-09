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
//
// specs/107-url-read-time-revalidation (epic #331): `TenantCredentialResolver` now guards 'loki'
// reads with a REAL address/scheme re-validation (`guardedFetch`, never interceptable by stubbing
// `globalThis.fetch` — it dials `node:http`/`node:https` directly). So every test that actually
// invokes a read runs against a REAL local `node:http` server on loopback (permitted by the
// guard's own dev-exemption when `nodeEnv` is not `'production'`, which every resolver built here
// leaves unset) rather than a stubbed global fetch.
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '77777777-7777-4777-8777-777777777777';

interface CapturedRequest {
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}

/** A real local Loki-shaped server: any GET (labels, health check) answers
 * `{status:'success', data: []}`, capturing every request. */
function startFakeLoki(): { server: Server; requests: CapturedRequest[] } {
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'success', data: [] }));
  });
  return { server, requests };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function lokiRow(baseUrl: string, overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'loki',
    connectionId: 'default',
    configured: true,
    nonSecrets: { baseUrl },
    secrets: {},
    secretKeys: [],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('TenantCredentialResolver — loki source (20260821-160438-loki)', () => {
  let fake: ReturnType<typeof startFakeLoki>;
  let baseUrl: string;

  beforeAll(async () => {
    fake = startFakeLoki();
    const port = await listen(fake.server);
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => fake.server.close(() => resolve()));
  });

  beforeEach(() => {
    fake.requests.length = 0;
  });

  it("SOURCE_TO_INTEGRATION maps 'loki' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.loki).toBe('loki');
  });

  it('resolves a configured loki connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, lokiRow(baseUrl));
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
    await store.save(TENANT, lokiRow(baseUrl));
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('loki');
  });

  it('refuses (never crashes) when baseUrl is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, lokiRow(baseUrl, { nonSecrets: {} }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'loki');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different baseUrls get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '88888888-8888-4888-8888-888888888888';
    const fakeA = startFakeLoki();
    const fakeB = startFakeLoki();
    const portA = await listen(fakeA.server);
    const portB = await listen(fakeB.server);
    try {
      await store.save(TENANT, lokiRow(`http://127.0.0.1:${portA}`));
      await store.save(TENANT_B, lokiRow(`http://127.0.0.1:${portB}`));

      const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
      const a = await resolver.resolve(TENANT, 'loki');
      const b = await resolver.resolve(TENANT_B, 'loki');
      if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

      await a.registry.invoke('loki', 'listLabels', {}, { tenantId: TENANT, actorId: 'agent' });
      await b.registry.invoke('loki', 'listLabels', {}, { tenantId: TENANT_B, actorId: 'agent' });

      // Each tenant's read reached ONLY its own server — never the other's.
      expect(fakeA.requests).toHaveLength(1);
      expect(fakeB.requests).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve) => fakeA.server.close(() => resolve()));
      await new Promise<void>((resolve) => fakeB.server.close(() => resolve()));
    }
  });

  it('sends X-Scope-OrgID (research.md R11) when the stored connection carries a tenantId', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, lokiRow(baseUrl, { nonSecrets: { baseUrl, tenantId: 'acme' } }));

    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const resolution = await resolver.resolve(TENANT, 'loki');
    if (resolution.status !== 'ok') throw new Error('expected ok');
    await resolution.registry.invoke('loki', 'listLabels', {}, { tenantId: TENANT, actorId: 'agent' });

    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.headers['x-scope-orgid']).toBe('acme');
  });

  // SC-002 / contracts/loki-signal-plugin.md "reaching the agent": the structural discovery proof
  // this feature's spec explicitly requires — a connected Loki adapter reaches the SAME
  // TenantPluginRegistry.listFor() every other source (Datadog/CloudWatch/Sentry/Prometheus)
  // already reaches the agent through, with zero code under libs/diagnosis-agent/** or
  // apps/core-api/src/diagnosis/** touched by this feature.
  it('SC-002: an org with a connected loki adapter gets loki in listFor(), with no agent-side code involved', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, lokiRow(baseUrl));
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
