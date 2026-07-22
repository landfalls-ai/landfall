-- ===========================================================================
-- Migration 0006: least-privilege application role `landfall_app` (US10, SC-005)
-- ---------------------------------------------------------------------------
-- The RLS policies defined in 0001 (ENABLE + FORCE ROW LEVEL SECURITY +
-- `tenant_isolation`) are only ENFORCED when the application connects as a
-- role that is NOT a superuser and does NOT have BYPASSRLS. The bootstrap
-- superuser `landfall` bypasses RLS entirely, so today the policies are inert and
-- isolation rests on app-layer checks alone.
--
-- This migration provisions `landfall_app`: a NOSUPERUSER / NOBYPASSRLS login role
-- with exactly the table DML it needs. In production, DATABASE_URL points at
-- this role (see the README note) so RLS becomes the authoritative isolation
-- boundary at the database. Migrations are still applied by the owner/superuser.
--
-- Every statement is guarded / idempotent so the migration re-applies cleanly.
-- ===========================================================================

-- 1. The role. NOSUPERUSER + NOBYPASSRLS are the load-bearing attributes:
--    they are what make FORCE ROW LEVEL SECURITY actually deny rows.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'landfall_app') THEN
    CREATE ROLE "landfall_app" LOGIN PASSWORD 'landfall_app'
      NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END;
$$;

-- 2. Schema + table privileges. USAGE on the schema, full DML on every table.
GRANT USAGE ON SCHEMA public TO "landfall_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "landfall_app";

-- Grant on any sequences (BIGINT seq columns etc. may use them). Harmless if
-- none exist.
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "landfall_app";

-- Default privileges: tables/sequences created LATER by this owner are granted
-- to landfall_app automatically, so future migrations don't silently drop access.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "landfall_app";
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO "landfall_app";

-- 3. Append-only hardening: `timeline_events` (event store) and
--    `audit_log_entries` (hash-chained audit) are immutable. Keep SELECT +
--    INSERT, revoke UPDATE + DELETE. This is the privilege half of the
--    defense-in-depth pair (the BEFORE UPDATE/DELETE trigger from 0001 is the
--    other half). The REVOKE block in 0001 no-op'd because the role did not
--    exist yet; now that landfall_app exists, enforce it here.
REVOKE UPDATE, DELETE ON "timeline_events"   FROM "landfall_app";
REVOKE UPDATE, DELETE ON "audit_log_entries" FROM "landfall_app";

-- 4. SECURITY DEFINER tenant resolver — solves the pre-tenant chicken-and-egg.
--    The app must translate an org slug (from the URL `/o/:slug`) into a
--    tenant UUID BEFORE it can `SET app.tenant_id` and open a tenant-scoped
--    transaction. But `organizations` is RLS-FORCEd: with no GUC set, a plain
--    SELECT by slug as landfall_app returns 0 rows (default-deny) — a deadlock.
--
--    This function runs with the privileges of its OWNER (the migrating
--    superuser/owner), which is NOT subject to FORCE RLS, so it can resolve the
--    slug. It exposes ONLY id-by-slug (no row data), so it cannot be used to
--    exfiltrate tenant rows. `search_path` is pinned to defeat hijacking.
CREATE OR REPLACE FUNCTION "landfall_resolve_tenant_by_slug"(p_slug citext)
  RETURNS uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT id FROM organizations WHERE slug = p_slug;
$$;

COMMENT ON FUNCTION "landfall_resolve_tenant_by_slug"(citext) IS
  'SECURITY DEFINER slug->tenant_id resolver. Runs as owner (bypasses FORCE RLS) so the app role can map an org slug to its tenant UUID before setting app.tenant_id. Exposes only id-by-slug, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_tenant_by_slug"(citext) TO "landfall_app";

-- 5. Confirm FORCE ROW LEVEL SECURITY on every tenant-scoped table. 0001 set
--    both ENABLE and FORCE, but re-assert idempotently here so a table that
--    was only ENABLEd (e.g. added by a later hand-edited migration) is caught.
ALTER TABLE "organizations"     FORCE ROW LEVEL SECURITY;
ALTER TABLE "memberships"       FORCE ROW LEVEL SECURITY;
ALTER TABLE "invitations"       FORCE ROW LEVEL SECURITY;
ALTER TABLE "sessions"          FORCE ROW LEVEL SECURITY;
ALTER TABLE "roles"             FORCE ROW LEVEL SECURITY;
ALTER TABLE "subscriptions"     FORCE ROW LEVEL SECURITY;
ALTER TABLE "incidents"         FORCE ROW LEVEL SECURITY;
ALTER TABLE "timeline_events"   FORCE ROW LEVEL SECURITY;
ALTER TABLE "outbox_events"     FORCE ROW LEVEL SECURITY;
ALTER TABLE "audit_log_entries" FORCE ROW LEVEL SECURITY;
