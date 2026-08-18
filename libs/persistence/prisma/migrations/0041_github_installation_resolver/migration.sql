-- 0041_github_installation_resolver — resolve a GitHub App installation id to
-- its tenant BEFORE a tenant is established (feature 20260818, research D13).
--
-- Fifth call site of the same pre-tenant/RLS problem as 0006 (slug -> id),
-- 0025 (user -> tenant ids), 0026 (org pin facts), and 0031 (invitation token
-- -> tenant). A GitHub App has exactly one webhook URL, platform-wide — unlike
-- PagerDuty/Opsgenie, whose webhook route names the tenant in the URL itself
-- (`/triggers/pagerduty/:slug`), a GitHub webhook delivery carries no tenant
-- identifier except `installation.id` inside its own (signature-verified)
-- payload. `github-webhook.controller.ts` must therefore resolve
-- installation.id -> tenant BEFORE any tenant scope exists — the same
-- chicken-and-egg every resolver in this family exists to solve.
--
-- Under the least-privilege `landfall_app` role (`integration_configs` is
-- FORCE ROW LEVEL SECURITY since 0001/0006/0017), a plain query for "which
-- tenant configured this installationId" matches zero rows by construction.
--
-- Returns identifiers only — (tenant_id, connection_id), never row data —
-- matching the discipline of every resolver in this family: the caller
-- re-reads the connection tenant-scoped via `withTenant`/`ConfigStore`, so
-- everything after this lookup runs under RLS pinned to the right org.
-- `search_path` is pinned to defeat hijacking, as in all four predecessors.
--
-- `installationId` lives inside `integration_configs.non_secrets` (a jsonb
-- column, feature 041) rather than its own column — no shape change to that
-- table, only a function reading it and a partial index scoped to
-- `integration_id = 'github'` so every other provider's rows are untouched
-- and unindexed by this addition.

CREATE OR REPLACE FUNCTION "landfall_resolve_github_installation"(p_installation_id text)
  RETURNS TABLE(tenant_id uuid, connection_id text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT ic.tenant_id, ic.connection_id
    FROM integration_configs ic
   WHERE ic.integration_id = 'github'
     AND ic.non_secrets ->> 'installationId' = p_installation_id
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_github_installation"(text) IS
  'SECURITY DEFINER resolver for the public GitHub App webhook endpoint (one route, platform-wide — no per-tenant URL): given a verified delivery''s installation.id, returns the matching connection''s tenant_id and connection_id. Runs as owner (bypasses FORCE RLS) because the installation id is what decides the tenant, so the lookup necessarily precedes any tenant scope. Exposes identifiers only — the caller re-reads the connection inside withTenant, where RLS is back in force.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_github_installation"(text) TO "landfall_app";

-- Partial functional index: this lookup runs on every webhook delivery, so it
-- should be indexed rather than a sequential scan — but scoped to
-- integration_id = 'github' so no other provider's rows are touched or made
-- to carry index maintenance cost for a column shape only this feature reads
-- this way.
CREATE INDEX IF NOT EXISTS "integration_configs_github_installation_id"
  ON "integration_configs" ((non_secrets ->> 'installationId'))
  WHERE integration_id = 'github';
