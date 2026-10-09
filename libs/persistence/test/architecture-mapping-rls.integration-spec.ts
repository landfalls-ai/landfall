// architecture-mapping-rls.integration-spec.ts — 20260825-architecture-auto-mapping (T017).
//
// The RLS-enforcement proof for this feature's two owned tables (`MappingPass`, `Observation`)
// and its two SECURITY DEFINER tenant-discovery functions (`landfall_list_mappable_tenant_ids`,
// `landfall_list_tenants_with_expired_observations`), mirroring `rls.integration-spec.ts`'s own
// pattern exactly: replay the RAW migration SQL (including migration 0058's RLS policies and
// functions) against a fresh Postgres container, connect as the least-privilege `landfall_app`
// role (NOSUPERUSER/NOBYPASSRLS), and prove a bare cross-tenant read returns zero rows while
// `withTenant` isolates correctly and the SECURITY DEFINER functions return only tenant ids,
// never row data (senior design review M3, research R14).
//
// Run with: `pnpm nx run persistence:test:integration`.

import { PrismaClient } from '@prisma/client';
import { startPostgres, type StartedPostgres } from '@landfall/testing';
import { withTenant } from '@landfall/persistence';
import { applyAllMigrations } from './apply-migrations';

function appRoleUrl(superuserUrl: string): string {
  const u = new URL(superuserUrl);
  u.username = 'landfall_app';
  u.password = 'landfall_app';
  return u.toString();
}

