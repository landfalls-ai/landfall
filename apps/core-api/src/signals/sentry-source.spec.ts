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
//
// specs/107-url-read-time-revalidation (epic #331): `TenantCredentialResolver` now guards
// 'sentry' reads with a REAL address/scheme re-validation (`guardedFetch`, never interceptable by
// stubbing `globalThis.fetch` — it dials `node:http`/`node:https` directly). Sentry's default
// `apiBase` is the REAL `https://sentry.io`, so every test that actually invokes a read now sets
// an explicit `apiBase` override pointing at a local `node:http` server on loopback (permitted by
// the guard's own dev-exemption when `nodeEnv` is not `'production'`, which every resolver built
// here leaves unset) — the same override `SentryIntegrationAdapter`'s own self-hosted-origin
// support already documents, never a real network call.
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { AwsIntegrationAdapter, InMemoryConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import { TenantCredentialResolver, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';
import { TenantPluginRegistry } from './tenant-plugin-registry';

const TENANT = '33333333-3333-4333-8333-333333333333';

interface CapturedRequest {
  url?: string;
}

/** A real local Sentry-shaped server: any GET answers `[]`, capturing every request. */
function startFakeSentry(): { server: Server; requests: CapturedRequest[] } {
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('[]');
  });
  return { server, requests };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

function sentryRow(apiBase: string, overrides: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'sentry',
    connectionId: 'default',
    configured: true,
    nonSecrets: { orgSlug: 'acme-inc', projectSlug: 'backend', apiBase },
    secrets: { authToken: 'sntrys_abc123' },
    secretKeys: ['authToken'],
    configuredAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('TenantCredentialResolver — sentry source (feature 20260819-121117)', () => {
  let fake: ReturnType<typeof startFakeSentry>;
  let apiBase: string;

  beforeAll(async () => {
    fake = startFakeSentry();
    const port = await listen(fake.server);
    apiBase = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => fake.server.close(() => resolve()));
  });

  beforeEach(() => {
    fake.requests.length = 0;
  });

  it("SOURCE_TO_INTEGRATION maps 'sentry' to itself", () => {
    expect(SOURCE_TO_INTEGRATION.sentry).toBe('sentry');
  });

  it('resolves a configured sentry connection to a working registry', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, sentryRow(apiBase));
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
    await store.save(TENANT, sentryRow(apiBase));
    resolver.clearCache();
    expect(await resolver.configuredSources(TENANT)).toContain('sentry');
  });

  it('refuses (never crashes) when authToken is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, sentryRow(apiBase, { secrets: {}, secretKeys: [] }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'sentry');
    expect(resolution.status).toBe('invalid-config');
  });

  it('refuses (never crashes) when orgSlug is missing from the stored config', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, sentryRow(apiBase, { nonSecrets: { projectSlug: 'backend', apiBase } }));
    const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());

    const resolution = await resolver.resolve(TENANT, 'sentry');
    expect(resolution.status).toBe('invalid-config');
  });

  it('two tenants with different orgSlugs get independently-scoped plugins (isolation)', async () => {
    const store = new InMemoryConfigStore();
    const TENANT_B = '44444444-4444-4444-8444-444444444444';
    const fakeA = startFakeSentry();
    const fakeB = startFakeSentry();
    const portA = await listen(fakeA.server);
    const portB = await listen(fakeB.server);
    try {
      await store.save(
        TENANT,
        sentryRow(`http://127.0.0.1:${portA}`, { nonSecrets: { orgSlug: 'org-a', projectSlug: 'backend', apiBase: `http://127.0.0.1:${portA}` }, secrets: { authToken: 'token-a' } }),
      );
      await store.save(
        TENANT_B,
        sentryRow(`http://127.0.0.1:${portB}`, { nonSecrets: { orgSlug: 'org-b', projectSlug: 'backend', apiBase: `http://127.0.0.1:${portB}` }, secrets: { authToken: 'token-b' } }),
      );

      const resolver = new TenantCredentialResolver(store, new AwsIntegrationAdapter());
      const a = await resolver.resolve(TENANT, 'sentry');
      const b = await resolver.resolve(TENANT_B, 'sentry');
      if (a.status !== 'ok' || b.status !== 'ok') throw new Error('expected both ok');

      await a.registry.invoke('sentry', 'listIssues', {}, { tenantId: TENANT, actorId: 'agent' });
      await b.registry.invoke('sentry', 'listIssues', {}, { tenantId: TENANT_B, actorId: 'agent' });

      // Each tenant's read reached ONLY its own server (never the other's), and
      // named its OWN org in the path.
      expect(fakeA.requests).toHaveLength(1);
      expect(fakeA.requests[0]?.url).toContain('/projects/org-a/');
      expect(fakeB.requests).toHaveLength(1);
      expect(fakeB.requests[0]?.url).toContain('/projects/org-b/');
    } finally {
      await new Promise<void>((resolve) => fakeA.server.close(() => resolve()));
      await new Promise<void>((resolve) => fakeB.server.close(() => resolve()));
    }
  });

  // SC-004: the structural discovery proof this feature's spec explicitly
  // requires — a connected Sentry adapter reaches the SAME
  // TenantPluginRegistry.listFor() every other source (Datadog/CloudWatch)
  // already reaches the agent through, with zero code under
  // libs/diagnosis-agent/** touched by this feature.
  it('SC-004: an org with a connected sentry adapter gets sentry in listFor(), with no agent-side code involved', async () => {
    const store = new InMemoryConfigStore();
    await store.save(TENANT, sentryRow(apiBase));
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
