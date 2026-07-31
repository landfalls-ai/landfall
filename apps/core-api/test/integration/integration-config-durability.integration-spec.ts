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
import { withTenant, PrismaService } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IntegrationsService } from '../../src/integrations/integrations.service';

interface Provider {
  id: string;
  configured: boolean;
  secretKeys: string[];
  nonSecrets: Record<string, unknown>;
  lastHealthStatus: string | null;
  healthFreshness: string;
}

const SENTINEL = 'sk-SENTINEL-041';

/** "Restart the platform": close the current app, then compile + boot a FRESH
 * Nest DI container from the (already env-configured) AppModule against the
 * SAME Postgres — mirrors bootInstance() in bootstrap.ts, minus the realtime
 * WebSocket adapter this spec doesn't need. */
async function rebuildAppContext(app: INestApplication): Promise<INestApplication> {
  await app.close();
  const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const fresh = moduleRef.createNestApplication();
  await fresh.init();
  return fresh;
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

  beforeAll(async () => {
    localstack = await startLocalStack();
    // Point the AWS SDK clients (S3 AND SecretsManager) at LocalStack, and
    // select the REAL AwsSecretsManagerBackend BEFORE the app boots — this is
    // the one spec in the suite that exercises it end to end (every other spec
    // uses the test-only in-memory backend via bootstrap.ts's default).
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;
    process.env.INTEGRATION_SECRETS_BACKEND = 'aws';
    process.env.INTEGRATION_SECRETS_PREFIX = 'landfall-test/tenants';

    stack = await startStack();
    app = stack.app;
    server = app.getHttpServer();

    tokenA = await onboardUser(app, stack.mailhogApiUrl, 'config-durability-a@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${tokenA}`).send({ name: 'Config Durability A', slug: slugA }).expect(201);
    tokenB = await onboardUser(app, stack.mailhogApiUrl, 'config-durability-b@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${tokenB}`).send({ name: 'Config Durability B', slug: slugB }).expect(201);
  }, 240_000);

  afterAll(async () => {
    // `stack.app` is kept in sync after every in-test rebuild (see below), so
    // `stack.stop()` closes the CURRENT app and then stops every container.
    await stack?.stop();
    await localstack?.stop();
  }, 60_000);

  const authA = () => ({ Authorization: `Bearer ${tokenA}` });
  const authB = () => ({ Authorization: `Bearer ${tokenB}` });

  // ---- US1: non-secret config + health history survive a restart (SC-001) ----

  it('persists config across a restart, converges re-configure to one row, and leaves an unconfigured provider a no-op (US1 scenarios 1/2/4/5)', async () => {
    // Configure once, run a passing health check.
    await request(server).post(`/o/${slugA}/integrations/mock/configure`).set(authA()).send({ config: { apiKey: 'sk-mock-1', baseUrl: 'https://first.example' } }).expect(201);
    await request(server).post(`/o/${slugA}/integrations/mock/health-check`).set(authA()).send({ config: { apiKey: 'sk-mock-1' } }).expect(200);

    // Re-configure (edit) the SAME provider — scenario 4: must update, not duplicate.
    await request(server).post(`/o/${slugA}/integrations/mock/configure`).set(authA()).send({ config: { apiKey: 'sk-mock-2', baseUrl: 'https://updated.example' } }).expect(201);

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
    expect(mock.nonSecrets).toMatchObject({ baseUrl: 'https://updated.example' }); // the LATEST edit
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

    // Under org B's tenant GUC, a scan with NO application-side tenant filter
    // must still yield only org B's own rows (RLS, not the app's WHERE clause).
    const visibleUnderB = await withTenant(prisma, tenantB, (tx) => tx.integrationConfig.findMany());
    expect(visibleUnderB.some((r) => r.tenantId === tenantA)).toBe(false);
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
    const rowA = await withTenant(prisma, tenantA, (tx) => tx.integrationConfig.findUnique({ where: { tenantId_integrationId: { tenantId: tenantA, integrationId: 'slack' } } }));
    const rowB = await withTenant(prisma, tenantB, (tx) => tx.integrationConfig.findUnique({ where: { tenantId_integrationId: { tenantId: tenantB, integrationId: 'slack' } } }));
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
});
