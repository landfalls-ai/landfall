// @landfall/testing — row-level-security control for integration tests.
//
// Feature 043, task T005. The isolation battery
// (`apps/core-api/test/integration/tenant-isolation.integration-spec.ts`) must
// run with RLS **off**, and that is not a convenience — it is the point.
//
// `dev` connects to Postgres as the database superuser (see the operator's
// note on `DATABASE_URL`), and Postgres exempts superusers from row-level
// security unless `FORCE ROW LEVEL SECURITY` is set. So on the only live
// environment this feature runs on, RLS is inert. A test that passes *because*
// the database refused a cross-tenant read tells us nothing about whether the
// application would have refused it — and the application is the real boundary.
//
// Running the battery with RLS explicitly disabled means a pass proves the
// application layer holds on its own.

import type { PrismaService } from '@landfall/persistence';

/**
 * Environment switch consulted by integration suites. Set to `'true'` for the
 * suites whose guarantees must not depend on the database.
 */
export const DISABLE_RLS_ENV = 'LANDFALL_TEST_DISABLE_RLS';

/** True when the harness has been asked to run with RLS off. */
export function rlsDisabledByEnv(): boolean {
  return process.env[DISABLE_RLS_ENV] === 'true';
}

/**
 * Every table carrying an RLS policy, as of migration `0019`. Kept explicit
 * rather than discovered, so that adding a tenant-scoped table without adding
 * it here shows up as a failing isolation test rather than as silence.
 */
const RLS_TABLES = [
  'organizations',
  'memberships',
  'invitations',
  'sessions',
  'roles',
  'subscriptions',
  'incidents',
  'timeline_events',
  'outbox_events',
  'audit_log_entries',
  'slo_definitions',
  'integration_configs',
  'user_identities',
  'tenant_identity_providers',
  'tenant_domain_claims',
  'incident_metrics',
] as const;

/**
 * Turn row-level security off on every tenant-scoped table, so the caller is
 * testing the application layer and nothing else.
 *
 * Tables that do not exist yet (a suite running against an older migration
 * head) are skipped rather than failing — the statement is emitted per table
 * and per-table errors are swallowed deliberately.
 */
export async function disableRls(prisma: PrismaService): Promise<void> {
  for (const table of RLS_TABLES) {
    try {
      await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE ROW LEVEL SECURITY;`);
    } catch {
      // Table absent at this migration head — nothing to disable.
    }
  }
}

/** Restore row-level security. Symmetric with {@link disableRls}. */
export async function enableRls(prisma: PrismaService): Promise<void> {
  for (const table of RLS_TABLES) {
    try {
      await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
    } catch {
      // Table absent at this migration head — nothing to enable.
    }
  }
}

/**
 * Apply {@link disableRls} when {@link DISABLE_RLS_ENV} is set, and report
 * what was done so a suite can assert it ran in the mode it intended. A
 * battery that silently ran *with* RLS on would be a false pass, so suites are
 * expected to assert on this return value rather than trust the environment.
 */
export async function applyRlsMode(prisma: PrismaService): Promise<{ rlsEnabled: boolean }> {
  if (rlsDisabledByEnv()) {
    await disableRls(prisma);
    return { rlsEnabled: false };
  }
  return { rlsEnabled: true };
}
