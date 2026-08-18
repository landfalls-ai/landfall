-- Grandbo Context Lake Explorer epic (monday.com 3170321724): extends feature
-- 054's Org Memory with (a) two nullable columns on org_memory_entries for a
-- manually-created entry's provenance (Story 3), and (b) a new tenant-scoped
-- table recording which later incidents' investigations cited a memory entry
-- (Story 4) — see specs/20260818-180433-grandbo-context-lake-explorer/data-model.md.

ALTER TABLE "org_memory_entries" ADD COLUMN "created_by_user_id" UUID;
ALTER TABLE "org_memory_entries" ADD COLUMN "created_by_name" TEXT;

CREATE TABLE "org_memory_citations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "citing_incident_id" UUID NOT NULL,
    "cited_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_memory_citations_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "org_memory_citations" ADD CONSTRAINT "org_memory_citations_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "org_memory_citations_tenant_id_entry_id_citing_incident_id_key"
  ON "org_memory_citations"("tenant_id", "entry_id", "citing_incident_id");
CREATE INDEX "org_memory_citations_tenant_id_idx" ON "org_memory_citations"("tenant_id");
CREATE INDEX "org_memory_citations_tenant_id_entry_id_idx" ON "org_memory_citations"("tenant_id", "entry_id");

ALTER TABLE "org_memory_citations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_memory_citations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "org_memory_citations"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
