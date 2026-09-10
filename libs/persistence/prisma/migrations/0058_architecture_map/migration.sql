-- 0058_architecture_map — specs/20260825-architecture-map.
--
-- Five new, additive, tenant-isolated tables giving every organization one
-- durable, correctable Architecture Map (services, external dependencies, the
-- directed dependencies between them), populated in v1 by admin-uploaded
-- documents and diagrams. Event-then-projection shape mirrors
-- org_memory_events/org_memory_entries exactly (Constitution IV).
--
-- Note (research.md R19): the sibling 20260825-architecture-auto-mapping
-- feature's own MappingPass/Observation tables also target migration number
-- 0058 as of this writing (both worktrees branched from the same dev tip).
-- Whichever merges first keeps 0058; the other renumbers at implementation/
-- rebase time via the ordinary `pnpm nx run persistence:db:generate` check.
-- No FK dependency exists between the two migrations either way.
--
-- RLS block per table is IDENTICAL to 0057_source_installs's own (tenant_id
-- FK to organizations, ENABLE + FORCE ROW LEVEL SECURITY, a tenant_isolation
-- policy, GRANT ... TO landfall_app) — Constitution II, no shared decorator in
-- this codebase, copy-the-boilerplate-per-migration per 0057's own comment.
--
-- No existing table is altered by this migration.

-- ===========================================================================
-- architecture_sources
-- ===========================================================================

