-- 0064_heartbeats — specs/066-tenant-heartbeats (epic #199, story #224).
--
-- Confirmed 0064 is next-available at implementation time — 0063_scim_group_role_mappings was
-- the latest on `dev` (2026-09-11). One new, additive, tenant-scoped table. RLS shape copied
-- verbatim from 0062_maintenance_windows's own tenant-scoped tables, which themselves copied it
-- from 0057/0059/0061 — no shared decorator exists in this codebase for this boilerplate.
--
-- No existing table is altered by this migration.

CREATE TABLE "heartbeats" (
  "id"                          UUID NOT NULL,
  "tenant_id"                   UUID NOT NULL,
  "name"                        TEXT NOT NULL,
  "expected_interval_seconds"   INTEGER NOT NULL,
  "grace_seconds"               INTEGER NOT NULL,
  "last_seen_at"                TIMESTAMPTZ(6),
  "created_at"                  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"                  TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "heartbeats_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "heartbeats_tenant_fkey" FOREIGN KEY ("tenant_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE,
  CONSTRAINT "heartbeats_tenant_name_key" UNIQUE ("tenant_id", "name"),
  CONSTRAINT "heartbeats_expected_interval_seconds_check" CHECK ("expected_interval_seconds" > 0),
  CONSTRAINT "heartbeats_grace_seconds_check" CHECK ("grace_seconds" >= 0)
);

CREATE INDEX "heartbeats_tenant_id_idx" ON "heartbeats"("tenant_id");

ALTER TABLE "heartbeats" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "heartbeats" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "heartbeats"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "heartbeats" TO "landfall_app";
