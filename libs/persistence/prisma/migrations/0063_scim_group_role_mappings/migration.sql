-- 0063_scim_group_role_mappings — 594-scim-onboarding (US2/#597).
--
-- Renumbered from 0062 to 0063 after rebasing onto origin/dev: epic #201's PR #2213
-- (0062_maintenance_windows) merged first and claimed 0062.
--
-- One additive table, `scim_group_role_mappings`: a durable, tenant-scoped rule stating
-- that provisioned users belonging to a named directory group should receive a specific
-- Landfall role. Replaces `ScimService.groupRoleMap`, a process-local `Map` that lost
-- every configured mapping on restart and was invisible to any other `core-api`
-- replica — a live stateless-services violation. One row per (tenant, group name);
-- `group_name` is stored lowercased+trimmed and is the matching key (the SCIM Group
-- resource `id` is not stable across an IdP's repeated pushes of "the same" group —
-- see specs/594-scim-onboarding/research.md R2).
--
-- SECURITY (senior design review M1): this table has exactly ONE writer path — the
-- admin-facing PUT/DELETE /o/:slug/scim/groups routes. The IdP-facing Groups-push
-- handler (POST/PATCH /Groups) never writes here.
--
-- Tenant-owned admin configuration, not an incident fact (same precedent as
-- `integration_configs`/`source_installs`), so RLS is ENABLE + FORCE with the same
-- `tenant_isolation` policy and the same `landfall_app` grant as every other tenant
-- table — the block below mirrors 0057_source_installs's verbatim, table name
-- substituted, plus nullable created_by/updated_by (this table's writes are
-- create/update-in-place, not a toggle, so it carries updated_at rather than a single
-- changed_at).
--
-- Purely additive: one new table. No column dropped, no existing column retyped —
-- applies to a populated production database with zero effect on any existing row.

CREATE TABLE "scim_group_role_mappings" (
  "id"         UUID NOT NULL,
  "tenant_id"  UUID NOT NULL,
  "group_name" TEXT NOT NULL,
  "role_key"   TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "created_by" TEXT,
  "updated_by" TEXT,

  CONSTRAINT "scim_group_role_mappings_pkey" PRIMARY KEY ("id")
);

-- One mapping row per (tenant, group name): create-or-update is an upsert on this key.
CREATE UNIQUE INDEX "scim_group_role_mappings_tenant_id_group_name_key"
  ON "scim_group_role_mappings"("tenant_id", "group_name");
CREATE INDEX "scim_group_role_mappings_tenant_id_idx"
  ON "scim_group_role_mappings"("tenant_id");

ALTER TABLE "scim_group_role_mappings" ADD CONSTRAINT "scim_group_role_mappings_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: identical shape to every other tenant-owned table.
ALTER TABLE "scim_group_role_mappings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scim_group_role_mappings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "scim_group_role_mappings"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

-- The app role reads and writes mapping state like every other tenant table.
GRANT SELECT, INSERT, UPDATE, DELETE ON "scim_group_role_mappings" TO "landfall_app";
