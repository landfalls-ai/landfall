-- 0068_war_room_context — specs/20260921-101054-war-room-chat-context (data-model.md
-- "Tables and columns").
--
-- The incident timeline stays the source of truth for this feature (Constitution IV);
-- these are the three small tables and two columns for state that must outlive an
-- incident or be queried across incidents:
--
--   org_instruction_versions   append-only versions of an organization's agent
--                              instructions (the current document is the highest
--                              `version`; seeded from organizations.agent_instructions
--                              on first save). Never updated or deleted.
--   related_incident_judgments a human's related/not_related verdict on a suggested
--                              past incident. Rebuildable from `related.judged`
--                              events; a table so the retriever can join without
--                              scanning timelines.
--   memory_proposal_decisions  the at-most-once guard for the org-memory write a
--                              `memory.proposal.decided` event authorizes (unique on
--                              tenant, incident, proposed_seq, fact_key). Rebuildable
--                              from those events.
--   org_memory_entries.expires_at   nullable; retrievers exclude rows past it.
--   organizations.chat_question_grace_ms  nullable per-org override of the
--                              non-directed-question grace window (null = the
--                              environment default), same scalar-column, not-backfilled
--                              convention as every other per-org setting on that row.
--
-- RLS block per new table is IDENTICAL to 0059_architecture_map's (tenant_id FK to
-- organizations, ENABLE + FORCE ROW LEVEL SECURITY, a tenant_isolation policy,
-- GRANT ... TO landfall_app) — Constitution II, copy-the-boilerplate-per-migration.
-- Both column additions are additive and nullable: no backfill, no existing row changes.

-- ===========================================================================
-- org_instruction_versions (append-only)
-- ===========================================================================

CREATE TABLE "org_instruction_versions" (
  "id"                  UUID NOT NULL,
  "tenant_id"           UUID NOT NULL,
  "version"             INTEGER NOT NULL,
  "body"                TEXT NOT NULL,
  "component_sections"  JSONB NOT NULL DEFAULT '{}',
  "actor_id"            TEXT NOT NULL,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "org_instruction_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "org_instruction_versions_tenant_id_version_key"
  ON "org_instruction_versions"("tenant_id", "version");
CREATE INDEX "org_instruction_versions_tenant_id_idx" ON "org_instruction_versions"("tenant_id");

ALTER TABLE "org_instruction_versions" ADD CONSTRAINT "org_instruction_versions_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "org_instruction_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_instruction_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "org_instruction_versions"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "org_instruction_versions" TO "landfall_app";

-- ===========================================================================
-- related_incident_judgments
-- ===========================================================================

CREATE TABLE "related_incident_judgments" (
  "id"                   UUID NOT NULL,
  "tenant_id"            UUID NOT NULL,
  "incident_id"          UUID NOT NULL,
  "related_incident_id"  UUID NOT NULL,
  "verdict"              TEXT NOT NULL,
  "actor_id"             TEXT NOT NULL,
  "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "related_incident_judgments_pkey" PRIMARY KEY ("id")
);

-- Named below Postgres's 63-byte identifier limit (PR review): the
-- straightforward Prisma-default name
-- (`related_incident_judgments_tenant_id_incident_id_related_incident_id_actor_id_key`,
-- 81 bytes) would be silently truncated by Postgres, and being unmapped in
-- `schema.prisma` would then read as drift on a future `prisma migrate dev`.
-- `schema.prisma`'s `@@unique` carries the matching `map:`.
CREATE UNIQUE INDEX "related_incident_judgments_tenant_incident_related_actor_key"
  ON "related_incident_judgments"("tenant_id", "incident_id", "related_incident_id", "actor_id");
CREATE INDEX "related_incident_judgments_tenant_id_idx" ON "related_incident_judgments"("tenant_id");
CREATE INDEX "related_incident_judgments_tenant_id_incident_id_idx"
  ON "related_incident_judgments"("tenant_id", "incident_id");
CREATE INDEX "related_incident_judgments_tenant_id_related_incident_id_idx"
  ON "related_incident_judgments"("tenant_id", "related_incident_id");

ALTER TABLE "related_incident_judgments" ADD CONSTRAINT "related_incident_judgments_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "related_incident_judgments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "related_incident_judgments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "related_incident_judgments"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "related_incident_judgments" TO "landfall_app";

-- ===========================================================================
-- memory_proposal_decisions (at-most-once guard for the memory write)
-- ===========================================================================

CREATE TABLE "memory_proposal_decisions" (
  "id"            UUID NOT NULL,
  "tenant_id"     UUID NOT NULL,
  "incident_id"   UUID NOT NULL,
  "proposed_seq"  INTEGER NOT NULL,
  "fact_key"      TEXT NOT NULL,
  "entry_id"      UUID,
  "decision"      TEXT NOT NULL,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "memory_proposal_decisions_pkey" PRIMARY KEY ("id")
);

-- Named below Postgres's 63-byte identifier limit (PR review): the
-- straightforward Prisma-default name
-- (`memory_proposal_decisions_tenant_id_incident_id_proposed_seq_fact_key_key`,
-- 73 bytes) would be silently truncated by Postgres, and being unmapped in
-- `schema.prisma` would then read as drift on a future `prisma migrate dev`.
-- `schema.prisma`'s `@@unique` carries the matching `map:`.
CREATE UNIQUE INDEX "memory_proposal_decisions_tenant_incident_seq_fact_key"
  ON "memory_proposal_decisions"("tenant_id", "incident_id", "proposed_seq", "fact_key");
CREATE INDEX "memory_proposal_decisions_tenant_id_idx" ON "memory_proposal_decisions"("tenant_id");
CREATE INDEX "memory_proposal_decisions_tenant_id_incident_id_idx"
  ON "memory_proposal_decisions"("tenant_id", "incident_id");

ALTER TABLE "memory_proposal_decisions" ADD CONSTRAINT "memory_proposal_decisions_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "memory_proposal_decisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "memory_proposal_decisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "memory_proposal_decisions"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "memory_proposal_decisions" TO "landfall_app";

-- ===========================================================================
-- Additive, nullable columns on existing tables
-- ===========================================================================

ALTER TABLE "org_memory_entries"
  ADD COLUMN "expires_at" TIMESTAMPTZ(6);

-- Plain CREATE INDEX, not CONCURRENTLY (PR review: this table is existing and
-- potentially large, so a plain build takes a table-wide lock for the
-- duration). Deliberate, not an oversight: `0068_timeline_entity_key`'s own
-- header records that Prisma runs every migration inside a transaction and
-- Postgres refuses CONCURRENTLY there, so the repo's precedent for a
-- borderline table (`0052`/`0054`) is the same plain index, not a hand-run
-- CONCURRENTLY build outside Prisma. `org_memory_entries` is far smaller than
-- `timeline_events` (one row per memory fact, not per timeline append), so
-- the lock window here is short even by that precedent's own standard.
CREATE INDEX "org_memory_entries_tenant_id_expires_at_idx"
  ON "org_memory_entries"("tenant_id", "expires_at");

ALTER TABLE "organizations"
  ADD COLUMN "chat_question_grace_ms" INTEGER;
