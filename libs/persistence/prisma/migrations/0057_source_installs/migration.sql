-- 0057_source_installs — 20260906-204144-data-source-sdk (US5, the marketplace).
--
-- One additive table, `source_installs`: whether an organization has a data source
-- enabled (research.md R8, data-model.md §3). One row per (tenant, source id), where
-- `source_id` is the integration id (`datadog`, `remote-source`, …), the same key
-- `integration_configs.integration_id` carries — the grain is the SOURCE, never one
-- connection of it (a boolean on `integration_configs` was rejected for exactly that).
--
-- NO ROW MEANS INSTALLED. This is 0055's convention (never configured resolves to the
-- default, and the default is on), so every existing organization keeps every source
-- with no backfill, and an organization that never chose stays distinguishable from one
-- that chose the value the default happens to be. `resolveInstalled()` in
-- `@landfall/contracts` is the one place that rule is read.
--
-- Tenant-owned admin configuration, not an incident fact (same precedent as
-- `integration_configs`), so RLS is ENABLE + FORCE with the same `tenant_isolation`
-- policy and the same `landfall_app` grant as every other tenant table — the block
-- below is 0056's, name substituted.
--
-- Purely additive: one new table. No column dropped, no existing column retyped —
-- applies to a populated production database with zero effect on any existing row.

CREATE TABLE "source_installs" (
  "id"         UUID NOT NULL,
  "tenant_id"  UUID NOT NULL,
  "source_id"  TEXT NOT NULL,
  "installed"  BOOLEAN NOT NULL,
  "changed_by" TEXT NOT NULL,
  "changed_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "source_installs_pkey" PRIMARY KEY ("id")
);

-- One install row per (tenant, source): install/uninstall is an upsert on this key.
CREATE UNIQUE INDEX "source_installs_tenant_id_source_id_key"
  ON "source_installs"("tenant_id", "source_id");
CREATE INDEX "source_installs_tenant_id_idx"
  ON "source_installs"("tenant_id");

ALTER TABLE "source_installs" ADD CONSTRAINT "source_installs_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: identical shape to every other tenant-owned table.
ALTER TABLE "source_installs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "source_installs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "source_installs"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

-- The app role reads and writes install state like every other tenant table.
GRANT SELECT, INSERT, UPDATE, DELETE ON "source_installs" TO "landfall_app";
