-- 0077_business_process_profiles: specs/20261017-business-process-impact (data-model.md).
--
-- The business attributes of one `business_process` architecture element: who owns it, how critical it
-- is, how long it may be down, what people do by hand meanwhile, and who is affected. A process itself is
-- an ordinary row in architecture_elements (element_type is plain TEXT, no CHECK, so the new kind needs no
-- constraint change); only these extra attributes get a table, so no business column lands on a technical row.
--
-- A projection of the architecture event log: every change also appends an `element.profile_updated` event
-- carrying the full new values, so this table is rebuildable. Tenant scoped, FORCE ROW LEVEL SECURITY, the
-- same policy as 0059_architecture_map.

CREATE TABLE "business_process_profiles" (
  "element_id"       UUID NOT NULL,
  "tenant_id"        UUID NOT NULL,
  "owner"            TEXT,
  "criticality_tier" SMALLINT,
  "rto_minutes"      INTEGER,
  "workaround"       TEXT,
  "affected_who"     TEXT,
  "updated_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "business_process_profiles_pkey" PRIMARY KEY ("element_id"),
  CONSTRAINT "business_process_profiles_tier_check" CHECK ("criticality_tier" IS NULL OR "criticality_tier" BETWEEN 1 AND 4),
  CONSTRAINT "business_process_profiles_rto_check" CHECK ("rto_minutes" IS NULL OR "rto_minutes" > 0)
);

CREATE INDEX "business_process_profiles_tenant_id_idx" ON "business_process_profiles"("tenant_id");

ALTER TABLE "business_process_profiles" ADD CONSTRAINT "business_process_profiles_element_id_fkey"
  FOREIGN KEY ("element_id") REFERENCES "architecture_elements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "business_process_profiles" ADD CONSTRAINT "business_process_profiles_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "business_process_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_process_profiles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "business_process_profiles"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "business_process_profiles" TO "landfall_app";
