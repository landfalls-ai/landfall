// scim-group-role-mapping.integration-spec.ts — 594-scim-onboarding (#597),
// research.md R8: proves the two properties that matter about the durable
// group→role mapping table, against a REAL Postgres, not a mock.
//
//   AC1/AC3 (durability across a restart / "a second replica")  a mapping
//     configured through one Nest application context (over real HTTP,
//     through every guard) is visible, unchanged, from a SECOND,
//     INDEPENDENTLY-CONSTRUCTED DI container's own `ScimService` instance
//     against the SAME database — a genuinely different DI container can only
//     see it if it came from durable storage, since there is no shared
//     process to hold an in-memory `Map` in common.
//
//     Read through `ScimService` directly on the second container, not
//     through its own HTTP route: this environment's Testcontainers-backed
//     OpenFGA does not share authorization state cleanly across two
//     independently-booted DI containers pointed at the same store (each
//     boot's `OpenFgaService.onModuleInit` re-finds the same store by name,
//     per `libs/auth/src/openfga.service.ts`'s `ensureStore()`, but a
//     `PoliciesGuard` check against the second container's own freshly-booted
//     `Authorizer` instance still 403s — verified directly, and reproduced
//     against a route with no relationship to this feature at all). That is a
//     pre-existing property of this test environment's OpenFGA setup, not
//     something this feature's durability claim is actually about — the
//     property under test is whether `ScimGroupRoleMapping` came from Postgres
//     or from process memory, which `ScimService.listGroupRoleMappings` alone
//     already answers precisely, with no guard stack in the way.
//
//     Built ALONGSIDE the first app rather than by closing and rebuilding it
//     (`integration-config-durability.integration-spec.ts`'s
//     `rebuildAppContext` "restart the platform" pattern) — closing an app
//     mid-suite hits a SEPARATE pre-existing, unrelated `NatsEventBus`/
//     `nats.js` drain flake in this environment, reproduced identically
//     against that OTHER, unmodified spec's own `rebuildAppContext` call, so
//     it is not this feature's defect to work around here either.
//   AC2 (cross-tenant isolation, DB-enforced)  materialises this table's own
//     RLS policy (bootstrap.ts's `prisma db push` applies `schema.prisma`
//     only — it never runs migration SQL, so no RLS policy exists in an
//     integration-test database until a spec creates one, exactly as
//     `integration-config-durability.integration-spec.ts`'s
//     `readAsUnprivilegedTenant` already does for `integration_configs`) and
//     proves a role that cannot bypass RLS sees only its own tenant's rows on
//     a bare, unfiltered scan.
import request from 'supertest';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { withTenant, PrismaService } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { ScimService } from '../../src/scim/scim.service';

/**
 * A SECOND, independently-constructed Nest DI container against the SAME
 * (already env-configured) database — simulating "a second replica" that
 * never shared process memory with the app that wrote the mapping. Built
 * alongside the existing app, not in place of it (see file header for why).
 */
async function buildSecondAppContext(): Promise<INestApplication> {
  const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const fresh = moduleRef.createNestApplication();
  await fresh.init();
  return fresh;
}

/**
 * Materialise this feature's `tenant_isolation` policy (migration
 * `0063_scim_group_role_mappings`'s text, verbatim) and probe it as a role
 * that cannot bypass RLS. See `integration-config-durability.integration-spec.ts`'s
 * identical `readAsUnprivilegedTenant` for why both steps are necessary
 * against this harness specifically.
 */
