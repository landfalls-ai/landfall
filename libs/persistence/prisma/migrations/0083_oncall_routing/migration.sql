-- 0083_oncall_routing: specs/20261017-oncall-routing-autopage (data-model.md, senior design review 5, 6).
--
-- Three tables:
--   oncall_routing_rules       the ordered rules an admin writes; the catch-all (at most one) is last.
--   oncall_autopage_approvals  append-only grant/revoke rows; valid when the latest is `granted` and its
--                              rules_version equals the version computed from the rules now.
--   oncall_routing_decisions   one row per incident for every outcome (unique per incident), which is the
--                              claim the reactor and the backstop race on, and what the per-org cap counts.
-- Plus an index on incidents (tenant_id, created_at) for the backstop's scan of recent unrouted incidents.
--
-- Tenant scoped, FORCE ROW LEVEL SECURITY, the same policy as 0081_member_contact_details.

CREATE TABLE "oncall_routing_rules" (
  "id"            UUID NOT NULL,
  "tenant_id"     UUID NOT NULL,
  "position"      INTEGER NOT NULL,
  "name"          TEXT NOT NULL,
  "enabled"       BOOLEAN NOT NULL DEFAULT true,
  "is_catch_all"  BOOLEAN NOT NULL DEFAULT false,
  "conditions"    JSONB NOT NULL DEFAULT '{}'::jsonb,
  "action"        JSONB NOT NULL,
  "support_hours" JSONB,
  "created_by"    UUID NOT NULL,
  "updated_by"    UUID NOT NULL,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "oncall_routing_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "oncall_routing_rules_name_len" CHECK (char_length("name") BETWEEN 1 AND 100),
  -- Reordering is one transactional rewrite; deferred so the rewrite may pass through duplicates.
  CONSTRAINT "oncall_routing_rules_tenant_position_key" UNIQUE ("tenant_id", "position") DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX "oncall_routing_rules_tenant_id_idx" ON "oncall_routing_rules"("tenant_id");
CREATE UNIQUE INDEX "oncall_routing_rules_one_catch_all" ON "oncall_routing_rules"("tenant_id") WHERE "is_catch_all";
ALTER TABLE "oncall_routing_rules" ADD CONSTRAINT "oncall_routing_rules_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "oncall_autopage_approvals" (
  "id"            UUID NOT NULL,
  "tenant_id"     UUID NOT NULL,
  "status"        TEXT NOT NULL,
  "rules_version" TEXT NOT NULL,
  "decided_by"    UUID NOT NULL,
  "decided_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "oncall_autopage_approvals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "oncall_autopage_approvals_status" CHECK ("status" IN ('granted', 'revoked'))
);
CREATE INDEX "oncall_autopage_approvals_tenant_decided_idx" ON "oncall_autopage_approvals"("tenant_id", "decided_at");
ALTER TABLE "oncall_autopage_approvals" ADD CONSTRAINT "oncall_autopage_approvals_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "oncall_routing_decisions" (
  "id"            UUID NOT NULL,
  "tenant_id"     UUID NOT NULL,
  "incident_id"   UUID NOT NULL,
  "outcome"       TEXT NOT NULL,
  "rule_id"       UUID,
  "rules_version" TEXT,
  "policy_ref"    TEXT,
  "provider_id"   TEXT,
  "urgency"       TEXT,
  "release_at"    TIMESTAMPTZ(6),
  "paged_at"      TIMESTAMPTZ(6),
  "reason"        TEXT,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "oncall_routing_decisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "oncall_routing_decisions_outcome" CHECK ("outcome" IN
    ('paged', 'held', 'low-urgency', 'not-approved', 'rate-limited', 'no-match', 'excluded', 'failed', 'disabled'))
);
CREATE UNIQUE INDEX "oncall_routing_decisions_tenant_incident_key" ON "oncall_routing_decisions"("tenant_id", "incident_id");
CREATE INDEX "oncall_routing_decisions_tenant_paged_idx" ON "oncall_routing_decisions"("tenant_id", "paged_at");
CREATE INDEX "oncall_routing_decisions_held_idx" ON "oncall_routing_decisions"("tenant_id", "release_at") WHERE "outcome" = 'held';
ALTER TABLE "oncall_routing_decisions" ADD CONSTRAINT "oncall_routing_decisions_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "incidents_tenant_created_idx" ON "incidents"("tenant_id", "created_at");

ALTER TABLE "oncall_routing_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_routing_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_routing_rules"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "oncall_routing_rules" TO "landfall_app";

ALTER TABLE "oncall_autopage_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_autopage_approvals" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_autopage_approvals"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
-- Append-only: no UPDATE or DELETE for the app role.
GRANT SELECT, INSERT ON "oncall_autopage_approvals" TO "landfall_app";

ALTER TABLE "oncall_routing_decisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "oncall_routing_decisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "oncall_routing_decisions"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON "oncall_routing_decisions" TO "landfall_app";
