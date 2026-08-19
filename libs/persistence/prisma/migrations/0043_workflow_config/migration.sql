-- Feature 20260818 (incident-lifecycle-workflows): one nullable JSON column on
-- organizations for per-org workflow configuration (which connected
-- integrations get queried/proposed-against automatically at each lifecycle
-- stage). Same additive, no-backfill-needed precedent as admission_policy
-- (migration 0016) -- NULL means unconfigured, incident behavior unchanged
-- (FR-014). See specs/20260818-235255-incident-lifecycle-workflows/data-model.md.

ALTER TABLE "organizations" ADD COLUMN "workflow_config" JSONB;