describe('MappingPass/Observation RLS enforcement under landfall_app (senior design review M3)', () => {
  let pg: StartedPostgres;
  let superuser: PrismaClient;
  let appClient: PrismaClient;
  let appClientBare: PrismaClient;

  let orgAId: string;
  let orgBId: string;
  let passAId: string;
  let passBId: string;

  beforeAll(async () => {
    pg = await startPostgres({ dedicated: true });
    superuser = new PrismaClient({ datasources: { db: { url: pg.databaseUrl } } });
    await superuser.$connect();
    await superuser.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS "citext";');
    await applyAllMigrations(superuser);

    const a = await superuser.organization.create({ data: { slug: 'org-mapping-alpha', name: 'Org Mapping Alpha' } });
    const b = await superuser.organization.create({ data: { slug: 'org-mapping-beta', name: 'Org Mapping Beta' } });
    orgAId = a.id;
    orgBId = b.id;

    // Org A: a configured 'aws' integration (so it appears in landfall_list_mappable_tenant_ids)
    // and one completed MappingPass with one expired Observation.
    await superuser.integrationConfig.create({
      data: {
        tenantId: orgAId,
        integrationId: 'aws',
        connectionId: 'default',
        configured: true,
        nonSecrets: {},
        secretKeys: [],
        configuredAt: new Date().toISOString(),
      },
    });
    const passA = await superuser.mappingPass.create({
      data: { tenantId: orgAId, trigger: 'scheduled', status: 'completed', providerBudgets: {}, skipped: [], finishedAt: new Date() },
    });
    passAId = passA.id;
    await superuser.observation.create({
      data: {
        tenantId: orgAId,
        mappingPassId: passAId,
        source: 'cloudwatch',
        operation: 'listEcsServices',
        params: {},
        observedSummary: {},
        matchScore: 1,
        mapSubjectRef: 'service:aws:default:default:ecs:prod/checkout',
        expiresAt: new Date('2020-01-01T00:00:00Z'), // already expired
      },
    });

    // Org B: no integration configured (must NOT appear in landfall_list_mappable_tenant_ids),
    // but does have its own MappingPass/Observation (must never be visible to org A's reads).
    const passB = await superuser.mappingPass.create({
      data: { tenantId: orgBId, trigger: 'on-demand', status: 'completed', providerBudgets: {}, skipped: [], finishedAt: new Date() },
    });
    passBId = passB.id;
    await superuser.observation.create({
      data: {
        tenantId: orgBId,
        mappingPassId: passBId,
        source: 'github',
        operation: 'searchCode',
        params: {},
        observedSummary: {},
        matchScore: 1,
        mapSubjectRef: 'service:github:default:repo:org-b/thing',
        expiresAt: new Date('2099-01-01T00:00:00Z'), // not expired
      },
    });

    const appUrl = appRoleUrl(pg.databaseUrl);
    appClient = new PrismaClient({ datasources: { db: { url: appUrl } } });
    appClientBare = new PrismaClient({ datasources: { db: { url: appUrl } } });
    await appClient.$connect();
    await appClientBare.$connect();
  }, 180_000);

  afterAll(async () => {
    await appClientBare?.$disconnect();
    await appClient?.$disconnect();
    await superuser?.$disconnect();
    await pg?.stop();
  }, 60_000);

  it('denies a bare cross-tenant read of MappingPass/Observation with no tenant GUC set (default-deny)', async () => {
    expect(await appClientBare.mappingPass.findMany()).toHaveLength(0);
    expect(await appClientBare.observation.findMany()).toHaveLength(0);
  });

  it('isolates a withTenant-scoped read to only the active tenant', async () => {
    const passes = await withTenant(appClient, orgAId, (tx) => tx.mappingPass.findMany());
    expect(passes).toHaveLength(1);
    expect(passes[0].id).toBe(passAId);
    expect(passes.some((p) => p.id === passBId)).toBe(false);

    const observations = await withTenant(appClient, orgAId, (tx) => tx.observation.findMany());
    expect(observations).toHaveLength(1);
    expect(observations[0].mapSubjectRef).toBe('service:aws:default:default:ecs:prod/checkout');
  });

  it('landfall_list_mappable_tenant_ids() (M3) returns only orgs with a configured aws/github integration, exposing tenant_id only', async () => {
    const rows = await appClientBare.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT * FROM landfall_list_mappable_tenant_ids()
    `;
    const ids = rows.map((r) => r.tenant_id);
    expect(ids).toContain(orgAId);
    expect(ids).not.toContain(orgBId); // org B has no configured integration
    // Exactly one column (tenant_id) is exposed — never row data (M3's own requirement).
    expect(rows.length ? Object.keys(rows[0]) : []).toEqual(['tenant_id']);
  });

  it('landfall_list_tenants_with_expired_observations(cutoff) (S6) returns only orgs with an actually-expired Observation', async () => {
    const cutoff = new Date();
    const rows = await appClientBare.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT * FROM landfall_list_tenants_with_expired_observations(${cutoff})
    `;
    const ids = rows.map((r) => r.tenant_id);
    expect(ids).toContain(orgAId); // org A's Observation is expired
    expect(ids).not.toContain(orgBId); // org B's Observation is not yet expired
  });

  it('a mapping pass running for one org never blocks or corrupts a read of another org\'s rows (concurrency Independent Test, mapping-pass-lifecycle.md)', async () => {
    // Simulates two independent, concurrently-committing writers (the shape MappingPassService
    // itself uses — many short withTenant calls, never one long-lived transaction spanning the
    // whole pass) racing against each other; both must complete and each org's data must remain
    // exactly its own.
    await Promise.all([
      withTenant(appClient, orgAId, (tx) =>
        tx.observation.create({
          data: {
            tenantId: orgAId,
            mappingPassId: passAId,
            source: 'cloudwatch',
            operation: 'listEcsClusters',
            params: {},
            observedSummary: {},
            matchScore: 1,
            mapSubjectRef: 'service:aws:default:default:ecs:prod/orders',
            expiresAt: new Date('2099-01-01T00:00:00Z'),
          },
        }),
      ),
      withTenant(appClient, orgBId, (tx) => tx.mappingPass.findMany()),
    ]);

    const orgARows = await withTenant(appClient, orgAId, (tx) => tx.observation.findMany());
    const orgBRows = await withTenant(appClient, orgBId, (tx) => tx.observation.findMany());
    expect(orgARows).toHaveLength(2);
    expect(orgBRows).toHaveLength(1);
    expect(orgARows.every((r) => r.tenantId === orgAId)).toBe(true);
    expect(orgBRows.every((r) => r.tenantId === orgBId)).toBe(true);
  });
});
