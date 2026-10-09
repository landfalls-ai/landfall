-- 0058_architecture_mapping_pass — 20260825-architecture-auto-mapping.
--
-- Two additive tables owned entirely by this feature (`mapping_passes`, `observations`) plus
-- one SECURITY DEFINER tenant-discovery function for the scheduled sweep. Revised 2026-09-10
-- per the mandatory senior design review (M3): the scheduled sweep needs to enumerate every
-- org with a configured `aws`/`github` `integration_configs` row BEFORE it knows any tenant
-- id, and under FORCE ROW LEVEL SECURITY a bare cross-tenant SELECT as `landfall_app` returns
-- zero rows, not all rows — the same problem `landfall_list_open_incident_tenant_ids`
-- (0045_oncall_escalation_config_and_approval) and
-- `landfall_list_expiring_voice_recording_tenant_ids` (0027_voice_recordings) solve for their
-- own sweeps, copied here verbatim in shape.
--
-- Both tables are tenant-owned: RLS ENABLE + FORCE, same `tenant_isolation` policy and the
-- same `landfall_app` grant as every other tenant table (0057_source_installs's own
-- convention, name substituted).
--
-- Purely additive: two new tables, one new function. No column dropped, no existing column
-- retyped — applies to a populated production database with zero effect on any existing row.

CREATE TABLE "mapping_passes" (
  "id"               UUID NOT NULL,
  "tenant_id"        UUID NOT NULL,
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "trigger"          TEXT NOT NULL,
  "status"           TEXT NOT NULL DEFAULT 'running',
  "started_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "finished_at"      TIMESTAMPTZ(6),
  "provider_budgets" JSONB NOT NULL,
  "skipped"          JSONB NOT NULL DEFAULT '[]',
  "summary"          JSONB,

  CONSTRAINT "mapping_passes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mapping_passes_tenant_id_started_at_idx"
  ON "mapping_passes"("tenant_id", "started_at");

ALTER TABLE "mapping_passes" ADD CONSTRAINT "mapping_passes_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mapping_passes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mapping_passes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "mapping_passes"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "mapping_passes" TO "landfall_app";

CREATE TABLE "observations" (
  "id"                UUID NOT NULL,
  "tenant_id"         UUID NOT NULL,
  "mapping_pass_id"   UUID NOT NULL,
  "created_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "source"            TEXT NOT NULL,
  "operation"         TEXT NOT NULL,
  "params"            JSONB NOT NULL,
  "observed_summary"  JSONB NOT NULL,
  "match_score"       DOUBLE PRECISION NOT NULL,
  "map_subject_ref"   TEXT,
  "expires_at"        TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "observations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "observations_tenant_id_mapping_pass_id_idx"
  ON "observations"("tenant_id", "mapping_pass_id");
CREATE INDEX "observations_tenant_id_map_subject_ref_idx"
  ON "observations"("tenant_id", "map_subject_ref");
CREATE INDEX "observations_expires_at_idx"
  ON "observations"("expires_at");

ALTER TABLE "observations" ADD CONSTRAINT "observations_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "observations" ADD CONSTRAINT "observations_mapping_pass_id_fkey"
  FOREIGN KEY ("mapping_pass_id") REFERENCES "mapping_passes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "observations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "observations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "observations"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "observations" TO "landfall_app";

-- SECURITY DEFINER tenant-id discovery for the architecture-mapping scheduled sweep
-- (data-model.md §1a, research.md R14). Runs as owner (bypasses FORCE RLS) so the app role
-- can enumerate which tenants have a connected aws/github integration before re-entering RLS
-- via withTenant for the real per-tenant pass. Exposes only tenant_id, never row data.
CREATE OR REPLACE FUNCTION "landfall_list_mappable_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM integration_configs
   WHERE integration_id IN ('aws', 'github') AND configured = true;
$$;

COMMENT ON FUNCTION "landfall_list_mappable_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for the architecture-mapping scheduled sweep (feature
   20260825-architecture-auto-mapping). Runs as owner (bypasses FORCE RLS) so the app role can
   enumerate which tenants have a connected aws/github integration before re-entering RLS via
   withTenant for the real per-tenant pass. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_mappable_tenant_ids"() TO "landfall_app";

-- SECURITY DEFINER tenant-id discovery for the Observation retention sweep
-- (observation-retention.service.ts, senior design review S6, research R18). Same shape as
-- landfall_list_expiring_voice_recording_tenant_ids (0027_voice_recordings) — a bare
-- cross-tenant SELECT under FORCE RLS as landfall_app returns zero rows, not all rows.
CREATE OR REPLACE FUNCTION "landfall_list_tenants_with_expired_observations"(cutoff timestamptz)
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM observations
   WHERE expires_at <= cutoff;
$$;

COMMENT ON FUNCTION "landfall_list_tenants_with_expired_observations"(timestamptz) IS
  'SECURITY DEFINER tenant-id discovery for the Observation retention sweep (feature
   20260825-architecture-auto-mapping). Runs as owner (bypasses FORCE RLS) so the app role can
   enumerate which tenants have expired observations before re-entering RLS via withTenant for
   the actual delete. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_tenants_with_expired_observations"(timestamptz) TO "landfall_app";
