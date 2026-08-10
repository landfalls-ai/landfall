// RLS-enforcement proof (US10 follow-up, SC-005).
//
// The RLS policies in migration 0001 only *deny* rows when the connecting role
// is NOT a superuser and does NOT have BYPASSRLS. The default `landfall` role is a
// superuser, so it bypasses RLS — the policies are inert under it. Migration
// 0006 provisions `landfall_app` (NOSUPERUSER / NOBYPASSRLS) with least-privilege
// grants and a SECURITY DEFINER slug resolver. This spec PROVES enforcement by
// connecting as `landfall_app` against a database built from the RAW migration SQL
// (0001..0006), not `prisma db push` (which skips RLS/role SQL entirely).
//
// Run with: `pnpm nx run persistence:test:integration`.

import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { startPostgres, type StartedPostgres } from '@landfall/testing';
import { resolveInvitationByTokenHash, withTenant } from '@landfall/persistence';
import { applyAllMigrations } from './apply-migrations';

/** Derive the `landfall_app` connection URL from the superuser URL. */
function appRoleUrl(superuserUrl: string): string {
  const u = new URL(superuserUrl);
  u.username = 'landfall_app';
  u.password = 'landfall_app';
  return u.toString();
}

describe('RLS enforcement under the least-privilege landfall_app role (SC-005)', () => {
  let pg: StartedPostgres;
  let superuser: PrismaClient;
  // The tenant-scoped client runs `withTenant` (SET LOCAL app.tenant_id) inside
  // transactions.
  let appClient: PrismaClient;
  // A separate app-role client used ONLY for no-GUC assertions. Kept distinct
  // because once a pooled connection has run `SET LOCAL app.tenant_id`, Postgres
  // reports `current_setting('app.tenant_id', true)` as '' (empty string) rather
  // than NULL on that connection afterwards — which would make the RLS predicate
  // ''::uuid raise 22P02 instead of cleanly denying. This client never opens a
  // transaction, so its connections keep the GUC truly unset (NULL) → clean
  // default-deny, exactly as a fresh production connection behaves.
  let appClientBare: PrismaClient;

  const slugA = 'org-alpha';
  const slugB = 'org-beta';
  let orgAId: string;
  let orgBId: string;

  beforeAll(async () => {
    pg = await startPostgres();

    superuser = new PrismaClient({ datasources: { db: { url: pg.databaseUrl } } });
    await superuser.$connect();

    // citext must exist before the schema tables that use it (0001 also creates
    // it IF NOT EXISTS, but assert it up front regardless of base image).
    await superuser.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS "citext";');

    // Apply ALL committed migrations, in order, as the superuser/owner — this
    // creates the RLS policies, append-only triggers, and the landfall_app role.
    await applyAllMigrations(superuser);

    // Seed two independent orgs as the superuser (bypasses RLS).
    const a = await superuser.organization.create({
      data: { slug: slugA, name: 'Org Alpha' },
    });
    const b = await superuser.organization.create({
      data: { slug: slugB, name: 'Org Beta' },
    });
    orgAId = a.id;
    orgBId = b.id;

    // Connect as the least-privilege application role (two independent clients).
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

  it('denies a bare read with no tenant GUC (default-deny)', async () => {
    // No app.tenant_id set → current_setting(...) is NULL → policy yields NULL
    // → zero rows visible, even though two orgs exist.
    const rows = await appClientBare.organization.findMany();
    expect(rows).toHaveLength(0);
  });

  it('isolates a tenant-scoped read to only the active tenant', async () => {
    const rows = await withTenant(appClient, orgAId, (tx) =>
      tx.organization.findMany(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(orgAId);
    expect(rows.some((r) => r.id === orgBId)).toBe(false);
  });

  it('resolves slug→tenant_id via the SECURITY DEFINER function as landfall_app', async () => {
    // The app role cannot SELECT organizations by slug directly (RLS denies),
    // but the SECURITY DEFINER resolver runs as the owner and returns the id.
    const result = await appClientBare.$queryRaw<Array<{ id: string | null }>>`
      SELECT landfall_resolve_tenant_by_slug(${slugA}::citext) AS id
    `;
    expect(result[0]?.id).toBe(orgAId);

    // And it is scoped to id-only resolution (no data leak): a bare slug SELECT
    // by the app role still returns nothing (RLS default-deny, no GUC).
    const direct = await appClientBare.$queryRaw<Array<unknown>>`
      SELECT id FROM organizations WHERE slug = ${slugA}::citext
    `;
    expect(direct).toHaveLength(0);
  });

  it('forbids UPDATE on the append-only timeline_events for landfall_app', async () => {
    await expect(
      appClientBare.$executeRawUnsafe(
        `UPDATE timeline_events SET type = 'tampered'`,
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  describe('SLO tenant discovery for the evaluator background job (feature 032 follow-up fix)', () => {
    // Regression coverage for the bug PR #114's review flagged: the
    // evaluator's original SloDefinitionsService.listAll() called a bare
    // cross-tenant sloDefinition.findMany() with no withTenant(...) wrapper.
    // Since slo_definitions is FORCE ROW LEVEL SECURITY, that silently
    // returned zero rows under the least-privilege landfall_app role
    // (production's DATABASE_URL role) -- the evaluator never ran for any
    // tenant. The fix (migration 0012 + a rewritten listAll()) is already
    // shipped on main; this proves both the original failure mode AND the
    // fix end-to-end, against the real restricted role.
    let sloId: string;

    beforeAll(async () => {
      const row = await superuser.sloDefinition.create({
        data: {
          tenantId: orgAId,
          name: 'checkout-availability',
          source: 'cloudwatch',
          operation: 'getMetricStatistics',
          params: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' },
          totalCountPath: 'Datapoints[].SampleCount',
          badCountPath: 'Datapoints[].Errors',
          objectiveBps: 9990,
          windowDays: 30,
        },
      });
      sloId = row.id;
    });

    it('reproduces the original bug: a bare cross-tenant findMany() returns zero rows', async () => {
      const rows = await appClientBare.sloDefinition.findMany();
      expect(rows).toHaveLength(0);
    });

    it('landfall_list_slo_tenant_ids() returns the tenant id without exposing row data', async () => {
      const result = await appClientBare.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_slo_tenant_ids()
      `;
      expect(result.some((r) => r.tenant_id === orgAId)).toBe(true);
      expect(result.some((r) => r.tenant_id === orgBId)).toBe(false);

      // Confirms it is scoped to id-only resolution, like landfall_resolve_tenant_by_slug:
      // a bare cross-tenant SELECT of the actual row is still denied.
      const direct = await appClientBare.$queryRaw<Array<unknown>>`
        SELECT id FROM slo_definitions WHERE tenant_id = ${orgAId}::uuid
      `;
      expect(direct).toHaveLength(0);
    });

    it('re-entering RLS via withTenant for the discovered id returns the actual row (the fix, end to end)', async () => {
      const discovered = await appClientBare.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_slo_tenant_ids()
      `;
      const [{ tenant_id: tenantId }] = discovered;

      const rows = await withTenant(appClient, tenantId, (tx) =>
        tx.sloDefinition.findMany({ where: { tenantId } }),
      );
      expect(rows.some((r) => r.id === sloId)).toBe(true);
    });
  });

  describe('invitation-accept token resolution (migration 0031 fix)', () => {
    // Regression coverage for the dev-verified defect where EVERY public
    // `POST /invitations/accept` answered 410: the accept path's pre-tenant
    // `invitation.findFirst({ where: { tokenHash } })` ran on the root client,
    // and under `landfall_app` (`invitations` is FORCE RLS, no tenant GUC yet)
    // it matched zero rows for every token — a freshly minted pending invite
    // was indistinguishable from a used one. The fix is the SECURITY DEFINER
    // resolver `landfall_resolve_invitation_by_token` + a tenant-scoped
    // re-read; this proves the original failure mode AND the fix against the
    // real restricted role.
    const rawToken = 'rls-spec-invite-token';
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    let invitationId: string;

    beforeAll(async () => {
      const inviter = await superuser.user.create({
        data: { email: 'inviter@org-alpha.test', keycloakSub: 'native:rls-spec-inviter' },
      });
      const role = await superuser.role.create({
        data: { tenantId: orgAId, key: 'responder', isSystem: true },
      });
      const invitation = await superuser.invitation.create({
        data: {
          tenantId: orgAId,
          email: 'invitee@org-alpha.test',
          roleId: role.id,
          tokenHash,
          status: 'pending',
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          invitedBy: inviter.id,
        },
      });
      invitationId = invitation.id;
    });

    it('reproduces the original bug: a bare pre-tenant findFirst by token hash returns nothing', async () => {
      const row = await appClientBare.invitation.findFirst({ where: { tokenHash } });
      expect(row).toBeNull();
    });

    it('landfall_resolve_invitation_by_token() returns identifiers only, as landfall_app', async () => {
      const ref = await resolveInvitationByTokenHash(appClientBare, tokenHash);
      expect(ref).toEqual({ id: invitationId, tenantId: orgAId });

      // Unknown token → undefined, so the endpoint keeps its uniform 410.
      const miss = await resolveInvitationByTokenHash(
        appClientBare,
        createHash('sha256').update('no-such-token').digest('hex'),
      );
      expect(miss).toBeUndefined();

      // Scoped to identifier resolution only: the row itself stays RLS-denied.
      const direct = await appClientBare.$queryRaw<Array<unknown>>`
        SELECT id FROM invitations WHERE token_hash = ${tokenHash}
      `;
      expect(direct).toHaveLength(0);
    });

    it('re-reading tenant-scoped for the resolved org returns the row; the other tenant sees nothing', async () => {
      const ref = await resolveInvitationByTokenHash(appClientBare, tokenHash);
      expect(ref).toBeDefined();

      // The accept path's re-read, pinned to the inviting organization.
      const row = await withTenant(appClient, ref!.tenantId, (tx) =>
        tx.invitation.findFirst({ where: { id: ref!.id, tokenHash } }),
      );
      expect(row?.id).toBe(invitationId);
      expect(row?.status).toBe('pending');

      // And the resolver hands out no cross-tenant reach: scoped to org B,
      // the same read yields nothing.
      const crossTenant = await withTenant(appClient, orgBId, (tx) =>
        tx.invitation.findFirst({ where: { id: ref!.id, tokenHash } }),
      );
      expect(crossTenant).toBeNull();
    });
  });
});
