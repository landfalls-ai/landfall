-- Feature 032 (Slice A of GitHub issue #107): per-org, per-service SLO
-- Definitions. Tenant-scoped, RLS-protected identically to every other tenant
-- table (mirrors the `incidents` table's policy from 0001_init). Mutations are
-- audited via the existing global AuditInterceptor -- no bespoke event stream.

-- CreateTable
CREATE TABLE "slo_definitions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "total_count_path" TEXT NOT NULL,
    "bad_count_path" TEXT NOT NULL,
    "objective_bps" INTEGER NOT NULL,
    "window_days" INTEGER NOT NULL,

    CONSTRAINT "slo_definitions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "slo_definitions_tenant_id_idx" ON "slo_definitions"("tenant_id");

ALTER TABLE "slo_definitions" ADD CONSTRAINT "slo_definitions_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: identical shape to every other tenant table.
ALTER TABLE "slo_definitions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "slo_definitions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "slo_definitions"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
