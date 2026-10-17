-- 0078_native_oncall: specs/20261017-130858-native-oncall (data-model.md).
--
-- Landfall's own on-call: four tenant-scoped tables, two nullable columns on
-- `organizations`, and one SECURITY DEFINER tenant-discovery function.
--
--   * oncall_schedules, oncall_layers, oncall_overrides,
--     oncall_escalation_policies: tenant CONFIGURATION (like
--     organizations.escalation_fallback_responders), audited on every write by
--     the service. RLS identical in shape to every other tenant table (ENABLE +
--     FORCE, a tenant_isolation policy, GRANT to landfall_app; the 0077
--     boilerplate). Member lists are uuid[] (review #14).
--   * organizations.oncall_source ('derived' | 'landfall', NULL = derived) and
--     organizations.oncall_default_policy_id (no foreign key, review #14: the
--     service validates it and refuses to archive the default policy).
--   * landfall_list_oncall_handoff_tenant_ids(): SECURITY DEFINER, the
--     0045/0077 shape. The handoff sweep used to discover organizations with a
--     bare `organization.findMany()`, which under landfall_app with FORCE RLS
--     and no app.tenant_id returns no rows, so the sweep never ran for anyone
--     (review #15; proven by native-oncall.integration-spec.ts on an
--     RLS-enforcing connection). This runs as owner to say WHICH tenants have
--     an open incident with a recorded schedule resolution; the sweep then
--     re-enters RLS with withTenant per tenant. It exposes only tenant_id.

ALTER TABLE "organizations" ADD COLUMN "oncall_source" TEXT;
ALTER TABLE "organizations" ADD COLUMN "oncall_default_policy_id" UUID;
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_oncall_source_check"
  CHECK ("oncall_source" IS NULL OR "oncall_source" IN ('derived', 'landfall'));

CREATE TABLE "oncall_schedules" (
  "id"          UUID NOT NULL,
  "tenant_id"   UUID NOT NULL,
  "name"        TEXT NOT NULL,
  "time_zone"   TEXT NOT NULL,
  "archived_at" TIMESTAMPTZ(6),
  "created_by"  UUID NOT NULL,
  "updated_by"  UUID NOT NULL,
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "oncall_schedules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "oncall_schedules_name_check" CHECK (char_length("name") BETWEEN 1 AND 100)
);
CREATE INDEX "oncall_schedules_tenant_id_idx" ON "oncall_schedules"("tenant_id");
-- Names are unique per tenant among schedules still in use.
CREATE UNIQUE INDEX "oncall_schedules_tenant_name_active_key"
  ON "oncall_schedules"("tenant_id", lower("name")) WHERE "archived_at" IS NULL;

CREATE TABLE "oncall_layers" (
  "id"              UUID NOT NULL,
  "tenant_id"       UUID NOT NULL,
  "schedule_id"     UUID NOT NULL,
  "name"            TEXT NOT NULL,
  "precedence"      INTEGER NOT NULL,
  "starts_at_local" TEXT NOT NULL,
  "ends_at_local"   TEXT,
  "shift_kind"      TEXT NOT NULL,
  "shift_hours"     INTEGER,
  "handoff_time"    TEXT NOT NULL,
  "member_user_ids" UUID[] NOT NULL,
  "restrictions"    JSONB NOT NULL DEFAULT '[]',

  CONSTRAINT "oncall_layers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "oncall_layers_shift_kind_check" CHECK ("shift_kind" IN ('daily', 'weekly', 'hours')),
  CONSTRAINT "oncall_layers_shift_hours_check" CHECK (
    ("shift_kind" = 'hours' AND "shift_hours" BETWEEN 1 AND 336) OR ("shift_kind" <> 'hours' AND "shift_hours" IS NULL)
  ),
  CONSTRAINT "oncall_layers_members_check" CHECK (cardinality("member_user_ids") <= 50),
  -- Deferred so a PUT that reorders layers can swap precedences in one transaction.
  CONSTRAINT "oncall_layers_schedule_precedence_key" UNIQUE ("schedule_id", "precedence") DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX "oncall_layers_tenant_id_schedule_id_idx" ON "oncall_layers"("tenant_id", "schedule_id");

CREATE TABLE "oncall_overrides" (
  "id"          UUID NOT NULL,
  "tenant_id"   UUID NOT NULL,
  "schedule_id" UUID NOT NULL,
  "user_id"     UUID NOT NULL,
  "starts_at"   TIMESTAMPTZ(6) NOT NULL,
  "ends_at"     TIMESTAMPTZ(6) NOT NULL,
  "created_by"  UUID NOT NULL,
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "oncall_overrides_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "oncall_overrides_window_check" CHECK (
    "ends_at" > "starts_at" AND "ends_at" - "starts_at" <= interval '31 days'
  )
);
CREATE INDEX "oncall_overrides_tenant_id_schedule_id_ends_at_idx"
  ON "oncall_overrides"("tenant_id", "schedule_id", "ends_at");

CREATE TABLE "oncall_escalation_policies" (
  "id"          UUID NOT NULL,
  "tenant_id"   UUID NOT NULL,
  "name"        TEXT NOT NULL,
  "steps"       JSONB NOT NULL,
  "repeat"      INTEGER NOT NULL DEFAULT 0,
  "archived_at" TIMESTAMPTZ(6),
  "created_by"  UUID NOT NULL,
  "updated_by"  UUID NOT NULL,
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "oncall_escalation_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "oncall_escalation_policies_name_check" CHECK (char_length("name") BETWEEN 1 AND 100),
  CONSTRAINT "oncall_escalation_policies_repeat_check" CHECK ("repeat" BETWEEN 0 AND 5)
);
CREATE INDEX "oncall_escalation_policies_tenant_id_idx" ON "oncall_escalation_policies"("tenant_id");

ALTER TABLE "oncall_schedules" ADD CONSTRAINT "oncall_schedules_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "oncall_layers" ADD CONSTRAINT "oncall_layers_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "oncall_layers" ADD CONSTRAINT "oncall_layers_schedule_id_fkey"
  FOREIGN KEY ("schedule_id") REFERENCES "oncall_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "oncall_overrides" ADD CONSTRAINT "oncall_overrides_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "oncall_overrides" ADD CONSTRAINT "oncall_overrides_schedule_id_fkey"
  FOREIGN KEY ("schedule_id") REFERENCES "oncall_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "oncall_escalation_policies" ADD CONSTRAINT "oncall_escalation_policies_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "oncall_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_schedules" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_schedules"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE "oncall_layers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_layers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_layers"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE "oncall_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_overrides" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_overrides"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE "oncall_escalation_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_escalation_policies" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_escalation_policies"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON "oncall_schedules" TO "landfall_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "oncall_layers" TO "landfall_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "oncall_overrides" TO "landfall_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "oncall_escalation_policies" TO "landfall_app";

CREATE OR REPLACE FUNCTION "landfall_list_oncall_handoff_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT te.tenant_id
    FROM timeline_events te
    JOIN incidents i ON i.id = te.incident_id
   WHERE te.type = 'oncall.schedule.resolved'
     AND (i.status IS NULL OR lower(i.status) NOT IN ('resolved', 'closed'));
$$;

COMMENT ON FUNCTION "landfall_list_oncall_handoff_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for OnCallHandoffSweepService. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have an open incident with a recorded on-call schedule resolution before re-entering RLS via withTenant for the actual read. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_oncall_handoff_tenant_ids"() TO "landfall_app";
