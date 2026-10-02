-- 0070_second_brain_learning: specs/20261002-second-brain-learning-cycle
-- (plan.md "core-api", contracts/rest.md).
--
-- (0069 is taken by the Demo sandbox feature, built in parallel.)
--
-- The organization memory learns by itself after every finished incident and
-- can explain every belief. `org_memory_events` stays the source of truth for
-- a belief (Constitution IV); everything below is a projection of it or
-- state that must be queried across incidents:
--
--   org_memory_entries       + kind, lens, reasoning, evidence, human_corrected,
--                              superseded_by. A projection of the entry's own
--                              events, kept in step by the store on each write.
--                              Maturity is NOT a column: it is derived at read
--                              time from the supporting incidents, the helpful
--                              uses and the status.
--   org_memory_citations     + outcome, outcome_at, offered_via. What a later
--                              incident showed about a belief it was offered.
--   architecture_sources     + incident_id. One source row per incident for
--                              what that incident revealed (origin 'incident').
--   org_memory_links         a reasoned relation between two beliefs (confirms,
--                              refines, contradicts, replaces). Rebuildable
--                              from `memory.entry.linked` events.
--   incident_learning_reviews the stored result of one learning pass for one
--                              close of one incident. `status` is 'drafted'
--                              while the validated draft is being applied and
--                              'complete' after, so a pass that crashed halfway
--                              is finished from the same draft, never drafted
--                              again.
--   improvements             a tracked recommendation. Landfall tracks; it
--                              never carries out a change.
--   architecture_evidence    why a resource or a dependency is believed: one
--                              admitted finding of one incident, quoted.
--
-- Every column added to an existing table is nullable or has a default: no
-- backfill, no existing row changes meaning. An entry written before this
-- feature reads as kind 'fact' with no lens and no stored evidence; its
-- evidence is rebuilt from its events when it is opened.
--
-- RLS block per new table is IDENTICAL to 0068_war_room_context's (tenant_id FK
-- to organizations, ENABLE + FORCE ROW LEVEL SECURITY, a tenant_isolation
-- policy, GRANT ... TO landfall_app). Constitution II.
--
-- Entry, incident, element and relationship ids in the new tables are soft
-- references (no FK), matching `org_memory_citations` and `org_memory_events`.

-- ===========================================================================
-- Additive columns on existing tables
-- ===========================================================================

ALTER TABLE "org_memory_entries"
  ADD COLUMN "kind"            TEXT NOT NULL DEFAULT 'fact',
  ADD COLUMN "lens"            TEXT,
  ADD COLUMN "reasoning"       TEXT,
  ADD COLUMN "evidence"        JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "human_corrected" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "superseded_by"   UUID;

ALTER TABLE "org_memory_citations"
  ADD COLUMN "outcome"     TEXT,
  ADD COLUMN "outcome_at"  TIMESTAMPTZ(6),
  ADD COLUMN "offered_via" TEXT NOT NULL DEFAULT 'query';

-- "Everything this incident was offered", read when the incident is learned.
CREATE INDEX "org_memory_citations_tenant_id_citing_incident_id_idx"
  ON "org_memory_citations"("tenant_id", "citing_incident_id");

ALTER TABLE "architecture_sources"
  ADD COLUMN "incident_id" UUID;

-- One source per incident. Only an origin 'incident' row sets incident_id, and
-- Postgres treats NULLs as distinct, so every upload and derived row is
-- unaffected and no partial predicate is needed (which Prisma could not map).
CREATE UNIQUE INDEX "architecture_sources_tenant_id_incident_id_key"
  ON "architecture_sources"("tenant_id", "incident_id");

-- ===========================================================================
-- org_memory_links
-- ===========================================================================

CREATE TABLE "org_memory_links" (
  "id"             UUID NOT NULL,
  "tenant_id"      UUID NOT NULL,
  "from_entry_id"  UUID NOT NULL,
  "to_entry_id"    UUID NOT NULL,
  "relation"       TEXT NOT NULL,
  "reason"         TEXT NOT NULL DEFAULT '',
  "incident_id"    UUID,
  "actor"          TEXT NOT NULL,
  "created_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "org_memory_links_pkey" PRIMARY KEY ("id")
);

-- Named below Postgres's 63-byte identifier limit; `schema.prisma`'s
-- `@@unique` carries the matching `map:` (the 0068 precedent).
CREATE UNIQUE INDEX "org_memory_links_tenant_from_to_relation_key"
  ON "org_memory_links"("tenant_id", "from_entry_id", "to_entry_id", "relation");
CREATE INDEX "org_memory_links_tenant_id_idx" ON "org_memory_links"("tenant_id");
CREATE INDEX "org_memory_links_tenant_id_to_entry_id_idx" ON "org_memory_links"("tenant_id", "to_entry_id");

