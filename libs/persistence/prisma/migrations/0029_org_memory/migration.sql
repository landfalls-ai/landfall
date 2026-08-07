-- Feature 054 (Org Memory): a per-organization institutional memory that
-- closes the loop between incidents. Two tables, mirroring the same
-- log-then-projection relationship every incident already has to its own
-- timeline, applied one level up to "an organization's state":
--
--   org_memory_events   — append-only SOURCE OF TRUTH. Never UPDATEd or
--                         DELETEd. A "deletion" of a memory entry is itself a
--                         row here (memory.entry.deleted).
--   org_memory_entries  — current-state PROJECTION over the log above,
--                         rebuilt inline by the same service that appends to
--                         it. Never independently mutated.
--
-- Both tenant-scoped, FORCE ROW LEVEL SECURITY, identical in shape to
-- `voice_recordings` (0027) and `integration_configs` (0017).

CREATE TABLE "org_memory_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "source_incident_id" UUID,
    "source_claim_ref" JSONB,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_memory_events_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "org_memory_events" ADD CONSTRAINT "org_memory_events_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "org_memory_events"
  ADD CONSTRAINT "org_memory_events_event_type_check"
  CHECK ("event_type" IN (
    'memory.entry.created', 'memory.entry.revised', 'memory.entry.conflict_flagged',
    'memory.entry.downgraded', 'memory.entry.corrected', 'memory.entry.deleted'
  ));

CREATE UNIQUE INDEX "org_memory_events_entry_id_seq_key" ON "org_memory_events"("entry_id", "seq");
CREATE INDEX "org_memory_events_tenant_id_idx" ON "org_memory_events"("tenant_id");
CREATE INDEX "org_memory_events_tenant_id_source_incident_id_idx" ON "org_memory_events"("tenant_id", "source_incident_id");

ALTER TABLE "org_memory_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_memory_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "org_memory_events"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE "org_memory_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_key" TEXT NOT NULL,
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "confidence" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "source_incident_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "org_memory_entries_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "org_memory_entries" ADD CONSTRAINT "org_memory_entries_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "org_memory_entries"
  ADD CONSTRAINT "org_memory_entries_subject_type_check"
  CHECK ("subject_type" IN ('service', 'dependency', 'alert_pattern', 'vendor', 'runbook', 'other'));

ALTER TABLE "org_memory_entries"
  ADD CONSTRAINT "org_memory_entries_confidence_check"
  CHECK ("confidence" IN ('established', 'unconfirmed'));

ALTER TABLE "org_memory_entries"
  ADD CONSTRAINT "org_memory_entries_status_check"
  CHECK ("status" IN ('active', 'conflicted', 'downgraded', 'deleted'));

CREATE INDEX "org_memory_entries_tenant_id_idx" ON "org_memory_entries"("tenant_id");
CREATE INDEX "org_memory_entries_tenant_id_subject_type_subject_key_idx" ON "org_memory_entries"("tenant_id", "subject_type", "subject_key");
CREATE INDEX "org_memory_entries_tenant_id_status_idx" ON "org_memory_entries"("tenant_id", "status");

ALTER TABLE "org_memory_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_memory_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "org_memory_entries"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
