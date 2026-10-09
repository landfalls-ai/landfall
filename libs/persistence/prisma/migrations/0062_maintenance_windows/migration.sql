-- 0062_maintenance_windows — specs/20260910-222116-maintenance-suppression-windows (epic #201,
-- story #230).
--
-- M4 (senior design review, coordination check): verified 0062 is next-available at
-- implementation time — `git ls-tree origin/dev -r --name-only | grep migrations | sort | tail`
-- showed 0061_vendor_status_watch as the latest, and no open PR (checked directly) touches
-- `libs/persistence/prisma/migrations/`. If a later rebase finds 0062 taken by another feature
-- that merged first, the fix is a one-line rename of this directory and the two header comments
-- below — nothing else in this feature's code references the migration number itself.
--
-- Two new, additive, tenant-scoped tables. RLS shape copied verbatim from 0061's own tenant-scoped
-- tables (vendor_watch_subscriptions/vendor_status_matches), which themselves copied it from
-- 0057/0059 — no shared decorator exists in this codebase for this boilerplate.
--
-- FK delete rules: maintenance_windows.tenant_id and suppressed_triggers.tenant_id both use
-- ON DELETE CASCADE (an org deletion must not be blocked by this feature's tables — matches
-- 0059/0061's own convention). suppressed_triggers.window_id uses ON DELETE SET NULL, NOT
-- CASCADE — deleting a window must not delete the historical record that it once suppressed
-- something (FR-007's "retrievable after the fact" survives the window's own deletion).
--
-- No existing table is altered by this migration.

-- ===========================================================================
-- maintenance_windows (tenant-scoped, RLS)
-- ===========================================================================

CREATE TABLE "maintenance_windows" (
  "id"                          UUID NOT NULL,
  "tenant_id"                   UUID NOT NULL,
  "name"                        TEXT NOT NULL,
  "enabled"                     BOOLEAN NOT NULL DEFAULT true,
  "recurrence_kind"             TEXT NOT NULL,
  "one_off_start_at"            TIMESTAMPTZ(6),
  "one_off_end_at"              TIMESTAMPTZ(6),
  "recurring_days_of_week_utc"  INTEGER[] NOT NULL DEFAULT '{}',
  "recurring_start_minute_utc"  INTEGER,
  "recurring_duration_minutes"  INTEGER,
  "scope_source"                TEXT,
  "scope_service_id"            TEXT,
  "created_by"                  UUID NOT NULL,
  "updated_by"                  UUID NOT NULL,
  "created_at"                  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"                  TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "maintenance_windows_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "maintenance_windows_tenant_fkey" FOREIGN KEY ("tenant_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE,
  CONSTRAINT "maintenance_windows_scope_check"
    CHECK ("scope_source" IS NOT NULL OR "scope_service_id" IS NOT NULL)
);

CREATE INDEX "maintenance_windows_tenant_id_idx" ON "maintenance_windows"("tenant_id");
CREATE INDEX "maintenance_windows_tenant_enabled_idx"
  ON "maintenance_windows"("tenant_id", "enabled");

ALTER TABLE "maintenance_windows" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maintenance_windows" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "maintenance_windows"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "maintenance_windows" TO "landfall_app";

-- ===========================================================================
-- suppressed_triggers (tenant-scoped, RLS, append-only)
-- ===========================================================================

CREATE TABLE "suppressed_triggers" (
  "id"                    UUID NOT NULL,
  "tenant_id"             UUID NOT NULL,
  "window_id"             UUID,
  -- Intentionally NOT foreign-key-array-enforced (Postgres has no FK-over-array-elements
  -- primitive anyway) and will hold DANGLING ids once a referenced window is deleted — that is
  -- the point (this row must outlive the window that produced it), not an oversight.
  "matched_window_ids"    UUID[] NOT NULL DEFAULT '{}',
  "source"                TEXT NOT NULL,
  "entity_kind"           TEXT NOT NULL,
  "entity_id"             TEXT NOT NULL,
  "raw_summary"           TEXT NOT NULL DEFAULT '',
  "occurred_at"           TIMESTAMPTZ(6) NOT NULL,
  "created_at"            TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "suppressed_triggers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "suppressed_triggers_tenant_fkey" FOREIGN KEY ("tenant_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE,
  CONSTRAINT "suppressed_triggers_window_fkey" FOREIGN KEY ("window_id")
    REFERENCES "maintenance_windows"("id") ON DELETE SET NULL
);

CREATE INDEX "suppressed_triggers_tenant_id_idx" ON "suppressed_triggers"("tenant_id");
CREATE INDEX "suppressed_triggers_tenant_occurred_at_idx"
  ON "suppressed_triggers"("tenant_id", "occurred_at" DESC);

ALTER TABLE "suppressed_triggers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "suppressed_triggers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "suppressed_triggers"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
-- Deliberately omits UPDATE/DELETE — append-only, matching its "never directly edited"
-- validation rule (data-model.md).
GRANT SELECT, INSERT ON "suppressed_triggers" TO "landfall_app";
