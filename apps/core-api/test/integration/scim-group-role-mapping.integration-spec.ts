// scim-group-role-mapping.integration-spec.ts — 594-scim-onboarding (#597),
// research.md R8: proves the two properties that matter about the durable
// group→role mapping table, against a REAL Postgres, not a mock.
//
//   AC1/AC3 (durability across a restart / "a second replica")  a mapping
//     configured through one Nest application context is visible, unchanged,
//     through a FRESH one built against the SAME database — mirrors
//     `integration-config-durability.integration-spec.ts`'s `rebuildAppContext`
//     "restart the platform" pattern, which is the only way to prove "not held
//     in process memory" against a real second DI container rather than the
//     same one that wrote it.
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

/** "Restart the platform": mirrors `integration-config-durability`'s helper —
 * close the current app, then compile + boot a FRESH Nest DI container from
 * the (already env-configured) AppModule against the SAME Postgres. */
async function rebuildAppContext(app: INestApplication): Promise<INestApplication> {
  await app.close();
  const { AppModule } = require('../../src/app.module') as typeof import('../../src/app.module');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const fresh = moduleRef.createNestApplication();
  await fresh.init();
  return fresh;
}

/**
 * Materialise this feature's `tenant_isolation` policy (migration
 * `0062_scim_group_role_mappings`'s text, verbatim) and probe it as a role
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
    'AC1/AC3: a mapping configured through one app context is visible, unchanged, through a FRESH one (a real "second replica")',
    async () => {
      await request(server)
        .put(`/o/${slugA}/scim/groups`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ groupName: 'Platform-Admins', roleKey: 'admin' })
        .expect(200);

      // "Restart the platform" — a genuinely fresh Nest DI container (and
      // therefore a genuinely fresh ScimService instance) against the SAME
      // database. Before this feature, the mapping lived in that instance's
      // own process-local Map and this assertion would have failed.
      app = await rebuildAppContext(app);
      stack.app = app;
      server = app.getHttpServer();

      const res = await request(server)
        .get(`/o/${slugA}/scim/groups`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(res.body).toEqual([
        expect.objectContaining({ groupName: 'platform-admins', roleKey: 'admin' }),
      ]);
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
