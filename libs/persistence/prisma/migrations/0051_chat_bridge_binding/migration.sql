-- Landfall Edge (20260831-105509-landfall-edge, US8/T200): the chat-channel →
-- incident index behind the INBOUND bridge (vote-from-chat).
--
-- Purely additive: one new table, created EMPTY. No column is dropped, no
-- existing column changes type, so this applies to a populated production
-- database without touching a single existing row.
--
-- `chat_bridge_bindings` is a DERIVED index, not a source of truth — the same
-- status `opsgenie_alert_links` (0029) and `incident_metrics` (0023) hold. It
-- records which incident a chat channel is bridged to and is reconstructable
-- from the timeline's own `oncall.channel.bound` events. The event store stays
-- authoritative (Principle IV).
--
-- WHY AN INDEX AND NOT JUST THE EVENT. `oncall.channel.bound` lives on ONE
-- incident's timeline, which is exactly right for OUTBOUND (the incident is
-- already known). An inbound interactivity delivery carries a channel id and
-- nothing else, so answering "which incident is this channel bridged to?" from
-- events alone would mean scanning every open incident's timeline per delivery
-- — on a public, unauthenticated-until-guard route.

CREATE TABLE "chat_bridge_bindings" (
    "id"                    UUID NOT NULL,
    "tenant_id"             UUID NOT NULL,
    "external_id"           TEXT NOT NULL,
    "incident_id"           UUID NOT NULL,
    "channel_ref"           TEXT NOT NULL,
    "inbound_votes_enabled" BOOLEAN NOT NULL DEFAULT false,
    -- The standing approval (Principle V, feature 056's mechanism) that
    -- authorizes posting a bridged entry without a per-message human click.
    -- NULL is the default and means "no standing approval": entries are
    -- DRAFTED and wait for a human. `approved_version` is a content hash of the
    -- binding's own configuration, so any edit to the row's configuration
    -- fields structurally invalidates the approval — there is no separate
    -- invalidation step for a write path to forget.
    "approved_version"      TEXT,
    "approved_by_user_id"   UUID,
    "approved_by_name"      TEXT,
    "approved_at"           TIMESTAMPTZ(6),
    "created_at"            TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"            TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_bridge_bindings_pkey" PRIMARY KEY ("id")
);

-- The resolve identity. UNIQUE on (tenant, external id) and NOT on the external
-- id alone: two customers can legitimately hold the same Slack channel id (they
-- are issued per workspace), and a globally-unique constraint would let
-- whichever tenant bound it first block the other — a cross-tenant coupling
-- introduced by an index rather than by any code path. It is also what makes an
-- unknown channel and ANOTHER TENANT'S channel the same miss.
CREATE UNIQUE INDEX "chat_bridge_bindings_tenant_id_external_id_key"
  ON "chat_bridge_bindings"("tenant_id", "external_id");
CREATE INDEX "chat_bridge_bindings_tenant_id_idx"
  ON "chat_bridge_bindings"("tenant_id");

ALTER TABLE "chat_bridge_bindings" ADD CONSTRAINT "chat_bridge_bindings_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "chat_bridge_bindings" ADD CONSTRAINT "chat_bridge_bindings_incident_id_fkey"
  FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: identical shape to every other tenant-owned table.
ALTER TABLE "chat_bridge_bindings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "chat_bridge_bindings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "chat_bridge_bindings"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