ALTER TABLE "org_memory_links" ADD CONSTRAINT "org_memory_links_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "org_memory_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "org_memory_links" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "org_memory_links"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "org_memory_links" TO "landfall_app";

-- ===========================================================================
-- incident_learning_reviews
-- ===========================================================================

CREATE TABLE "incident_learning_reviews" (
  "id"            UUID NOT NULL,
  "tenant_id"     UUID NOT NULL,
  "incident_id"   UUID NOT NULL,
  "close_seq"     INTEGER NOT NULL,
  "status"        TEXT NOT NULL DEFAULT 'drafted',
  "generated_by"  TEXT NOT NULL,
  "draft"         JSONB NOT NULL DEFAULT '{}',
  "review"        JSONB NOT NULL DEFAULT '{}',
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"    TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "incident_learning_reviews_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "incident_learning_reviews_tenant_incident_close_key"
  ON "incident_learning_reviews"("tenant_id", "incident_id", "close_seq");
CREATE INDEX "incident_learning_reviews_tenant_id_idx" ON "incident_learning_reviews"("tenant_id");

ALTER TABLE "incident_learning_reviews" ADD CONSTRAINT "incident_learning_reviews_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "incident_learning_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incident_learning_reviews" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "incident_learning_reviews"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "incident_learning_reviews" TO "landfall_app";

-- ===========================================================================
-- improvements
-- ===========================================================================

CREATE TABLE "improvements" (
  "id"                  UUID NOT NULL,
  "tenant_id"           UUID NOT NULL,
  "source_incident_id"  UUID NOT NULL,
  "dedupe_key"          TEXT NOT NULL,
  "source_entry_id"     UUID,
  "title"               TEXT NOT NULL,
  "kind"                TEXT NOT NULL,
  "end_state"           TEXT NOT NULL DEFAULT '',
  "priority"            TEXT NOT NULL DEFAULT 'p2',
  "status"              TEXT NOT NULL DEFAULT 'open',
  "owner_name"          TEXT,
  "link_url"            TEXT,
  "status_changed_at"   TIMESTAMPTZ(6),
  "status_changed_by"   TEXT,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"          TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "improvements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "improvements_tenant_incident_dedupe_key"
  ON "improvements"("tenant_id", "source_incident_id", "dedupe_key");
CREATE INDEX "improvements_tenant_id_idx" ON "improvements"("tenant_id");
CREATE INDEX "improvements_tenant_id_status_idx" ON "improvements"("tenant_id", "status");

ALTER TABLE "improvements" ADD CONSTRAINT "improvements_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "improvements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "improvements" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "improvements"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "improvements" TO "landfall_app";

-- ===========================================================================
-- architecture_evidence (append-only)
-- ===========================================================================

CREATE TABLE "architecture_evidence" (
  "id"           UUID NOT NULL,
  "tenant_id"    UUID NOT NULL,
  "target_type"  TEXT NOT NULL,
  "target_id"    UUID NOT NULL,
  "incident_id"  UUID NOT NULL,
  "seq"          INTEGER NOT NULL,
  "quote"        TEXT NOT NULL,
  "reasoning"    TEXT NOT NULL DEFAULT '',
  "source_id"    UUID,
  "at"           TIMESTAMPTZ(6) NOT NULL,
  "created_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "architecture_evidence_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "architecture_evidence_tenant_target_incident_seq_key"
  ON "architecture_evidence"("tenant_id", "target_type", "target_id", "incident_id", "seq");
CREATE INDEX "architecture_evidence_tenant_id_idx" ON "architecture_evidence"("tenant_id");

ALTER TABLE "architecture_evidence" ADD CONSTRAINT "architecture_evidence_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "architecture_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "architecture_evidence" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "architecture_evidence"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "architecture_evidence" TO "landfall_app";

-- The event log's type check (migration 0030) listed the six event types that existed
-- then. Learning appends five more. Widened here to a superset, so code deployed before
-- this migration keeps working and code deployed after it can write the new types.
-- Found by running the learning pass against a database built from the migrations:
-- a `prisma db push` schema has no such check, so no unit test could see it.
ALTER TABLE "org_memory_events" DROP CONSTRAINT "org_memory_events_event_type_check";
ALTER TABLE "org_memory_events"
  ADD CONSTRAINT "org_memory_events_event_type_check"
  CHECK ("event_type" IN (
    'memory.entry.created', 'memory.entry.revised', 'memory.entry.conflict_flagged',
    'memory.entry.downgraded', 'memory.entry.corrected', 'memory.entry.deleted',
    'memory.entry.corroborated', 'memory.entry.superseded', 'memory.entry.linked',
    'memory.entry.evidence_withdrawn', 'memory.entry.reinstated'
  ));
