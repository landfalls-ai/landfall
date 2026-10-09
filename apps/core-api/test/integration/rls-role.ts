// rls-role.ts — a REAL, RLS-ENFORCING database connection for a core-api
// integration spec (Landfall Edge T081; `specs/OPEN-WORK.md` recorded gap #6).
//
// ⚠️ WHY THIS EXISTS: THE DEFAULT HARNESS CANNOT FAIL A TENANT-ISOLATION
// ASSERTION, SO IT CANNOT PASS ONE EITHER.
//
// `bootstrap.ts` materialises its schema with `prisma db push` and hands every
// spec a `PrismaService` on the Testcontainers SUPERUSER connection. Two
// separate things follow, and each on its own is enough to make a
// database-level isolation assertion meaningless there:
//
//   1. `db push` applies the Prisma schema and NOTHING ELSE — no raw SQL, so
//      none of the `ENABLE`/`FORCE ROW LEVEL SECURITY` statements, none of the
//      `tenant_isolation` policies, and no `landfall_app` role exist in that
//      database at all. `libs/persistence/src/tenant/resolve-tenant.ts:27-34`
//      says exactly this, in its own words, and is why its SECURITY DEFINER
//      resolver carries a fallback;
//   2. even with the policies present, PostgreSQL exempts a SUPERUSER from row
//      level security by design — `FORCE` binds the table OWNER, never a
//      superuser — which `libs/persistence/test/rls.integration-spec.ts:3-9`
//      states as the reason it derives its own `landfall_app` connection.
//
// So `withTenant(<superuser client>, tenantA, …)` sets the `app.tenant_id` GUC
// and then reads every tenant's rows regardless, and an assertion written
// against it fails BY CONSTRUCTION rather than by finding a leak. Weakening
// that assertion to match the harness would have deleted the only check on the
// second half of the isolation property this feature widens.
//
// ── WHAT THIS DOES INSTEAD ─────────────────────────────────────────────────
//
// The SAME mechanism `libs/persistence/test/rls.integration-spec.ts` already
// uses to get an enforcing connection — the COMMITTED migration SQL, and a
// `landfall_app` URL derived from the superuser one — narrowed to the
// statements `db push` skipped:
//
//   • the statements are read through `migrationStatements()`, the persistence
//     suite's own reader and splitter. NOT a hand-written policy: a policy
//     written here would keep passing after the shipped one changed, which is
//     the failure mode a test like this exists to catch;
//   • only RLS/role-shaped statements are replayed (`ROW LEVEL SECURITY`,
//     `POLICY`, `SECURITY DEFINER`, anything naming `landfall_app`), because
//     the tables themselves are already there from `db push` — replaying the
//     `CREATE TABLE`s on top of them is not a no-op, it is an error storm;
//   • it is applied to a database whose schema is at the CURRENT head, so a
//     statement naming an object that no longer exists (0002's
//     `magic_link_tokens`, dropped by 0014) is skipped, as is one whose object
//     is already there. Nothing else is tolerated.
//
// ⚠️ AND THE RESULT IS VERIFIED RATHER THAN ASSUMED. `provisionRlsAndAppRole`
// ends by checking `pg_class` for `relrowsecurity`/`relforcerowsecurity` and
// `pg_roles` for the role, and `assertDefaultDeny` proves the returned
// connection really is denied by RLS (a no-GUC read of a non-empty table sees
// zero rows). Without those, a tolerated error could quietly hand back a
// connection that bypasses RLS, and the isolation assertion would go back to
// passing for the wrong reason — vacuously, but green.
//
// The app under test is unaffected: it still connects as the superuser, which
// still bypasses every policy added here. This connection is for ASSERTIONS.
import { PrismaClient, withTenant } from '@landfall/persistence';

import { migrationStatements } from '../../../../libs/persistence/test/apply-migrations';

/** The least-privilege role migration 0006 provisions (`NOSUPERUSER`,
 * `NOBYPASSRLS`) — the role `dev`/production's `DATABASE_URL` points at. */
const APP_ROLE = 'landfall_app';

/**
 * Statements `prisma db push` cannot have produced and this harness needs.
 * Deliberately broad on purpose (`landfall_app` catches the role, its grants,
 * its revokes and the resolver's `GRANT EXECUTE`) and deliberately not broader:
 * a DDL/DML statement that is not about RLS or the role has already been
 * applied by `db push` in its Prisma form.
 */
const RLS_SHAPED = /\b(ROW LEVEL SECURITY|POLICY|SECURITY DEFINER)\b|landfall_app/i;

