// integration-config-durability.integration-spec.ts — feature 041 (GitHub issue
// #120), the MVP acceptance gate: a durable, secret-manager-backed ConfigStore
// behind the UNCHANGED ConfigStore port.
//
//   US1 (SC-001)  non-secret config + health history survive a full app-context
//        restart against the SAME database; re-configuring updates the single
//        existing row (no duplicates, FR-005); recording health for an
//        unconfigured provider creates no row (FR-006).
//   isolation (SC-004)  org B's listing never shows org A's config, and a raw
//        query scoped to org B's tenant GUC never returns org A's row — the
//        boundary is DB-enforced (RLS), not only application filtering.
//   US2 (SC-002/SC-003)  a sentinel secret value survives the same restart and
//        resolves through a server-side credential path (IntegrationsService),
//        while never appearing in any DB column, any HTTP response, or the
//        audit log. Two tenants' secret-manager names never collide (SC-004).
//
// Uses LocalStack `secretsmanager` (via AWS_ENDPOINT_URL) for the real
// AwsSecretsManagerBackend adapter — SC-008, no real cloud credentials. If
// Docker/LocalStack is unavailable this whole suite cannot run (documented,
// same posture as artifacts.integration-spec.ts).
import request from 'supertest';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import type { ConfigStore } from '@landfall/integrations';
import { CONFIG_STORE } from '../../src/integrations/config-store.token';
import { withTenant, PrismaService } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IntegrationsService } from '../../src/integrations/integrations.service';
import {
  DEFAULT_CONNECTION_ID,
  SecretsBackend,
  secretRef,
} from '../../src/integrations/secrets-backend.port';

interface Provider {
  id: string;
  configured: boolean;
  secretKeys: string[];
  nonSecrets: Record<string, unknown>;
  lastHealthStatus: string | null;
  healthFreshness: string;
}

const SENTINEL = 'sk-SENTINEL-041';

/**
 * Secret-name prefix for this spec's LocalStack entries, kept clear of the
 * `landfall/tenants` default.
 *
 * It is a constant rather than a literal repeated at each site because it has
 * to be the SAME value in two places that look unrelated: the environment the
 * app is configured with, and the `secretRef()` calls the assertions compute an
 * expected path from. Drift between them does not fail loudly — it just looks
 * up a path nobody wrote.
 */
const TEST_SECRETS_PREFIX = 'landfall-test/tenants';

/** "Restart the platform": close the current app, then compile + boot a FRESH
 * Nest DI container from the (already env-configured) AppModule against the
 * SAME Postgres — mirrors bootInstance() in bootstrap.ts, minus the realtime
 * WebSocket adapter this spec doesn't need. */
async function rebuildAppContext(
  app: INestApplication,
  override?: { token: unknown; value: unknown },
): Promise<INestApplication> {
  await app.close();
  const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module');
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (override) builder = builder.overrideProvider(override.token).useValue(override.value);
  const moduleRef = await builder.compile();
  const fresh = moduleRef.createNestApplication();
  await fresh.init();
  return fresh;
}

/**
 * A SecretsBackend that is DOWN — every operation rejects, exactly as an
 * unreachable secret manager would (US3 scenarios 3–5). `calls` records that the
 * store really did try to reach it, so "no external provider call happened" can
 * be distinguished from "nothing was attempted at all".
 */
class UnreachableSecretsBackend extends SecretsBackend {
  readonly calls: string[] = [];
  private fail(op: string): never {
    this.calls.push(op);
    throw new Error('secrets backend unreachable: connect ECONNREFUSED (simulated outage)');
  }
  put(): Promise<string> {
    return Promise.resolve().then(() => this.fail('put'));
  }
  get(): Promise<Record<string, string>> {
    return Promise.resolve().then(() => this.fail('get'));
  }
  delete(): Promise<void> {
    return Promise.resolve().then(() => this.fail('delete'));
  }
}

