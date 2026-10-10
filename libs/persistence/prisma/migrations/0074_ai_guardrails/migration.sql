-- 0074_ai_guardrails: specs/20261010-cost-guardrails (tasks B2).
--
-- The usage ledger. Every model call made on an organization's behalf writes one row here when it is
-- RESERVED and updates it when it finishes. The per-organization and per-incident caps are counted
-- from these rows, so a row exists from the moment a call is allowed: a crash cannot lose the fact
-- that the call happened, and a concurrent caller sees it.
--
--   kind        diagnosis | chat | learning | architecture_ingest | embedding
--   outcome     reserved   written when the call was allowed, not yet finished
--               ok         finished
--               error      finished with an error
--               stopped    ended early by a budget ceiling (stop_reason says which)
--   model_calls how many model requests the call made (an agent run makes several)
--
-- incident_id is a plain column, not a foreign key: the ledger is a financial record and must outlive
-- an incident, and a hot insert path should not take a share lock on the incident row.
--
-- landfall_app may SELECT, INSERT and UPDATE (reserve, then settle) but NOT DELETE: nothing the
-- application does should be able to erase what it spent. The default privileges of 0006 grant DELETE
-- on every later table, so it is revoked explicitly below. Deleting an organization still removes its
-- rows: the cascade runs as the table owner.
--
-- CHECK constraints exist only here: `prisma db push` (the integration harness) cannot express them,
-- so the application never relies on them for correctness, only as a backstop.
--
-- RLS block identical to 0070 and 0071 (tenant_id FK to organizations, ENABLE and FORCE ROW LEVEL
-- SECURITY, a tenant_isolation policy). Constitution II.

CREATE TABLE "ai_usage_events" (
  "id"            UUID NOT NULL,
  "tenant_id"     UUID NOT NULL,
  "incident_id"   UUID,
  "kind"          TEXT NOT NULL,
  "model_id"      TEXT NOT NULL,
  "actor_id"      TEXT,
  "input_tokens"  INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "model_calls"   INTEGER NOT NULL DEFAULT 0,
  "outcome"       TEXT NOT NULL DEFAULT 'reserved',
  "stop_reason"   TEXT,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "finished_at"   TIMESTAMPTZ(6),

  CONSTRAINT "ai_usage_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_usage_events_kind_check"
    CHECK ("kind" IN ('diagnosis', 'chat', 'learning', 'architecture_ingest', 'embedding')),
  CONSTRAINT "ai_usage_events_outcome_check"
    CHECK ("outcome" IN ('reserved', 'ok', 'error', 'stopped')),
  CONSTRAINT "ai_usage_events_counts_check"
    CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0 AND "model_calls" >= 0)
);

-- The cap check: this organization's calls of one kind in a window.
CREATE INDEX "ai_usage_events_tenant_kind_created_idx"
  ON "ai_usage_events"("tenant_id", "kind", "created_at" DESC);

-- The per-incident cap and cooldown: one incident's diagnosis calls, newest first.
CREATE INDEX "ai_usage_events_tenant_incident_idx"
  ON "ai_usage_events"("tenant_id", "incident_id", "created_at" DESC)
  WHERE "incident_id" IS NOT NULL;

ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ai_usage_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_usage_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "ai_usage_events"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON "ai_usage_events" TO "landfall_app";
REVOKE DELETE ON "ai_usage_events" FROM "landfall_app";

-- ===========================================================================
-- The per-organization AI switch
-- ===========================================================================
--
-- NULL is the normal state and means AI is on. A timestamp means an operator turned AI off for this
-- organization at that time, and the reason says why (an abuse report, a runaway loop). Set by an
-- operator with SQL, as docs/runbooks/ai-guardrails.md describes; there is no endpoint for it on
-- purpose, so an organization cannot turn its own limit back on. Tenant configuration, not an event,
-- so a plain column on organizations, the precedent of guest_join_enabled.
--
-- organizations is not given a new grant: landfall_app already holds table-level grants on it, which
-- cover a new column.

ALTER TABLE "organizations"
  ADD COLUMN "ai_disabled_at"     TIMESTAMPTZ(6),
  ADD COLUMN "ai_disabled_reason" TEXT;
