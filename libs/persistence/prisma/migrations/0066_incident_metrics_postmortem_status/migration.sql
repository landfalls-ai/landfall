-- 0066_incident_metrics_postmortem_status — specs/20260911-153730-org-signin-dashboard (data-model.md §3).
--
-- Two additive, nullable columns on the existing `incident_metrics` derived-projection table, so
-- `GET /o/:slug/postmortems` can list incidents with a drafted postmortem without a per-incident
-- timeline scan. DERIVED, rebuildable (Principle IV): folded from a `scribe.postmortem.drafted`
-- event by `IncidentsService.computeRollup`, the same way every other column on this row already is.
-- No backfill data migration here — `IncidentsService.rebuildIncidentMetrics` (existing, feature 047)
-- already re-folds a row from its incident's full timeline, so the application-level backfill
-- (`PostmortemBackfillService`, run once per tenant on the background-worker's boot) populates these
-- columns for every pre-existing incident without a second, bespoke migration-time script duplicating
-- that logic.

ALTER TABLE "incident_metrics"
  ADD COLUMN "postmortem_status" TEXT,
  ADD COLUMN "postmortem_updated_at" TIMESTAMPTZ;

CREATE INDEX "incident_metrics_tenant_id_postmortem_status_idx"
  ON "incident_metrics" ("tenant_id", "postmortem_status");
