-- 0061_vendor_status_watch — specs/20260825-vendor-status-watch (epic #2029).
-- Renumbered from 0060 during the 2026-09-10 rebase onto origin/dev: PR #2203
-- (epic #639, incident classification) landed 0060_incident_category first.
--
-- Four new, additive tables plus one SECURITY DEFINER tenant-discovery function:
--   * vendor_advisories, vendor_provider_health — GLOBAL, NOT tenant-scoped, no RLS. Every
--     column is a vendor's own public status-feed content, identical for every reader
--     regardless of tenant (data-model.md §1/§2). landfall_app gets a plain GRANT, no policy.
--   * vendor_watch_subscriptions, vendor_status_matches — tenant-scoped, RLS IDENTICAL in shape
--     to every other tenant table (ENABLE + FORCE ROW LEVEL SECURITY, a tenant_isolation policy,
--     GRANT ... TO landfall_app — copied from 0057_source_installs/0059_architecture_map's own
--     boilerplate, per that migration's own comment: no shared decorator in this codebase).
--   * landfall_list_vendor_status_watch_tenant_ids() — SECURITY DEFINER (senior design review
--     M1, feature-blocking): background-worker connects as landfall_app with RLS FORCED and no
--     app.tenant_id set, so a bare SELECT against vendor_watch_subscriptions returns zero rows
--     for every tenant, always. This is the IDENTICAL shape as
--     landfall_list_stalled_architecture_source_tenant_ids (0059_architecture_map, lines
--     237-251) — runs as owner (bypasses FORCE RLS) so VendorStatusPollJob can enumerate which
--     tenants have an enabled watch before re-entering RLS via withTenant per tenant for the
--     real read/match/ingest work. Exposes only tenant_id, never row data.
--
-- FK delete rules (senior design review S6): tenant_id -> organizations and
-- architecture_element_id -> architecture_elements both use ON DELETE CASCADE, matching
-- 0059_architecture_map's own convention for exactly these two relations (an org or
-- architecture-element deletion must not be blocked by this feature's tables). advisory_id ->
-- vendor_advisories stays ON DELETE RESTRICT — a global, never-tenant-deleted table with no
-- cascade convention to match.
--
-- No existing table is altered by this migration.

-- ===========================================================================
-- vendor_advisories (global, no RLS)
-- ===========================================================================

CREATE TABLE "vendor_advisories" (
  "id"                     UUID NOT NULL,
  "provider"               TEXT NOT NULL,
  "provider_advisory_id"   TEXT NOT NULL,
  "title"                  TEXT NOT NULL,
  "impact"                 TEXT NOT NULL,
  "provider_status"        TEXT NOT NULL,
  "affected_components"    JSONB NOT NULL DEFAULT '[]',
  "url"                    TEXT NOT NULL DEFAULT '',
  "published_at"           TIMESTAMPTZ(6) NOT NULL,
  "provider_updated_at"    TIMESTAMPTZ(6) NOT NULL,
  "resolved_at"            TIMESTAMPTZ(6),
  "raw_payload"            JSONB NOT NULL,
  "fetched_at"             TIMESTAMPTZ(6) NOT NULL,
  "created_at"             TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"             TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "vendor_advisories_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vendor_advisories_provider_provider_advisory_id_key"
  ON "vendor_advisories"("provider", "provider_advisory_id");
CREATE INDEX "vendor_advisories_provider_resolved_at_idx"
  ON "vendor_advisories"("provider", "resolved_at");
CREATE INDEX "vendor_advisories_provider_provider_updated_at_idx"
  ON "vendor_advisories"("provider", "provider_updated_at");

GRANT SELECT, INSERT, UPDATE ON "vendor_advisories" TO "landfall_app";

-- ===========================================================================
-- vendor_provider_health (global, no RLS)
-- ===========================================================================

CREATE TABLE "vendor_provider_health" (
  "provider"               TEXT NOT NULL,
  "last_success_at"        TIMESTAMPTZ(6),
  "last_attempt_at"        TIMESTAMPTZ(6) NOT NULL,
  "consecutive_failures"   INTEGER NOT NULL DEFAULT 0,
  "last_error"             TEXT,
  "blind_since"            TIMESTAMPTZ(6),
  "created_at"             TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"             TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "vendor_provider_health_pkey" PRIMARY KEY ("provider")
);

GRANT SELECT, INSERT, UPDATE ON "vendor_provider_health" TO "landfall_app";

-- ===========================================================================
-- vendor_watch_subscriptions (tenant-scoped, RLS)
-- ===========================================================================

CREATE TABLE "vendor_watch_subscriptions" (
  "id"                   UUID NOT NULL,
  "tenant_id"            UUID NOT NULL,
  "provider"             TEXT NOT NULL,
  "response_level"       TEXT NOT NULL,
  "severity_threshold"   TEXT,
  "enabled"              BOOLEAN NOT NULL DEFAULT true,
  "changed_by"           TEXT NOT NULL,
  "changed_at"           TIMESTAMPTZ(6) NOT NULL,
  "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"           TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "vendor_watch_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vendor_watch_subscriptions_tenant_id_provider_key"
  ON "vendor_watch_subscriptions"("tenant_id", "provider");
CREATE INDEX "vendor_watch_subscriptions_tenant_id_idx"
  ON "vendor_watch_subscriptions"("tenant_id");
-- The poller's own tenant-discovery scan (before the SECURITY DEFINER function existed, this
-- would have been the scan's own index; kept because the function's body still benefits from it).
CREATE INDEX "vendor_watch_subscriptions_enabled_idx"
  ON "vendor_watch_subscriptions"("enabled") WHERE "enabled" = true;

ALTER TABLE "vendor_watch_subscriptions" ADD CONSTRAINT "vendor_watch_subscriptions_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "vendor_watch_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vendor_watch_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "vendor_watch_subscriptions"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "vendor_watch_subscriptions" TO "landfall_app";

-- ===========================================================================
-- vendor_status_matches (tenant-scoped, RLS)
-- ===========================================================================

CREATE TABLE "vendor_status_matches" (
  "id"                            UUID NOT NULL,
  "tenant_id"                     UUID NOT NULL,
  "advisory_id"                   UUID NOT NULL,
  "architecture_element_id"       UUID NOT NULL,
  "element_confidence"            TEXT NOT NULL,
  "match_reasoning"                TEXT NOT NULL,
  "response_level"                TEXT NOT NULL,
  "outcome"                        TEXT NOT NULL,
  "incident_id"                    UUID,
  "notified_declared_by_user_id"   UUID,
  "created_at"                     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"                     TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "vendor_status_matches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vendor_status_matches_tenant_id_advisory_id_architecture_element_id_key"
  ON "vendor_status_matches"("tenant_id", "advisory_id", "architecture_element_id");
CREATE INDEX "vendor_status_matches_tenant_id_idx"
  ON "vendor_status_matches"("tenant_id");
CREATE INDEX "vendor_status_matches_tenant_id_outcome_idx"
  ON "vendor_status_matches"("tenant_id", "outcome");

ALTER TABLE "vendor_status_matches" ADD CONSTRAINT "vendor_status_matches_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vendor_status_matches" ADD CONSTRAINT "vendor_status_matches_advisory_id_fkey"
  FOREIGN KEY ("advisory_id") REFERENCES "vendor_advisories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vendor_status_matches" ADD CONSTRAINT "vendor_status_matches_architecture_element_id_fkey"
  FOREIGN KEY ("architecture_element_id") REFERENCES "architecture_elements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "vendor_status_matches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vendor_status_matches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "vendor_status_matches"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "vendor_status_matches" TO "landfall_app";

-- ===========================================================================
-- landfall_list_vendor_status_watch_tenant_ids() — SECURITY DEFINER (M1)
-- ===========================================================================

CREATE OR REPLACE FUNCTION "landfall_list_vendor_status_watch_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM vendor_watch_subscriptions WHERE enabled = true;
$$;

COMMENT ON FUNCTION "landfall_list_vendor_status_watch_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for VendorStatusPollJob. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have an enabled vendor-status watch before re-entering RLS via withTenant for the actual match/ingest work. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_vendor_status_watch_tenant_ids"() TO "landfall_app";
