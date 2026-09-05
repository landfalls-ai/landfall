-- 0056_buzz_integration — 20260905-104436-buzz-acp-integration (US3 + US4).
--
-- Three additive pieces, all for the Buzz integration:
--   1. `buzz_deliveries` — the retry ledger for the Buzz channel bridge (data-model.md §2).
--      One row per outbound intent; each is a comms message drafted through the comms gate.
--      A DERIVED index over the `comms.message.*` + `buzz.post.*` timeline events —
--      droppable/rebuildable, never the truth (Principle IV). Tenant-owned, so RLS is
--      ENABLE + FORCE with the same `tenant_isolation` policy as every other tenant table.
--   2. `organizations.buzz_webhook_secret_hash` — the per-organization shared secret a Buzz
--      workflow's `call_webhook` step presents on every call to POST /triggers/buzz/:slug,
--      hashed at rest exactly like `opsgenie_webhook_secret_hash` / `alertmanager_webhook_secret_hash`.
--   3. `landfall_resolve_org_by_buzz_secret` — its SECURITY DEFINER by-hash resolver, in the
--      same migration since the two only ever exist together (0047's precedent).
--
-- Purely additive: one new table, two new enum types, one nullable column, one function. No
-- column dropped, no existing column retyped — applies to a populated production database with
-- zero effect on any existing row.
--
-- WHY THE RESOLVER MUST BE SECURITY DEFINER, NOT A BARE `organization.findFirst`: the webhook is
-- public and resolves its tenant FROM the presented secret, before any tenant scope exists. A bare
-- pre-tenant read under the least-privilege `landfall_app` role (FORCE ROW LEVEL SECURITY, no
-- `app.tenant_id` GUC set yet) matches ZERO rows — the defect that broke both the ingest-token
-- guard and the Opsgenie guard on live dev on 2026-08-14 (migration 0039's story, repeated in
-- 0047 and deliberately not repeated a fourth time here).

CREATE TYPE "buzz_delivery_kind" AS ENUM ('root', 'status', 'severity', 'ack', 'claim', 'retraction', 'canvas');
CREATE TYPE "buzz_delivery_status" AS ENUM ('pending', 'sent', 'failed', 'abandoned', 'simulated');

CREATE TABLE "buzz_deliveries" (
  "id"                 UUID NOT NULL,
  "tenant_id"          UUID NOT NULL,
  "incident_id"        UUID NOT NULL,
  "source_seq"         INTEGER NOT NULL,
  "kind"               "buzz_delivery_kind" NOT NULL,
  "comms_message_id" TEXT,
  "status"             "buzz_delivery_status" NOT NULL DEFAULT 'pending',
  "attempts"           INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at"    TIMESTAMPTZ(6) NOT NULL,
  "root_event_id"      CHAR(64),
  "reply_to_event_id"  CHAR(64),
  "external_event_id"  CHAR(64),
  "payload_hash"       TEXT NOT NULL,
  "last_error"         TEXT,
  -- In-flight lease (PR #2185 review): the sweep never re-claims a leased row.
  "lease_until"        TIMESTAMPTZ(6),
  "lease_token"        TEXT,
  "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"         TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "buzz_deliveries_pkey" PRIMARY KEY ("id")
);

-- One delivery per (incident, causing event, kind): a re-run of the reactor is a no-op.
CREATE UNIQUE INDEX "buzz_deliveries_tenant_id_incident_id_source_seq_kind_key"
  ON "buzz_deliveries"("tenant_id", "incident_id", "source_seq", "kind");
-- The sweep's read: `status = 'pending' AND next_attempt_at <= now()` per tenant.
CREATE INDEX "buzz_deliveries_tenant_id_status_next_attempt_at_idx"
  ON "buzz_deliveries"("tenant_id", "status", "next_attempt_at");

ALTER TABLE "buzz_deliveries" ADD CONSTRAINT "buzz_deliveries_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "buzz_deliveries" ADD CONSTRAINT "buzz_deliveries_incident_id_fkey"
  FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: identical shape to every other tenant-owned table.
ALTER TABLE "buzz_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "buzz_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "buzz_deliveries"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);

-- The app role reads and writes the ledger like every other tenant table.
GRANT SELECT, INSERT, UPDATE, DELETE ON "buzz_deliveries" TO "landfall_app";

ALTER TABLE "organizations" ADD COLUMN "buzz_webhook_secret_hash" TEXT;

CREATE OR REPLACE FUNCTION "landfall_resolve_org_by_buzz_secret"(p_secret_hash text)
  RETURNS TABLE(id uuid, slug citext)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT o.id, o.slug
    FROM organizations o
   WHERE o.buzz_webhook_secret_hash = p_secret_hash
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_org_by_buzz_secret"(text) IS
  'SECURITY DEFINER resolver for the Buzz workflow incident-trigger webhook (POST /triggers/buzz/:slug): given the sha256 hash of the per-organization shared secret, returns the owning organization''s id and slug. Same pre-tenant rationale as landfall_resolve_org_by_ingest_token / landfall_resolve_org_by_opsgenie_secret (migration 0039). Exposes identifiers only.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_org_by_buzz_secret"(text) TO "landfall_app";
