-- Feature 056 (epic #191 "P0-2 · Acknowledgement + escalation loop"), stories
-- #210 (escalation timer) + #211 (standing pre-approval). See
-- specs/056-escalation-timer/data-model.md.
--
-- Two nullable columns on `organizations` for per-org escalation config
-- (timeout minutes + ordered fallback responder list) -- NOT a dedicated
-- table, matching the precedent 0033/0043 already established for this exact
-- shape of tenant configuration (research.md R2).
ALTER TABLE "organizations" ADD COLUMN "escalation_timeout_minutes" INTEGER;
ALTER TABLE "organizations" ADD COLUMN "escalation_fallback_responders" JSONB;

-- One new tenant-scoped, FORCE ROW LEVEL SECURITY, APPEND-ONLY table for the
-- standing escalation-policy approval's audited grant/revoke history (mirrors
-- 0042_org_memory_citations_and_manual's shape exactly).
CREATE TABLE "oncall_escalation_approvals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "policy_version" TEXT NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "actor_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oncall_escalation_approvals_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "oncall_escalation_approvals" ADD CONSTRAINT "oncall_escalation_approvals_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "oncall_escalation_approvals_tenant_id_created_at_idx"
  ON "oncall_escalation_approvals"("tenant_id", "created_at");

ALTER TABLE "oncall_escalation_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_escalation_approvals" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_escalation_approvals"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

-- SECURITY DEFINER tenant-id discovery for the escalation-timer sweep
-- (research.md R1/R2), mirroring 0012_slo_tenant_discovery's
-- landfall_list_slo_tenant_ids exactly. `Incident.status` is an explicitly-
-- labelled read-model projection column (schema.prisma) -- correct for
-- NARROWING which tenants to look at, but the sweep's own per-incident
-- open/closed check MUST use OnCallService.isOpen() (folds the timeline,
-- fails closed), never this column, for the actual FR-012 authority.
CREATE OR REPLACE FUNCTION "landfall_list_open_incident_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM incidents
  WHERE status IS NULL OR lower(status) NOT IN ('resolved', 'closed');
$$;

COMMENT ON FUNCTION "landfall_list_open_incident_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for the escalation-timer sweep (feature 056). Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have a plausibly-open incident before re-entering RLS via withTenant for the real per-incident read + OnCallService.isOpen() authority check. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_open_incident_tenant_ids"() TO "landfall_app";