/**
 * Materialise migration `0017_integration_configs`'s `tenant_isolation` policy on
 * the test database, and probe it as a role that cannot bypass it.
 *
 * Two things make this necessary, and both are properties of the harness rather
 * than of the feature:
 *   1. `bootstrap.ts` builds the schema with `prisma db push`, which applies
 *      `schema.prisma` ONLY — it never executes migration SQL, so no RLS policy
 *      shipped in a migration exists in an integration-test database.
 *   2. The harness connects as the container's bootstrap superuser, and a
 *      superuser has `rolbypassrls`, so policies would not apply to it even if
 *      they were present.
 * Without both fixes an "RLS blocks cross-tenant reads" assertion cannot fail
 * for the right reason — or pass for one. The policy text below is copied
 * verbatim from the migration.
 */
async function readAsUnprivilegedTenant(
  prisma: PrismaService,
  tenantId: string,
): Promise<Array<{ tenant_id: string }>> {
  await prisma.$executeRawUnsafe('ALTER TABLE integration_configs ENABLE ROW LEVEL SECURITY');
  await prisma.$executeRawUnsafe('ALTER TABLE integration_configs FORCE ROW LEVEL SECURITY');
  await prisma.$executeRawUnsafe('DROP POLICY IF EXISTS tenant_isolation ON integration_configs');
  await prisma.$executeRawUnsafe(
    `CREATE POLICY tenant_isolation ON integration_configs
       USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
       WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid)`,
  );
  await prisma.$executeRawUnsafe(
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rls_probe') THEN CREATE ROLE rls_probe NOLOGIN; END IF;
     END $$`,
  );
  await prisma.$executeRawUnsafe('GRANT SELECT ON integration_configs TO rls_probe');

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      await tx.$executeRawUnsafe('SET LOCAL ROLE rls_probe');
      // NOTE: no WHERE clause. Anything returned here got past the DB policy,
      // not past an application filter.
      return tx.$queryRawUnsafe<Array<{ tenant_id: string }>>('SELECT tenant_id FROM integration_configs');
    });
  } finally {
    // Restore the harness's usual "no RLS" shape so the later raw table dump
    // (the SC-003 no-leak check) still sees every row and cannot pass vacuously.
    await prisma.$executeRawUnsafe('ALTER TABLE integration_configs NO FORCE ROW LEVEL SECURITY');
    await prisma.$executeRawUnsafe('ALTER TABLE integration_configs DISABLE ROW LEVEL SECURITY');
  }
}

async function resolveTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { slug }, select: { id: true } });
  if (!org) throw new Error(`test setup: organization not found for slug ${slug}`);
  return org.id;
}

describe('durable, secret-manager-backed integration ConfigStore (feature 041) integration', () => {
  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let app: INestApplication;
  let server: Server;

  const slugA = 'config-durability-org-a';
  const slugB = 'config-durability-org-b';
  let tokenA: string;
  let tokenB: string;

  // This is the only spec that repoints the process-wide AWS/secrets env, so it
  // restores it afterwards. Jest gives each test file its own environment today,
  // so nothing currently leaks — but the leak would be silent and confusing if
  // that ever changed (a later spec would build an AwsSecretsManagerBackend
  // aimed at a LocalStack container this spec has already stopped).
  const savedEnv: Record<string, string | undefined> = {};
  const setEnv = (key: string, value: string) => {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  };

  beforeAll(async () => {
    localstack = await startLocalStack();
    // Point the AWS SDK clients (S3 AND SecretsManager) at LocalStack, and
    // select the REAL AwsSecretsManagerBackend BEFORE the app boots — this is
    // the one spec in the suite that exercises it end to end (every other spec
    // uses the test-only in-memory backend via bootstrap.ts's default).
    setEnv('AWS_ENDPOINT_URL', localstack.endpoint);
    setEnv('AWS_REGION', localstack.region);
    setEnv('AWS_ACCESS_KEY_ID', localstack.credentials.accessKeyId);
    setEnv('AWS_SECRET_ACCESS_KEY', localstack.credentials.secretAccessKey);
    setEnv('INTEGRATION_SECRETS_BACKEND', 'aws');
    setEnv('INTEGRATION_SECRETS_PREFIX', TEST_SECRETS_PREFIX);
    // specs/335-mock-adapter-registry-decision (FR-006): `mock` is registered
    // only under this explicit opt-in flag now — this suite asserts on `mock`
    // row durability/dedup/cross-org isolation through the real controller
    // below, so it opts in via the SAME `setEnv`/restore mechanism this file
    // already uses for its other process-wide env repoints.
    setEnv('LANDFALL_MOCK_PROVIDER', '1');

    stack = await startStack();
    app = stack.app;
    server = app.getHttpServer();

    tokenA = await onboardUser(app, 'config-durability-a@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${tokenA}`).send({ name: 'Config Durability A', slug: slugA }).expect(201);
    tokenB = await onboardUser(app, 'config-durability-b@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${tokenB}`).send({ name: 'Config Durability B', slug: slugB }).expect(201);
  }, 240_000);

  afterAll(async () => {
    // `stack.app` is kept in sync after every in-test rebuild (see below), so
    // `stack.stop()` closes the CURRENT app and then stops every container.
    await stack?.stop();
    await localstack?.stop();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }, 60_000);

  const authA = () => ({ Authorization: `Bearer ${tokenA}` });
  const authB = () => ({ Authorization: `Bearer ${tokenB}` });

  // ---- US1: non-secret config + health history survive a restart (SC-001) ----

  it('persists config across a restart, converges re-configure to one row, and leaves an unconfigured provider a no-op (US1 scenarios 1/2/4/5)', async () => {
    // Configure once, run a passing health check.
    // specs/106-url-ssrf-boundary: `baseUrl` is now checked at configure-time
    // (`checkUrlFields`) — `*.example` is an IANA-RESERVED, NEVER-resolving
    // TLD (unlike `example.com`/`.org`/`.net` themselves, which ARE real,
    // resolvable, IANA-operated domains), so a value under it is refused as
    // `dns_failure`. `mock` is never in `VERIFY_BEFORE_SAVE`, so this URL is
    // never actually fetched — only its address needs to be real/resolvable.
    await request(server).post(`/o/${slugA}/integrations/mock/configure`).set(authA()).send({ config: { apiKey: 'sk-mock-1', baseUrl: 'https://example.com/first' } }).expect(201);
    await request(server).post(`/o/${slugA}/integrations/mock/health-check`).set(authA()).send({ config: { apiKey: 'sk-mock-1' } }).expect(200);

    // Re-configure (edit) the SAME provider — scenario 4: must update, not duplicate.
    await request(server).post(`/o/${slugA}/integrations/mock/configure`).set(authA()).send({ config: { apiKey: 'sk-mock-2', baseUrl: 'https://example.com/updated' } }).expect(201);

    // Scenario 5: record a health outcome for a provider NEVER configured on
    // this tenant — must be a no-op, not an implicit configure.
    await request(server).post(`/o/${slugA}/integrations/slack/health-check`).set(authA()).send({ config: {} }).expect(200);

    // ---- restart the platform against the SAME database ----
    app = await rebuildAppContext(app);
    stack.app = app; // keep teardown pointed at the current app
    server = app.getHttpServer();

    const res = await request(server).get(`/o/${slugA}/integrations`).set(authA()).expect(200);
    const providers = (res.body as { providers: Provider[] }).providers;

    const mock = providers.find((p) => p.id === 'mock')!;
    expect(mock.configured).toBe(true);
    expect(mock.nonSecrets).toMatchObject({ baseUrl: 'https://example.com/updated' }); // the LATEST edit
    expect(mock.secretKeys).toContain('apiKey');
    expect(mock.lastHealthStatus).toBe('connected');
    expect(mock.healthFreshness).toBe('fresh');

    const slack = providers.find((p) => p.id === 'slack')!;
    expect(slack.configured).toBe(false); // health-check on an unconfigured provider never configured it
    expect(slack.healthFreshness).toBe('never');

    // No duplicate row: exactly one (tenant, 'mock') row despite two configures.
    const prisma = app.get(PrismaService);
    const tenantA = await resolveTenantId(prisma, slugA);
    const mockRowCount = await withTenant(prisma, tenantA, (tx) => tx.integrationConfig.count({ where: { tenantId: tenantA, integrationId: 'mock' } }));
    expect(mockRowCount).toBe(1);
    // ...and scenario 5 really created NO row for slack.
    const slackRowCount = await withTenant(prisma, tenantA, (tx) => tx.integrationConfig.count({ where: { tenantId: tenantA, integrationId: 'slack' } }));
    expect(slackRowCount).toBe(0);
  }, 120_000);

  // ---- cross-tenant isolation: DB-enforced, not just application filtering (SC-004) ----

  it("never returns org A's config to org B — enforced at the RLS policy, not only by the application query", async () => {
    const resB = await request(server).get(`/o/${slugB}/integrations`).set(authB()).expect(200);
    const mockB = (resB.body as { providers: Provider[] }).providers.find((p) => p.id === 'mock')!;
    expect(mockB.configured).toBe(false); // org B never configured 'mock'

    const prisma = app.get(PrismaService);
    const tenantA = await resolveTenantId(prisma, slugA);
    const tenantB = await resolveTenantId(prisma, slugB);

    // Give org B a row of its own, so the probe below has something it SHOULD
    // see. Without this the "org A is invisible" assertion could pass simply
    // because the probe saw nothing at all.
    await request(server)
      .post(`/o/${slugB}/integrations/teams/configure`)
      .set(authB())
      .send({ config: { webhookUrl: 'https://example.com/hook/org-b' } })
      .expect(201);

    // Sanity: org A really does have rows, so "A is invisible" is a real result.
    const rowsOfA = await withTenant(prisma, tenantA, (tx) =>
      tx.integrationConfig.findMany({ where: { tenantId: tenantA } }),
    );
    expect(rowsOfA.length).toBeGreaterThan(0);

    // Under org B's tenant GUC, a scan with NO application-side tenant filter,
    // as a role that cannot bypass RLS, must still yield only org B's own rows —
    // the boundary is the DB policy, not the app's WHERE clause.
    const visibleUnderB = await readAsUnprivilegedTenant(prisma, tenantB);
    expect(visibleUnderB.length).toBeGreaterThan(0); // the probe can read SOMETHING
    expect(visibleUnderB.every((r) => r.tenant_id === tenantB)).toBe(true);
    expect(visibleUnderB.some((r) => r.tenant_id === tenantA)).toBe(false);
  }, 60_000);

  // ---- US2: a sentinel secret survives the restart, resolves server-side, and never leaks (SC-002/SC-003/SC-004) ----

  it('a sentinel secret value survives a restart, resolves through the server-side credential path, and never leaks (US2 scenarios 1-6)', async () => {
    await request(server).post(`/o/${slugA}/integrations/slack/configure`).set(authA()).send({ config: { botToken: SENTINEL, defaultChannel: '#incidents' } }).expect(201);
    await request(server).post(`/o/${slugB}/integrations/slack/configure`).set(authB()).send({ config: { botToken: 'sk-org-b-different', defaultChannel: '#other' } }).expect(201);

    // ---- restart again ----
    app = await rebuildAppContext(app);
    stack.app = app;
    server = app.getHttpServer();

    const prisma = app.get(PrismaService);
    const tenantA = await resolveTenantId(prisma, slugA);
    const tenantB = await resolveTenantId(prisma, slugB);

    // Server-side credential resolution (SC-002): the sentinel comes back
    // exactly, through the SAME merged non-secret + secret shape callers
    // received before the restart — NO controller ever returns this.
    const integrations = app.get(IntegrationsService);
    const resolvedA = await integrations.slackConfigResolver()(tenantA);
    expect(resolvedA).toMatchObject({ botToken: SENTINEL, defaultChannel: '#incidents' });

    // Cross-tenant secret isolation (SC-004): org B's resolution returns ONLY
    // its own value, and the two secret-manager references differ by tenant.
    const resolvedB = await integrations.slackConfigResolver()(tenantB);
    expect(resolvedB).toMatchObject({ botToken: 'sk-org-b-different' });
    const rowA = await withTenant(prisma, tenantA, (tx) => tx.integrationConfig.findUnique({ where: { tenantId_integrationId_connectionId: { tenantId: tenantA, integrationId: 'slack', connectionId: 'default' } } }));
    const rowB = await withTenant(prisma, tenantB, (tx) => tx.integrationConfig.findUnique({ where: { tenantId_integrationId_connectionId: { tenantId: tenantB, integrationId: 'slack', connectionId: 'default' } } }));
    expect(rowA!.secretRef).not.toBe(rowB!.secretRef);
    expect(rowA!.secretRef).toContain(tenantA);
    expect(rowB!.secretRef).toContain(tenantB);

    // ---- SC-003: the sentinel appears in NO column, NO HTTP response, NO audit record ----

    // (a) no column of integration_configs, dumped as text.
    const dump = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>('SELECT * FROM integration_configs');
    expect(JSON.stringify(dump)).not.toContain(SENTINEL);

    // (b) no HTTP response from the integrations surface.
    const listing = await request(server).get(`/o/${slugA}/integrations`).set(authA()).expect(200);
    expect(JSON.stringify(listing.body)).not.toContain(SENTINEL);
    const healthCheck = await request(server).post(`/o/${slugA}/integrations/slack/health-check`).set(authA()).send({ config: { botToken: SENTINEL } }).expect(200);
    expect(JSON.stringify(healthCheck.body)).not.toContain(SENTINEL);
    const egressStatus = await request(server).get(`/o/${slugA}/oncall/egress`).set(authA()).expect(200);
    expect(JSON.stringify(egressStatus.body)).not.toContain(SENTINEL);

    // (c) no audit-log record for the configure request.
    const audit = await request(server).get(`/o/${slugA}/audit`).set(authA()).expect(200);
    expect(JSON.stringify(audit.body)).not.toContain(SENTINEL);
  }, 120_000);

  // ---- US3: rotation is wholesale, and a secrets outage fails closed ----

  it('replaces the secret value wholesale on re-configure through the wizard, and never echoes it back (T028, SC-007, US3 scenario 1)', async () => {
    // Uses `slack`, NOT `datadog`, even though datadog is the only registered
    // provider with two secret fields.
    //
    // Feature 046 (FR-027) put datadog in VERIFY_BEFORE_SAVE: `configure` now
    // calls the provider for real and refuses to persist anything the provider
    // will not authenticate. That is the point of the feature, so this spec must
    // not stub it out — a test that disables the check would keep passing on the
    // day the check breaks. Fake datadog keys therefore cannot reach the store
    // through the wizard at all, by design.
    //
    // Slack is not verification-gated, and its schema still exercises what this
    // test is about: one secret field (`botToken`) and one non-secret
    // (`defaultChannel`), so the partition is real. The half this cannot show —
    // a secret key REMOVED from the set — is asserted at the port in the next
    // test, where a provider's live credentials are not in the way.
    const prisma = app.get(PrismaService);
    const tenantA = await resolveTenantId(prisma, slugA);
    const backend = app.get(SecretsBackend);
    const ref = secretRef(tenantA, 'slack', DEFAULT_CONNECTION_ID, TEST_SECRETS_PREFIX);

    await request(server)
      .post(`/o/${slugA}/integrations/slack/configure`)
      .set(authA())
      .send({ config: { botToken: 'xoxb-v1', defaultChannel: '#incidents' } })
      .expect(201);
    expect(await backend.get(ref)).toEqual({ botToken: 'xoxb-v1' });

    // Rotate the token and change the non-secret alongside it.
    await request(server)
      .post(`/o/${slugA}/integrations/slack/configure`)
      .set(authA())
      .send({ config: { botToken: 'xoxb-v2', defaultChannel: '#ops' } })
      .expect(201);

    // The secret-manager entry is replaced, not merged: the old value is gone.
    expect(await backend.get(ref)).toEqual({ botToken: 'xoxb-v2' });

    // ...and the row agrees, both in `secret_keys` and in the non-secret config.
    const row = await withTenant(prisma, tenantA, (tx) =>
      tx.integrationConfig.findUnique({
        where: { tenantId_integrationId_connectionId: { tenantId: tenantA, integrationId: 'slack', connectionId: 'default' } },
      }),
    );
    expect(row!.secretKeys).toEqual(['botToken']);
    expect(row!.nonSecrets).toMatchObject({ defaultChannel: '#ops' });

    // Exactly one row survives two configures (no rotation-by-duplication).
    const count = await withTenant(prisma, tenantA, (tx) =>
      tx.integrationConfig.count({ where: { tenantId: tenantA, integrationId: 'slack' } }),
    );
    expect(count).toBe(1);

    // The listing never carries a value, only the key name.
    const listing = await request(server).get(`/o/${slugA}/integrations`).set(authA()).expect(200);
    const slack = (listing.body as { providers: Provider[] }).providers.find((p) => p.id === 'slack')!;
    expect(slack.secretKeys).toEqual(['botToken']);
    expect(JSON.stringify(listing.body)).not.toContain('xoxb-v1');
    expect(JSON.stringify(listing.body)).not.toContain('xoxb-v2');
  }, 120_000);

  it('drops a secret key that is no longer in the set, rather than merging it forward (T028, SC-007, US3 scenario 2)', async () => {
    // The other half of wholesale replacement: not "the value changed" but "the
    // key is gone". Exercised at the ConfigStore PORT for the same reason the
    // deletion test below is — the only registered providers with two secret
    // fields (datadog, aws) are both verification-gated by feature 046, so the
    // wizard cannot reach the store with credentials a test can invent.
    //
    // This is the store's contract, not the wizard's: `save` is handed a secret
    // SET, and what it writes must be that set and nothing carried over.
    const prisma = app.get(PrismaService);
    const tenantB = await resolveTenantId(prisma, slugB);
    const backend = app.get(SecretsBackend);
    const store = app.get<ConfigStore>(CONFIG_STORE);
    const ref = secretRef(tenantB, 'two-secret-probe', DEFAULT_CONNECTION_ID, TEST_SECRETS_PREFIX);

    await store.save(tenantB, {
      integrationId: 'two-secret-probe',
      connectionId: 'default',
      configured: true,
      nonSecrets: { site: 'datadoghq.com' },
      secretKeys: ['apiKey', 'appKey'],
      secrets: { apiKey: 'key-v1', appKey: 'app-v1' },
      configuredAt: new Date().toISOString(),
    });
    expect(await backend.get(ref)).toEqual({ apiKey: 'key-v1', appKey: 'app-v1' });

    // Re-save with appKey absent from the set entirely, and apiKey rotated.
    await store.save(tenantB, {
      integrationId: 'two-secret-probe',
      connectionId: 'default',
      configured: true,
      nonSecrets: { site: 'datadoghq.eu' },
      secretKeys: ['apiKey'],
      secrets: { apiKey: 'key-v2' },
      configuredAt: new Date().toISOString(),
    });

    // No stale appKey survives — the set was replaced, not merged.
    expect(await backend.get(ref)).toEqual({ apiKey: 'key-v2' });

    const row = await withTenant(prisma, tenantB, (tx) =>
      tx.integrationConfig.findUnique({
        where: { tenantId_integrationId_connectionId: { tenantId: tenantB, integrationId: 'two-secret-probe', connectionId: 'default' } },
      }),
    );
    expect(row!.secretKeys).toEqual(['apiKey']);
    expect(row!.nonSecrets).toMatchObject({ site: 'datadoghq.eu' });

    // Exactly one row survives two saves (no rotation-by-duplication).
    const count = await withTenant(prisma, tenantB, (tx) =>
      tx.integrationConfig.count({ where: { tenantId: tenantB, integrationId: 'two-secret-probe' } }),
    );
    expect(count).toBe(1);
  }, 120_000);

  it('deletes the secret-manager entry when a save leaves no secrets at all, rather than orphaning it (T025, FR-013)', async () => {
    // Exercised at the ConfigStore PORT, not over HTTP: every provider in the
    // registry today declares at least one *required* secret, so `validateConfig`
    // makes "configured, but with an empty secret set" unreachable through the
    // wizard. It is reachable through the port — feature 028's `oncall-egress`
    // marker already saves with `secrets: {}` — and a future all-optional-secret
    // provider would reach it from the wizard too. The orphan must not be
    // possible either way.
    const prisma = app.get(PrismaService);
    const tenantB = await resolveTenantId(prisma, slugB);
    const backend = app.get(SecretsBackend);
    const store = app.get<ConfigStore>(CONFIG_STORE);
    const ref = secretRef(tenantB, 'rotation-probe', DEFAULT_CONNECTION_ID, TEST_SECRETS_PREFIX);

    await store.save(tenantB, {
      integrationId: 'rotation-probe', connectionId: 'default',
      configured: true,
      nonSecrets: { note: 'first' },
      secretKeys: ['apiKey'],
      secrets: { apiKey: 'probe-secret-to-be-removed' },
      configuredAt: new Date().toISOString(),
    });
    expect(await backend.get(ref)).toEqual({ apiKey: 'probe-secret-to-be-removed' });

    // Re-save with the secret blanked out. `effectiveSecrets()` treats a blank
    // string as unset, so the new secret set is empty and the entry must be
    // DELETED — nulling the row's `secret_ref` is not enough on its own.
    await store.save(tenantB, {
      integrationId: 'rotation-probe', connectionId: 'default',
      configured: true,
      nonSecrets: { note: 'second' },
      secretKeys: [],
      secrets: { apiKey: '   ' },
      configuredAt: new Date().toISOString(),
    });

    const row = await withTenant(prisma, tenantB, (tx) =>
      tx.integrationConfig.findUnique({
        where: { tenantId_integrationId_connectionId: { tenantId: tenantB, integrationId: 'rotation-probe', connectionId: 'default' } },
      }),
    );
    expect(row!.secretRef).toBeNull();
    expect(row!.secretKeys).toEqual([]);
    expect(row!.nonSecrets).toMatchObject({ note: 'second' });
    // The AWS adapter maps a deleted entry to `{}` — nothing left behind.
    expect(await backend.get(ref)).toEqual({});
  }, 120_000);

  describe('with an unreachable secrets backend', () => {
    let broken: UnreachableSecretsBackend;

    beforeAll(async () => {
      broken = new UnreachableSecretsBackend();
      app = await rebuildAppContext(app, { token: SecretsBackend, value: broken });
      stack.app = app;
      server = app.getHttpServer();
    }, 120_000);

    it('fails closed: no adapter is invoked with a partial credential set, and a configure writes no row (T029, SC-006, US3 scenarios 3+5)', async () => {
      const prisma = app.get(PrismaService);
      const tenantA = await resolveTenantId(prisma, slugA);
      const integrations = app.get(IntegrationsService);

      // (1) Resolving an ALREADY-configured provider's credentials must reject,
      //     not return a config missing its token.
      broken.calls.length = 0;
      await expect(integrations.slackConfigResolver()(tenantA)).rejects.toThrow(/unreachable/);
      expect(broken.calls).toContain('get'); // it really did reach the credential step

      // (2) Every operation that would make a real external provider call must
      //     reject at credential resolution, BEFORE the adapter is touched.
      await expect(integrations.lookupSlackUser(slugA, 'someone@example.com')).rejects.toThrow(/unreachable/);
      await expect(integrations.ensureSlackChannel(slugA, { incidentId: 'i-1' })).rejects.toThrow(/unreachable/);

      // (3) A configure during the outage must fail AND leave no row claiming the
      //     provider is set up (FR-016: the secret write precedes the row write).
      await request(server)
        .post(`/o/${slugA}/integrations/opsgenie/configure`)
        .set(authA())
        .send({ config: { apiKey: 'og-during-outage' } })
        .expect((res) => {
          if (res.status < 400) throw new Error(`expected a failure, got ${res.status}`);
        });
      const orphan = await withTenant(prisma, tenantA, (tx) =>
        tx.integrationConfig.count({ where: { tenantId: tenantA, integrationId: 'opsgenie' } }),
      );
      expect(orphan).toBe(0);
    }, 120_000);

    it('still answers the read-only surfaces during the outage (T030, FR-017, US3 scenario 4)', async () => {
      broken.calls.length = 0;

      const listing = await request(server).get(`/o/${slugA}/integrations`).set(authA()).expect(200);
      const providers = (listing.body as { providers: Provider[] }).providers;
      const mock = providers.find((p) => p.id === 'mock')!;
      expect(mock.configured).toBe(true); // configured status survives
      expect(mock.secretKeys).toContain('apiKey'); // which keys are set survives
      expect(mock.lastHealthStatus).toBe('connected'); // health history survives

      await request(server).get(`/o/${slugA}/oncall/egress`).set(authA()).expect(200);

      // The decisive assertion: neither read path touched the secrets backend at
      // all, which is *why* they are outage-tolerant.
      expect(broken.calls).toEqual([]);
    }, 120_000);
  });
});