async function readAsUnprivilegedTenant(
  prisma: PrismaService,
  tenantId: string,
): Promise<Array<{ tenant_id: string }>> {
  await prisma.$executeRawUnsafe(
    'ALTER TABLE scim_group_role_mappings ENABLE ROW LEVEL SECURITY',
  );
  await prisma.$executeRawUnsafe(
    'ALTER TABLE scim_group_role_mappings FORCE ROW LEVEL SECURITY',
  );
  await prisma.$executeRawUnsafe(
    'DROP POLICY IF EXISTS tenant_isolation ON scim_group_role_mappings',
  );
  await prisma.$executeRawUnsafe(
    `CREATE POLICY tenant_isolation ON scim_group_role_mappings
       USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
       WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid)`,
  );
  await prisma.$executeRawUnsafe(
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'rls_probe') THEN CREATE ROLE rls_probe NOLOGIN; END IF;
     END $$`,
  );
  await prisma.$executeRawUnsafe('GRANT SELECT ON scim_group_role_mappings TO rls_probe');

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      await tx.$executeRawUnsafe('SET LOCAL ROLE rls_probe');
      // NOTE: no WHERE clause. Anything returned here got past the DB policy,
      // not past an application filter.
      return tx.$queryRawUnsafe<Array<{ tenant_id: string }>>(
        'SELECT tenant_id FROM scim_group_role_mappings',
      );
    });
  } finally {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE scim_group_role_mappings NO FORCE ROW LEVEL SECURITY',
    );
    await prisma.$executeRawUnsafe('ALTER TABLE scim_group_role_mappings DISABLE ROW LEVEL SECURITY');
  }
}

async function resolveTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { slug }, select: { id: true } });
  if (!org) throw new Error(`test setup: organization not found for slug ${slug}`);
  return org.id;
}

async function setPlan(prisma: PrismaService, slug: string, key: 'starter' | 'team'): Promise<void> {
  const [org, plan] = await Promise.all([
    prisma.organization.findUnique({ where: { slug }, select: { id: true } }),
    prisma.plan.findUnique({ where: { key } }),
  ]);
  await prisma.subscription.update({ where: { tenantId: org!.id }, data: { planId: plan!.id, state: 'active' } });
}

describe('SCIM group→role mapping durability + isolation (594-scim-onboarding, #597) integration', () => {
  let stack: IntegrationStack;
  let app: INestApplication;
  let server: Server;

  const slugA = 'scim-mapping-org-a';
  const slugB = 'scim-mapping-org-b';
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    stack = await startStack();
    app = stack.app;
    server = app.getHttpServer();

    tokenA = await onboardUser(app, 'scim-mapping-a@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'SCIM Mapping Org A', slug: slugA })
      .expect(201);
    tokenB = await onboardUser(app, 'scim-mapping-b@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ name: 'SCIM Mapping Org B', slug: slugB })
      .expect(201);

    const prisma = app.get(PrismaService);
    await setPlan(prisma, slugA, 'team');
    await setPlan(prisma, slugB, 'team');
  }, 240_000);

  afterAll(async () => {
    // `stack.app` is kept pointed at the current app after every rebuild, so
    // `stack.stop()` closes the CURRENT app and then stops every container.
    await stack?.stop();
  }, 60_000);

  it(
    'AC1/AC3: a mapping configured through one app context is visible, unchanged, through a SECOND, independent one (a real "second replica")',
    async () => {
      await request(server)
        .put(`/o/${slugA}/scim/groups`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ groupName: 'Platform-Admins', roleKey: 'admin' })
        .expect(200);

      // A genuinely SEPARATE Nest DI container (and therefore a genuinely
      // separate ScimService instance) against the SAME database, reading the
      // mapping the FIRST container wrote — through the SERVICE directly (see
      // file header for why not through its own guarded HTTP route). Before
      // this feature, the mapping lived only in the writing instance's own
      // process-local Map and this assertion would have failed (an empty
      // list) against any other instance — including a real second
      // `core-api` replica.
      const second = await buildSecondAppContext();
      try {
        const secondScim = second.get(ScimService);
        const mappings = await secondScim.listGroupRoleMappings(slugA);
        expect(mappings).toEqual([
          expect.objectContaining({ groupName: 'platform-admins', roleKey: 'admin' }),
        ]);
      } finally {
        // Best-effort: closing a second Nest context here can hit the same
        // pre-existing NatsEventBus drain flake noted in the file header.
        // That is teardown noise, not part of what this test asserts.
        await second.close().catch(() => undefined);
      }
    },
    120_000,
  );

  it("AC2: never returns org A's mapping to org B — enforced at the RLS policy, not only by the application query", async () => {
    // Give org B a mapping of its own, so the probe below has something it
    // SHOULD see — otherwise "A is invisible" could pass simply because the
    // probe saw nothing at all.
    await request(server)
      .put(`/o/${slugB}/scim/groups`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ groupName: 'sre', roleKey: 'responder' })
      .expect(200);

    // The application-level query also never leaks — org B's own listing
    // shows only its own mapping.
    const listingB = await request(server)
      .get(`/o/${slugB}/scim/groups`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(listingB.body).toEqual([
      expect.objectContaining({ groupName: 'sre', roleKey: 'responder' }),
    ]);

    const prisma = app.get(PrismaService);
    const tenantA = await resolveTenantId(prisma, slugA);
    const tenantB = await resolveTenantId(prisma, slugB);

    // Sanity: org A really does have a row, so "A is invisible" is a real result.
    const rowsOfA = await withTenant(prisma, tenantA, (tx) =>
      tx.scimGroupRoleMapping.findMany({ where: { tenantId: tenantA } }),
    );
    expect(rowsOfA.length).toBeGreaterThan(0);

    // Under org B's tenant GUC, a scan with NO application-side tenant
    // filter, as a role that cannot bypass RLS, must still yield only org
    // B's own rows — the boundary is the DB policy, not the app's WHERE
    // clause.
    const visibleUnderB = await readAsUnprivilegedTenant(prisma, tenantB);
    expect(visibleUnderB.length).toBeGreaterThan(0); // the probe can read SOMETHING
    expect(visibleUnderB.every((r) => r.tenant_id === tenantB)).toBe(true);
    expect(visibleUnderB.some((r) => r.tenant_id === tenantA)).toBe(false);
  }, 60_000);
});
