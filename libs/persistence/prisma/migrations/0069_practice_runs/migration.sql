-- 0069_practice_runs — specs/20261002-124029-practice-rooms (Demo sandbox, code name `practice`).
--
-- One new tenant-scoped table, one new nullable column, two new SECURITY DEFINER functions, and
-- one existing function replaced.
--
--   practice_runs                         one team's play of one catalog scenario
--   integration_configs.scope_incident_id a connection that exists for one incident room only
--   landfall_list_practice_tenant_ids()   which tenants have a run in progress (the tick job)
--   landfall_count_active_practice_runs() how many runs are in progress, all tenants (the cap)
--   landfall_list_mappable_tenant_ids()   (0058) now leaves room-scoped connections out
--
-- RLS shape copied from 0062_maintenance_windows. FK delete rule: practice_runs.tenant_id uses
-- ON DELETE CASCADE (an organization's deletion must not be blocked by this feature's table).
-- practice_runs.incident_id and integration_configs.scope_incident_id are deliberately NOT
-- foreign keys: the scope column holds the run id for the moment between the connection being
-- created and its incident existing (the connection must exist the instant the incident does,
-- because credential resolution is cached per process), and a run row must outlive its room.
--
-- Additive only. Every existing integration_configs row keeps scope_incident_id NULL, which is
-- what "an ordinary, organization-level connection" means.

-- ===========================================================================
-- practice_runs (tenant-scoped, RLS)
-- ===========================================================================

CREATE TABLE "practice_runs" (
  "id"                  UUID NOT NULL,
  "tenant_id"           UUID NOT NULL,
  "scenario_key"        TEXT NOT NULL,
  "state"               TEXT NOT NULL DEFAULT 'preparing',
  "failure"             TEXT,
  "incident_id"         UUID,
  "sandbox_account_id"  TEXT NOT NULL,
  "bucket"              TEXT NOT NULL,
  "connection_id"       TEXT NOT NULL,
  "engine_state"        JSONB,
  "hints_opened"        INTEGER NOT NULL DEFAULT 0,
  "started_by"          UUID NOT NULL,
  "started_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_activity_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "solved_at"           TIMESTAMPTZ(6),
  "ended_at"            TIMESTAMPTZ(6),
  "end_reason"          TEXT,
  "updated_at"          TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "practice_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "practice_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "practice_runs_state_check"
    CHECK ("state" IN ('preparing', 'running', 'ended', 'failed')),
  CONSTRAINT "practice_runs_hints_opened_check" CHECK ("hints_opened" >= 0)
);

CREATE INDEX "practice_runs_tenant_id_idx" ON "practice_runs"("tenant_id");
CREATE INDEX "practice_runs_tenant_id_state_idx" ON "practice_runs"("tenant_id", "state");
CREATE INDEX "practice_runs_tenant_id_incident_id_idx" ON "practice_runs"("tenant_id", "incident_id");

-- One demo in progress per organization. A second start loses on this index and is answered
-- 409 with the run that is already there.
CREATE UNIQUE INDEX "practice_runs_one_active_per_tenant"
  ON "practice_runs"("tenant_id")
  WHERE "state" IN ('preparing', 'running');

ALTER TABLE "practice_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "practice_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "practice_runs"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "practice_runs" TO "landfall_app";

-- ===========================================================================
-- integration_configs.scope_incident_id
-- ===========================================================================

ALTER TABLE "integration_configs" ADD COLUMN "scope_incident_id" UUID;

CREATE INDEX "integration_configs_tenant_id_scope_incident_id_idx"
  ON "integration_configs"("tenant_id", "scope_incident_id");

-- The architecture-mapping sweep finds its tenants through this function (migration 0058). A
-- connection scoped to one demo room is not an organization connecting AWS, so it must not make
-- an organization "mappable". Same signature, SECURITY DEFINER and search_path as 0058; only the
-- last predicate is new. (A demo room's connection is also kept, unconfigured, after its demo
-- ends; `configured = true` already leaves that tombstone out.)
CREATE OR REPLACE FUNCTION "landfall_list_mappable_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM integration_configs
   WHERE integration_id IN ('aws', 'github') AND configured = true
     AND scope_incident_id IS NULL;
$$;

-- ===========================================================================
-- Cross-tenant discovery for the tick job and the deployment-wide cap
-- ===========================================================================
--
-- `background-worker` connects as `landfall_app` with RLS FORCED and no `app.tenant_id` set, so a
-- bare SELECT against `practice_runs` returns zero rows for every tenant, always: the same
-- pre-tenant problem `landfall_list_heartbeat_tenant_ids()` (migration 0065) solves. Same shape.

CREATE OR REPLACE FUNCTION "landfall_list_practice_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM practice_runs
   WHERE state IN ('preparing', 'running');
$$;

COMMENT ON FUNCTION "landfall_list_practice_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for PracticeTickJob. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have a demo run in progress before re-entering RLS via withTenant for the actual tick. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_practice_tenant_ids"() TO "landfall_app";

CREATE OR REPLACE FUNCTION "landfall_count_active_practice_runs"()
  RETURNS integer
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT COUNT(*)::integer FROM practice_runs
   WHERE state IN ('preparing', 'running');
$$;

COMMENT ON FUNCTION "landfall_count_active_practice_runs"() IS
  'SECURITY DEFINER count of demo runs in progress across every tenant, for the deployment-wide cap (PRACTICE_MAX_CONCURRENT). Runs as owner (bypasses FORCE RLS). Exposes only a number.';

GRANT EXECUTE ON FUNCTION "landfall_count_active_practice_runs"() TO "landfall_app";
