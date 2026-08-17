-- Feature 117 (CXI-1): append-idempotency mapping for the CXI Postgres
-- driver (FR-004/SC-003). A dedup index only — timeline_events stays the
-- sole source of truth for incident content. Tenant-scoped, FORCE ROW LEVEL
-- SECURITY, identical shape to voice_recordings (0027) and org_memory_events
-- (0030).

CREATE TABLE "context_append_idempotency" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "seq" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "context_append_idempotency_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "context_append_idempotency" ADD CONSTRAINT "context_append_idempotency_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "context_append_idempotency" ADD CONSTRAINT "context_append_idempotency_incident_id_fkey"
  FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "context_append_idempotency_incident_id_idempotency_key_key"
  ON "context_append_idempotency"("incident_id", "idempotency_key");

CREATE INDEX "context_append_idempotency_tenant_id_idx" ON "context_append_idempotency"("tenant_id");

-- Row-level security: identical shape to every other tenant table.
ALTER TABLE "context_append_idempotency" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "context_append_idempotency" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "context_append_idempotency"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
