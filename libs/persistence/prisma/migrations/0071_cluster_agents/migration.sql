-- 0071_cluster_agents: specs/20261003-020000-k8s-cluster-agent (tasks S1, S5;
-- contracts/agent-protocol.md).
--
-- The Landfall cluster agent is installed by a customer into their own
-- Kubernetes cluster and dials out to Landfall only. Each Kubernetes connection
-- (`integration_configs` row with integration_id 'kubernetes') gets ONE live
-- agent token, minted by an administrator and shown once. Landfall keeps only
-- the sha256 hash. The agent presents the token on every call; the token is
-- what decides the tenant, so it is resolved by a SECURITY DEFINER function
-- BEFORE any tenant scope exists (the 0039 pattern).
--
--   integration_agent_tokens  one row per minted token. A rotation updates the
--                             row in place: the old hash moves to
--                             previous_hash and stays valid until
--                             previous_valid_until (24 h), the ApiKey shape
--                             plus an overlap. A revoked row is never revived;
--                             minting after a revoke inserts a new row.
--                             bound_identity is the identity the token was
--                             first used from ('cluster:<kube-system uid>' or
--                             'container:<agent id>'); an administrator clears
--                             it to re-bind.
--
--   integration_configs       + last_seen_at, agent_state, agent_meta. Agent
--                             liveness is operational state, not an incident
--                             fact: the hot copy lives in Redis and is
--                             persisted here on a state change and at most
--                             every 5 minutes otherwise. NULL for every
--                             connection that is not a cluster agent.
--
-- CHECK constraints and the partial unique index exist only here: `prisma db
-- push` (the integration harness) cannot express them, so the application
-- code never relies on them for correctness, only as a backstop.
--
-- RLS block for the new table is IDENTICAL to 0070's (tenant_id FK to
-- organizations, ENABLE + FORCE ROW LEVEL SECURITY, a tenant_isolation policy,
-- GRANT ... TO landfall_app). Constitution II.

-- ===========================================================================
-- integration_configs: agent liveness
-- ===========================================================================

ALTER TABLE "integration_configs"
  ADD COLUMN "last_seen_at" TIMESTAMPTZ(6),
  ADD COLUMN "agent_state"  TEXT,
  ADD COLUMN "agent_meta"   JSONB;

ALTER TABLE "integration_configs" ADD CONSTRAINT "integration_configs_agent_state_check"
  CHECK ("agent_state" IS NULL OR "agent_state" IN ('never', 'connected', 'degraded', 'unreachable', 'uninstalled', 'revoked'));

-- ===========================================================================
-- integration_agent_tokens
-- ===========================================================================

CREATE TABLE "integration_agent_tokens" (
  "id"                    UUID NOT NULL,
  "tenant_id"             UUID NOT NULL,
  "integration_id"        TEXT NOT NULL,
  "connection_id"         TEXT NOT NULL,
  "token_hash"            TEXT NOT NULL,
  "last_four"             TEXT NOT NULL,
  "previous_hash"         TEXT,
  "previous_valid_until"  TIMESTAMPTZ(6),
  "bound_identity"        TEXT,
  "created_by"            TEXT NOT NULL,
  "created_at"            TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_used_at"          TIMESTAMPTZ(6),
  "revoked_at"            TIMESTAMPTZ(6),

  CONSTRAINT "integration_agent_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "integration_agent_tokens_integration_id_check" CHECK ("integration_id" = 'kubernetes'),
  CONSTRAINT "integration_agent_tokens_bound_identity_check"
    CHECK ("bound_identity" IS NULL OR "bound_identity" ~ '^(cluster|container):.+$'),
  CONSTRAINT "integration_agent_tokens_previous_check"
    CHECK (("previous_hash" IS NULL) = ("previous_valid_until" IS NULL))
);

CREATE UNIQUE INDEX "integration_agent_tokens_token_hash_key" ON "integration_agent_tokens"("token_hash");
CREATE UNIQUE INDEX "integration_agent_tokens_previous_hash_key" ON "integration_agent_tokens"("previous_hash");
CREATE INDEX "integration_agent_tokens_tenant_id_idx" ON "integration_agent_tokens"("tenant_id");
CREATE INDEX "integration_agent_tokens_tenant_connection_idx"
  ON "integration_agent_tokens"("tenant_id", "integration_id", "connection_id");

-- At most one live (unrevoked) token per connection. Partial, so SQL only.
CREATE UNIQUE INDEX "integration_agent_tokens_one_live_per_connection"
  ON "integration_agent_tokens"("tenant_id", "integration_id", "connection_id")
  WHERE "revoked_at" IS NULL;

ALTER TABLE "integration_agent_tokens" ADD CONSTRAINT "integration_agent_tokens_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "integration_agent_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "integration_agent_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "integration_agent_tokens"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON "integration_agent_tokens" TO "landfall_app";

-- ===========================================================================
-- Pre-tenant resolver: agent token hash -> (tenant, integration, connection)
-- ===========================================================================
--
-- The agent presents only its bearer token; the tenant it belongs to is what
-- the token decides, so the lookup necessarily precedes any tenant scope. A
-- revoked token never resolves. During a rotation the previous hash resolves
-- until previous_valid_until. Identifiers only, never row data: the caller
-- re-reads tenant-scoped via withTenant when it needs more. search_path is
-- pinned, as in every resolver.

CREATE OR REPLACE FUNCTION "landfall_resolve_agent_token"(p_token_hash text)
  RETURNS TABLE(tenant_id uuid, integration_id text, connection_id text, token_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT t.tenant_id, t.integration_id, t.connection_id, t.id
    FROM integration_agent_tokens t
   WHERE t.revoked_at IS NULL
     AND (t.token_hash = p_token_hash
          OR (t.previous_hash = p_token_hash AND t.previous_valid_until > now()))
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_agent_token"(text) IS
  'SECURITY DEFINER resolver for the Landfall cluster agent protocol (/agents/v1/*): given the sha256 hash of a per-connection agent token, returns the owning tenant, integration, connection and token row id. A revoked token never resolves; a rotated token''s previous hash resolves until previous_valid_until. Runs as owner (bypasses FORCE RLS) because the token decides the tenant. Exposes identifiers only.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_agent_token"(text) TO "landfall_app";

-- ===========================================================================
-- Cross-tenant discovery for the liveness sweep (sweeps role)
-- ===========================================================================
--
-- The sweep marks a connected agent Unreachable after 90 s without a
-- heartbeat. It has to find the tenants that HAVE a live agent before it can
-- re-enter RLS per tenant (the landfall_list_heartbeat_tenant_ids pattern).
-- Tenant ids only.

CREATE OR REPLACE FUNCTION "landfall_list_cluster_agent_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT c.tenant_id
    FROM integration_configs c
   WHERE c.integration_id = 'kubernetes'
     AND c.agent_state IN ('connected', 'degraded');
$$;

COMMENT ON FUNCTION "landfall_list_cluster_agent_tenant_ids"() IS
  'SECURITY DEFINER tenant discovery for the cluster agent liveness sweep: the tenants with at least one kubernetes connection whose agent is connected or degraded. Tenant ids only; the sweep re-enters RLS per tenant.';

GRANT EXECUTE ON FUNCTION "landfall_list_cluster_agent_tenant_ids"() TO "landfall_app";