CREATE TABLE "architecture_sources" (
  "id"                      UUID NOT NULL,
  "tenant_id"               UUID NOT NULL,
  "origin"                  TEXT NOT NULL,
  "domain"                  TEXT NOT NULL,
  "filename"                TEXT,
  "content_type"            TEXT,
  "object_key"              TEXT,
  "sha256"                  TEXT,
  "size_bytes"              INTEGER,
  "supersedes_source_id"    UUID,
  "uploaded_by_user_id"     UUID,
  "uploaded_by_name"        TEXT,
  "connection_id"           TEXT,
  "integration_id"          TEXT,
  "redacted_summary"        TEXT,
  "redacted_text"           TEXT,
  "status"                  TEXT NOT NULL DEFAULT 'pending',
  "failure_reason"          TEXT,
  "secrets_redacted_count"  INTEGER NOT NULL DEFAULT 0,
  "created_at"              TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"              TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "architecture_sources_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "architecture_sources_tenant_id_idx" ON "architecture_sources"("tenant_id");
CREATE INDEX "architecture_sources_tenant_id_status_idx" ON "architecture_sources"("tenant_id", "status");
CREATE INDEX "architecture_sources_tenant_id_sha256_idx" ON "architecture_sources"("tenant_id", "sha256");

ALTER TABLE "architecture_sources" ADD CONSTRAINT "architecture_sources_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "architecture_sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "architecture_sources" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "architecture_sources"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "architecture_sources" TO "landfall_app";

-- ===========================================================================
-- architecture_events (append-only)
-- ===========================================================================

CREATE TABLE "architecture_events" (
  "id"          UUID NOT NULL,
  "tenant_id"   UUID NOT NULL,
  "target_type" TEXT NOT NULL,
  "target_id"   UUID NOT NULL,
  "seq"         INTEGER NOT NULL,
  "event_type"  TEXT NOT NULL,
  "actor"       TEXT NOT NULL,
  "source_id"   UUID,
  "payload"     JSONB NOT NULL,
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "architecture_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "architecture_events_target_type_target_id_seq_key"
  ON "architecture_events"("target_type", "target_id", "seq");
CREATE INDEX "architecture_events_tenant_id_idx" ON "architecture_events"("tenant_id");
CREATE INDEX "architecture_events_tenant_id_source_id_idx" ON "architecture_events"("tenant_id", "source_id");

ALTER TABLE "architecture_events" ADD CONSTRAINT "architecture_events_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "architecture_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "architecture_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "architecture_events"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "architecture_events" TO "landfall_app";

-- ===========================================================================
-- architecture_elements (current-state projection)
-- ===========================================================================

CREATE TABLE "architecture_elements" (
  "id"                  UUID NOT NULL,
  "tenant_id"           UUID NOT NULL,
  "element_type"        TEXT NOT NULL,
  "external_kind"       TEXT,
  "element_key"         TEXT NOT NULL,
  "title"               TEXT NOT NULL,
  "summary"             TEXT NOT NULL DEFAULT '',
  "confidence"          TEXT NOT NULL,
  "status"              TEXT NOT NULL DEFAULT 'active',
  "revision"            INTEGER NOT NULL DEFAULT 1,
  "source_ids"          UUID[] NOT NULL DEFAULT '{}',
  "last_observed_at"    TIMESTAMPTZ(6) NOT NULL,
  "human_corrected"     BOOLEAN NOT NULL DEFAULT false,
  "created_by_user_id"  UUID,
  "created_by_name"     TEXT,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"          TIMESTAMPTZ(6) NOT NULL,
  -- M1 (senior design review): written after this row's own create/revise
  -- transaction commits, mirroring org_memory_entries.embedding exactly. No
  -- persisted `tags` column — computed at read time (research.md R9/R14).
  "embedding"           vector(1024),

  CONSTRAINT "architecture_elements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "architecture_elements_tenant_id_idx" ON "architecture_elements"("tenant_id");
CREATE INDEX "architecture_elements_tenant_id_element_type_element_key_idx"
  ON "architecture_elements"("tenant_id", "element_type", "element_key");
CREATE INDEX "architecture_elements_tenant_id_status_idx" ON "architecture_elements"("tenant_id", "status");

ALTER TABLE "architecture_elements" ADD CONSTRAINT "architecture_elements_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "architecture_elements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "architecture_elements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "architecture_elements"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "architecture_elements" TO "landfall_app";

-- ===========================================================================
-- architecture_relationships (current-state projection)
-- ===========================================================================

CREATE TABLE "architecture_relationships" (
  "id"                  UUID NOT NULL,
  "tenant_id"           UUID NOT NULL,
  "from_element_id"     UUID NOT NULL,
  "to_element_id"       UUID NOT NULL,
  "relationship_type"   TEXT NOT NULL DEFAULT 'depends_on',
  "relationship_key"    TEXT NOT NULL,
  "confidence"          TEXT NOT NULL,
  "status"              TEXT NOT NULL DEFAULT 'active',
  "revision"            INTEGER NOT NULL DEFAULT 1,
  "source_ids"          UUID[] NOT NULL DEFAULT '{}',
  "last_observed_at"    TIMESTAMPTZ(6) NOT NULL,
  "human_corrected"     BOOLEAN NOT NULL DEFAULT false,
  "created_by_user_id"  UUID,
  "created_by_name"     TEXT,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"          TIMESTAMPTZ(6) NOT NULL,
  "embedding"           vector(1024),

  CONSTRAINT "architecture_relationships_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "architecture_relationships_tenant_id_relationship_key_key"
  ON "architecture_relationships"("tenant_id", "relationship_key");
CREATE INDEX "architecture_relationships_tenant_id_idx" ON "architecture_relationships"("tenant_id");
CREATE INDEX "architecture_relationships_tenant_id_from_element_id_idx"
  ON "architecture_relationships"("tenant_id", "from_element_id");
CREATE INDEX "architecture_relationships_tenant_id_to_element_id_idx"
  ON "architecture_relationships"("tenant_id", "to_element_id");
CREATE INDEX "architecture_relationships_tenant_id_status_idx" ON "architecture_relationships"("tenant_id", "status");

ALTER TABLE "architecture_relationships" ADD CONSTRAINT "architecture_relationships_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "architecture_relationships" ADD CONSTRAINT "architecture_relationships_from_element_id_fkey"
  FOREIGN KEY ("from_element_id") REFERENCES "architecture_elements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "architecture_relationships" ADD CONSTRAINT "architecture_relationships_to_element_id_fkey"
  FOREIGN KEY ("to_element_id") REFERENCES "architecture_elements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "architecture_relationships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "architecture_relationships" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "architecture_relationships"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "architecture_relationships" TO "landfall_app";

-- ===========================================================================
-- architecture_conflicts (current-state, not event-sourced)
-- ===========================================================================

CREATE TABLE "architecture_conflicts" (
  "id"                   UUID NOT NULL,
  "tenant_id"            UUID NOT NULL,
  "target_type"          TEXT NOT NULL,
  "target_id"            UUID NOT NULL,
  "existing_snapshot"    JSONB NOT NULL,
  "incoming_snapshot"    JSONB NOT NULL,
  "incoming_source_id"   UUID NOT NULL,
  "status"               TEXT NOT NULL DEFAULT 'open',
  "resolved_by_user_id"  UUID,
  "resolved_at"          TIMESTAMPTZ(6),
  "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "architecture_conflicts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "architecture_conflicts_tenant_id_idx" ON "architecture_conflicts"("tenant_id");
CREATE INDEX "architecture_conflicts_tenant_id_status_idx" ON "architecture_conflicts"("tenant_id", "status");

ALTER TABLE "architecture_conflicts" ADD CONSTRAINT "architecture_conflicts_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "architecture_conflicts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "architecture_conflicts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "architecture_conflicts"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "architecture_conflicts" TO "landfall_app";

-- ===========================================================================
-- Cross-tenant tenant-id discovery for the ArchitectureIngestRecoverySweep
-- (research.md R21/S2) — copies landfall_list_expiring_voice_recording_
-- tenant_ids (migration 0027) exactly: a bare cross-tenant SELECT under the
-- least-privilege landfall_app role returns ZERO rows under FORCE RLS, not
-- all rows, so the sweep needs this SECURITY DEFINER escape hatch to even
-- enumerate which tenants have a stalled 'processing' source before
-- re-entering RLS via withTenant for the actual read/write.
-- ===========================================================================

CREATE OR REPLACE FUNCTION "landfall_list_stalled_architecture_source_tenant_ids"(cutoff timestamptz)
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM architecture_sources
   WHERE status = 'processing' AND updated_at <= cutoff;
$$;

COMMENT ON FUNCTION "landfall_list_stalled_architecture_source_tenant_ids"(timestamptz) IS
  'SECURITY DEFINER tenant-id discovery for the architecture-ingest recovery sweep. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have a stalled processing source before re-entering RLS via withTenant for the actual read/write. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_stalled_architecture_source_tenant_ids"(timestamptz) TO "landfall_app";
