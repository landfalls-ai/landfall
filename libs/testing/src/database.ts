// @landfall/testing — integration-test database helpers.

import type { PrismaService } from '@landfall/persistence';

/**
 * App tables to truncate between integration tests, child-first so the single
 * `TRUNCATE ... CASCADE` is well defined even if FK order changes. Keep this in
 * sync with `libs/persistence/prisma/schema.prisma`.
 */
const APP_TABLES = [
  // feature 043 — child-first, before `users` and `organizations`.
  'user_identities',
  'tenant_domain_claims',
  'tenant_identity_providers',
  'timeline_events',
  'incidents',
  'outbox_events',
  'audit_log_entries',
  'invitations',
  'sessions',
  'memberships',
  'roles',
  'subscriptions',
  'organizations',
  'users',
  'plans',
] as const;

/**
 * Truncate all application tables, resetting identity sequences and cascading
 * to dependents. Intended for `afterEach` / `beforeEach` in integration tests
 * against an ephemeral Postgres (see {@link startPostgres}).
 *
 * TODO: once RLS is enabled on these tables, run this as a superuser / with
 * `session_replication_role = replica` (or a BYPASSRLS role) so the truncate
 * is not blocked by row-level security policies.
 */
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  const list = APP_TABLES.map((t) => `"${t}"`).join(', ');
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE;`,
  );
}
