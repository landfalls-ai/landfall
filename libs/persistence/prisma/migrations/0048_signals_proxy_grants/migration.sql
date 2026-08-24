-- Feature 20260823-105523 -- per-incident credential proxy for war-room
-- investigators.
--
-- THE UNIT OF PROXIED-SIGNALS ACCESS for an Edge Bridge investigator. Minted
-- on `join` (skipped for guests), revoked on `leave` or on the incident
-- resolving. Standalone -- deliberately NOT foreign-keyed to any presence
-- table: edge presence is event-sourced (`edge.participant.joined`/`.left`),
-- with no durable row to hang a 1:1 relation off (feature 116 removed the
-- durable heartbeat table). This row IS the durable record.
--
-- Closes a live gap the senior design review found in `SignalsController`'s
-- existing invoke route: `PoliciesGuard`'s edge-session short-circuit matches
-- that route's `:id` param and skips the OpenFGA `member` check entirely, so
-- a war-room guest (no organization membership at all) could call it and
-- read anything the org has connected. `SignalsController.invoke` now
-- requires a live row here for any edge-session caller; guests never get one
-- minted (see EdgeService.join), so they are denied.
CREATE TABLE "signals_proxy_grants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    -- The verified session subject that authorized this grant.
    "human_actor_id" TEXT NOT NULL,
    -- Server-issued at `join` via randomUUID() -- never client-supplied.
    "agent_instance_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "signals_proxy_grants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "signals_proxy_grants_tenant_incident_human_agent_key"
  ON "signals_proxy_grants"("tenant_id", "incident_id", "human_actor_id", "agent_instance_id");
-- Drives the incident-resolve revocation sweep.
CREATE INDEX "signals_proxy_grants_tenant_id_incident_id_idx"
  ON "signals_proxy_grants"("tenant_id", "incident_id");

ALTER TABLE "signals_proxy_grants" ADD CONSTRAINT "signals_proxy_grants_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security, same shape as every other tenant-scoped table (e.g.
-- 0021_mcp_oauth's "mcp_grants"). Defence in depth: `dev`'s DATABASE_URL is a
-- Postgres superuser, exempt from RLS, so every query in this feature also
-- carries an explicit tenant filter as the operative isolation.
ALTER TABLE "signals_proxy_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "signals_proxy_grants" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "signals_proxy_grants"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
