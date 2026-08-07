-- Story #207 (feature 052): Opsgenie action webhook inbound → open/attach.
--
-- Purely additive: one nullable column on an existing table, one new table. No
-- column is dropped, no existing column changes type, and the new table is
-- created EMPTY — so this applies to a populated production database without
-- touching a single existing row.
--
-- `opsgenie_alert_links` is a DERIVED index, not a source of truth — the same
-- status `incident_metrics` (0023) holds. It records which Landfall incident an
-- Opsgenie alert id is linked to, and is reconstructable from the timeline's own
-- `incident.triggered` payloads if it were ever dropped. The event store stays
-- authoritative (Principle IV).

-- The per-organization Opsgenie webhook shared secret, hashed at rest, exactly
-- as `trigger_ingest_token_hash` already is. NULL until an admin issues one, and
-- a NULL must refuse every delivery the same way a non-matching hash does —
-- otherwise the column's own emptiness becomes an oracle for which
-- organizations have configured Opsgenie.
ALTER TABLE "organizations" ADD COLUMN "opsgenie_webhook_secret_hash" TEXT;

CREATE TABLE "opsgenie_alert_links" (
    "id"                UUID NOT NULL,
    "tenant_id"         UUID NOT NULL,
    "opsgenie_alert_id" TEXT NOT NULL,
    "incident_id"       UUID NOT NULL,
    "created_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "opsgenie_alert_links_pkey" PRIMARY KEY ("id")
);

-- The attach identity. UNIQUE on (tenant, alert id) and NOT on the alert id
-- alone: Opsgenie alert ids are issued per Opsgenie account, so two customers
-- can legitimately hold the same one, and a globally-unique constraint would
-- let whichever tenant linked it first block the other — a cross-tenant
-- coupling introduced by an index rather than by any code path.
CREATE UNIQUE INDEX "opsgenie_alert_links_tenant_id_opsgenie_alert_id_key"
  ON "opsgenie_alert_links"("tenant_id", "opsgenie_alert_id");
CREATE INDEX "opsgenie_alert_links_tenant_id_idx"
  ON "opsgenie_alert_links"("tenant_id");

ALTER TABLE "opsgenie_alert_links" ADD CONSTRAINT "opsgenie_alert_links_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opsgenie_alert_links" ADD CONSTRAINT "opsgenie_alert_links_incident_id_fkey"
  FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: identical shape to every other tenant-owned table.
ALTER TABLE "opsgenie_alert_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "opsgenie_alert_links" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "opsgenie_alert_links"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
