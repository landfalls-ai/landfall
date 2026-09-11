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
//
// specs/107-url-read-time-revalidation (epic #331): `TenantCredentialResolver` now guards
// 'grafana' reads with a REAL address/scheme re-validation (`guardedFetch`, never interceptable
// by stubbing `globalThis.fetch` — it dials `node:http`/`node:https` directly). So every test that
// actually invokes a read runs against a REAL local `node:http` server on loopback (permitted by
// the guard's own dev-exemption when `nodeEnv` is not `'production'`, which every resolver built
// here leaves unset) rather than a stubbed global fetch.
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '99999999-9999-4999-8999-999999999999';

interface CapturedRequest {
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}

/** A real local Grafana-shaped server: `/api/datasources` (verify) and
 * `listDatasources`'s own read both answer `200 []`, capturing every request. */
function startFakeGrafana(): { server: Server; port: number; requests: CapturedRequest[] } {
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('[]');
  });
  return { server, port: 0, requests };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function grafanaRow(baseUrl: string, overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'grafana',
    connectionId: 'default',
    configured: true,
    nonSecrets: { baseUrl },
    secrets: { serviceAccountToken: 'glsa_test' },
    secretKeys: ['serviceAccountToken'],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('TenantCredentialResolver — grafana source (20260822-124217-grafana)', () => {
  let fake: ReturnType<typeof startFakeGrafana>;
  let baseUrl: string;

  beforeAll(async () => {
    fake = startFakeGrafana();
    const port = await listen(fake.server);
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => fake.server.close(() => resolve()));
  });

  beforeEach(() => {
    fake.requests.length = 0;
  });

  it("SOURCE_TO_INTEGRATION maps 'grafana' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.grafana).toBe('grafana');
  });

  it('resolves a configured grafana connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow(baseUrl));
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
    await store.save(TENANT, grafanaRow(baseUrl));
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('grafana');
  });

  it('refuses (never crashes) when baseUrl is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow(baseUrl, { nonSecrets: {} }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'grafana');
    expect(resolution.status).toBe('invalid-config');
  });

  it('refuses (never crashes) when serviceAccountToken is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow(baseUrl, { secrets: {}, secretKeys: [] }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'grafana');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different baseUrls get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '00000000-0000-4000-8000-000000000000';
    const fakeA = startFakeGrafana();
    const fakeB = startFakeGrafana();
    const portA = await listen(fakeA.server);
    const portB = await listen(fakeB.server);
    try {
      await store.save(TENANT, grafanaRow(`http://127.0.0.1:${portA}`));
      await store.save(TENANT_B, grafanaRow(`http://127.0.0.1:${portB}`));

      const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
      const a = await resolver.resolve(TENANT, 'grafana');
      const b = await resolver.resolve(TENANT_B, 'grafana');
      if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

      await a.registry.invoke('grafana', 'listDatasources', {}, { tenantId: TENANT, actorId: 'agent' });
      await b.registry.invoke('grafana', 'listDatasources', {}, { tenantId: TENANT_B, actorId: 'agent' });

      // Each tenant's read reached ONLY its own server — never the other's.
      expect(fakeA.requests).toHaveLength(1);
      expect(fakeB.requests).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve) => fakeA.server.close(() => resolve()));
      await new Promise<void>((resolve) => fakeB.server.close(() => resolve()));
    }
  });

  it('sends the bearer token from the stored secret on every request', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow(baseUrl, { secrets: { serviceAccountToken: 'glsa_acme' } }));

    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
    const resolution = await resolver.resolve(TENANT, 'grafana');
    if (resolution.status !== 'ok') throw new Error('expected ok');
    await resolution.registry.invoke('grafana', 'listDatasources', {}, { tenantId: TENANT, actorId: 'agent' });

    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.headers['authorization']).toBe('Bearer glsa_acme');
  });

  // SC-001 / contracts/grafana-signal-plugin.md "reaching the agent": the structural discovery
  // proof this feature's spec explicitly requires — a connected Grafana adapter reaches the SAME
  // TenantPluginRegistry.listFor() every other source (Datadog/CloudWatch/Sentry/Prometheus/Loki)
  // already reaches the agent through, with zero code under libs/diagnosis-agent/** or
  // apps/core-api/src/diagnosis/** touched by this feature.
  it('SC-001: an org with a connected grafana adapter gets grafana in listFor(), with no agent-side code involved', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, grafanaRow(baseUrl));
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
