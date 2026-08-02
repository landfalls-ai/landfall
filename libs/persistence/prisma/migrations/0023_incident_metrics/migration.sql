-- Feature 047 (GitHub issue #122): derived per-incident metrics rollup, so the
-- org dashboard's numbers stop being a fold over every timeline event in the
-- tenant. DERIVED: droppable and rebuildable from `timeline_events` at any
-- time; the event store remains authoritative (Principle IV).
--
-- Created EMPTY. Existing incidents are backfilled by the application's own
-- fold on first read (spec FR-013 / research.md §6) rather than by SQL here,
-- because the fold rules (resolved-status classification, the acknowledgement
-- rule, metrics exclusion) exist only in tested TypeScript and re-expressing
-- them in SQL would be a second, untestable implementation of the same logic.

CREATE TABLE "incident_metrics" (
    "incident_id"            UUID NOT NULL,
    "tenant_id"              UUID NOT NULL,
    "last_seq"               BIGINT NOT NULL,
    "opened_at"              TIMESTAMPTZ(6),
    "acknowledged_at"        TIMESTAMPTZ(6),
    "resolved_at"            TIMESTAMPTZ(6),
    "tta_ms"                 BIGINT,
    "ttr_ms"                 BIGINT,
    "status"                 TEXT,
    "severity"               TEXT,
    "open"                   BOOLEAN NOT NULL,
    "excluded_from_metrics"  BOOLEAN NOT NULL DEFAULT false,
    "updated_at"             TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "incident_metrics_pkey" PRIMARY KEY ("incident_id")
);

-- The org read is "every non-excluded row for this tenant": one index serves it.
CREATE INDEX "incident_metrics_tenant_id_excluded_from_metrics_idx"
  ON "incident_metrics"("tenant_id", "excluded_from_metrics");

ALTER TABLE "incident_metrics" ADD CONSTRAINT "incident_metrics_incident_id_fkey"
  FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "incident_metrics" ADD CONSTRAINT "incident_metrics_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: identical shape to every other tenant-owned table.
ALTER TABLE "incident_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incident_metrics" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "incident_metrics"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
