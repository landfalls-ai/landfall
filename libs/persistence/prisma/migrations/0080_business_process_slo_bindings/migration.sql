-- 0080_business_process_slo_bindings: specs/20261017-business-impact-v2 (slice 2, SLO evidence).
--
-- Which of the organization's SLOs measure a business process. When a bound SLO crosses a fast-burn
-- threshold during an open incident that reaches the process, the server appends one
-- `process.slo_burn_observed` event to that incident; this table only says which bindings exist and
-- whether an administrator marked one as authoritative (an authoritative binding's burn can make the
-- process established, any other stays a working theory). The authoritative flag is copied into each
-- event when it is appended, so changing it later never rewrites what a past incident recorded.
--
-- Tenant scoped, FORCE ROW LEVEL SECURITY, the same policy as 0059_architecture_map and 0078.

CREATE TABLE "business_process_slo_bindings" (
  "id"            UUID NOT NULL,
  "tenant_id"     UUID NOT NULL,
  "element_id"    UUID NOT NULL,
  "slo_id"        UUID NOT NULL,
  "authoritative" BOOLEAN NOT NULL DEFAULT false,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "business_process_slo_bindings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "business_process_slo_bindings_element_slo_key" ON "business_process_slo_bindings"("element_id", "slo_id");
CREATE INDEX "business_process_slo_bindings_tenant_slo_idx" ON "business_process_slo_bindings"("tenant_id", "slo_id");

ALTER TABLE "business_process_slo_bindings" ADD CONSTRAINT "business_process_slo_bindings_element_id_fkey"
  FOREIGN KEY ("element_id") REFERENCES "architecture_elements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "business_process_slo_bindings" ADD CONSTRAINT "business_process_slo_bindings_slo_id_fkey"
  FOREIGN KEY ("slo_id") REFERENCES "slo_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "business_process_slo_bindings" ADD CONSTRAINT "business_process_slo_bindings_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "business_process_slo_bindings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_process_slo_bindings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "business_process_slo_bindings"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "business_process_slo_bindings" TO "landfall_app";
