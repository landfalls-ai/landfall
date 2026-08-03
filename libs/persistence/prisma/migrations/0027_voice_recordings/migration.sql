-- Feature 051 (GitHub issue #124): audio recording egress + retention for
-- voice. A ledger row exists BEFORE any audio byte does — `expires_at NOT
-- NULL` is the storage-layer half of SC-004/SC-008: no row, and therefore no
-- recording, can ever exist without an expiry. Tenant-scoped, FORCE ROW LEVEL
-- SECURITY, identical in shape to `integration_configs` (0017) and
-- `slo_definitions` (0011).

CREATE TABLE "voice_recordings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "stopped_at" TIMESTAMPTZ(6),
    "retention_days" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "content_type" TEXT,
    "chunk_count" INTEGER NOT NULL DEFAULT 0,
    "total_bytes" BIGINT NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'active',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "voice_recordings_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "voice_recordings" ADD CONSTRAINT "voice_recordings_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "voice_recordings" ADD CONSTRAINT "voice_recordings_incident_id_fkey"
  FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "voice_recordings"
  ADD CONSTRAINT "voice_recordings_retention_days_check"
  CHECK ("retention_days" BETWEEN 1 AND 3650);

ALTER TABLE "voice_recordings"
  ADD CONSTRAINT "voice_recordings_state_check"
  CHECK ("state" IN ('active', 'stopped', 'deleted'));

ALTER TABLE "voice_recordings"
  ADD CONSTRAINT "voice_recordings_content_type_check"
  CHECK ("content_type" IS NULL OR "content_type" IN ('audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/wav'));

CREATE INDEX "voice_recordings_tenant_id_idx" ON "voice_recordings"("tenant_id");
CREATE INDEX "voice_recordings_tenant_id_incident_id_idx" ON "voice_recordings"("tenant_id", "incident_id");
-- The sweep's ONLY scan: partial so an already-collected row falls out of the
-- index entirely (research §6).
CREATE INDEX "voice_recordings_expires_at_idx" ON "voice_recordings"("expires_at") WHERE "deleted_at" IS NULL;

-- Row-level security: identical shape to every other tenant table.
ALTER TABLE "voice_recordings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "voice_recordings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "voice_recordings"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

-- Additive nullable per-organization retention override (data-model §2). NULL
-- ⇒ the platform default. There is deliberately NO "unlimited" sentinel: the
-- absence of a representable "keep forever" value is what makes SC-008 a
-- structural property rather than a validation rule someone can later relax.
ALTER TABLE "organizations" ADD COLUMN "voice_retention_days" INTEGER;

-- Cross-tenant tenant-id discovery for the hourly retention sweep (FR-020,
-- research §5). Copies `landfall_list_slo_tenant_ids` (0012) exactly,
-- including the pinned search_path: a bare cross-tenant SELECT under the
-- least-privilege `landfall_app` role (production's DB role) returns ZERO
-- rows under FORCE RLS, not all rows — the exact bug 0012 was written to fix,
-- which here would manifest as a retention policy that silently never runs.
-- Exposes ONLY tenant ids, never row data; the sweep re-enters RLS via
-- `withTenant` per tenant for the actual read.
CREATE OR REPLACE FUNCTION "landfall_list_expiring_voice_recording_tenant_ids"(cutoff timestamptz)
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM voice_recordings
   WHERE deleted_at IS NULL AND expires_at <= cutoff;
$$;

COMMENT ON FUNCTION "landfall_list_expiring_voice_recording_tenant_ids"(timestamptz) IS
  'SECURITY DEFINER tenant-id discovery for the voice-recording retention sweep. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have expiring recordings before re-entering RLS via withTenant for the actual read. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_expiring_voice_recording_tenant_ids"(timestamptz) TO "landfall_app";