/**
 * The only two error classes a replay onto an already-current schema may
 * produce: an object the current schema no longer has, and one it already has.
 * Everything else is a real failure and is rethrown, because a silently
 * swallowed policy error is exactly how this harness would go back to proving
 * nothing.
 */
const TOLERATED = /(does not exist|already exists)/i;

/** The `landfall_app` connection URL, derived from the superuser one — the
 * same derivation `rls.integration-spec.ts:18-24` makes. */
export function appRoleUrl(superuserUrl: string): string {
  const url = new URL(superuserUrl);
  url.username = APP_ROLE;
  url.password = APP_ROLE;
  return url.toString();
}

/** Minimal shape of the superuser handle this module needs — satisfied by
 * `PrismaService`, without this file having to name it. */
interface SqlExecutor {
  $executeRawUnsafe(sql: string): Promise<number>;
  $queryRawUnsafe<T>(sql: string): Promise<T>;
}

/**
 * Replay the committed RLS + `landfall_app` SQL onto a `db push`-built database,
 * then VERIFY it took. Idempotent, and safe to call after the app has booted:
 * the app's own connection is the superuser, which bypasses RLS either way.
 *
 * @param prisma a SUPERUSER/owner handle (the stack's `PrismaService`).
 * @param requireRlsOn tables whose enforcement the caller is about to assert
 *   against. Checked explicitly rather than trusted, so a tolerated error on
 *   the statement that mattered surfaces here instead of as a vacuous pass.
 */
export async function provisionRlsAndAppRole(
  prisma: SqlExecutor,
  // 20260905-104436-buzz-acp-integration: `buzz_deliveries` is asserted by default so a
  // missing policy on the Buzz retry ledger fails loudly rather than passing vacuously.
  requireRlsOn: readonly string[] = ['incidents', 'buzz_deliveries'],
): Promise<void> {
  for (const { dir, statements } of migrationStatements()) {
    for (const statement of statements) {
      if (!RLS_SHAPED.test(statement)) continue;
      try {
        await prisma.$executeRawUnsafe(statement);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!TOLERATED.test(message)) {
          throw new Error(`${dir}: replaying RLS statement failed: ${message}\n${statement}`);
        }
      }
    }
  }

  const roles = await prisma.$queryRawUnsafe<Array<{ rolname: string }>>(
    `SELECT rolname FROM pg_roles WHERE rolname = '${APP_ROLE}'`,
  );
  if (roles.length !== 1) {
    throw new Error(`RLS harness: the ${APP_ROLE} role was not provisioned`);
  }

  for (const table of requireRlsOn) {
    const rows = await prisma.$queryRawUnsafe<
      Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = '${table}'`,
    );
    if (!rows[0]?.relrowsecurity || !rows[0]?.relforcerowsecurity) {
      throw new Error(
        `RLS harness: "${table}" is not ENABLE+FORCE ROW LEVEL SECURITY, so an isolation ` +
          'assertion against it would pass vacuously',
      );
    }
  }
}

/** A connected `landfall_app` client. The caller disconnects it. */
export function appRoleClient(superuserUrl: string): PrismaClient {
  return new PrismaClient({ datasources: { db: { url: appRoleUrl(superuserUrl) } } });
}

/**
 * Prove the given client is genuinely SUBJECT to RLS before anything is
 * asserted through it: with no `app.tenant_id` set, the policy predicate is
 * NULL and a read of a table known to hold rows must return none.
 * `rls.integration-spec.ts`'s own first test, borrowed for use as a precondition
 * — because "the read returned only tenant A's rows" and "the connection
 * bypasses RLS and tenant A happens to be all there is" are indistinguishable
 * without it.
 */
export async function assertDefaultDeny(client: PrismaClient): Promise<void> {
  const denied = await client.incident.findMany({ select: { id: true } });
  if (denied.length !== 0) {
    throw new Error(
      `RLS harness: a no-tenant read returned ${denied.length} incident(s); this connection ` +
        'is not subject to row-level security and cannot prove isolation',
    );
  }
}

/** The incident ids visible to ONE tenant, read the way production reads —
 * `withTenant` on an RLS-enforcing connection. */
export async function incidentIdsVisibleTo(
  client: PrismaClient,
  tenantId: string,
): Promise<string[]> {
  const rows = await withTenant(client, tenantId, (tx) =>
    tx.incident.findMany({ select: { id: true } }),
  );
  return rows.map((row) => row.id);
}
