-- 0049_mcp_grant_resolvers — resolve an `mcp_grants` row BEFORE a tenant is
-- established, for the two remaining pre-tenant call sites PR #2021 left open
-- (its own review, correctly): refresh-token rotation/reuse-detection and
-- direct grant revocation.
--
-- Same shape as every resolver before it (0006 slug->id, 0025 user->tenant
-- ids, 0031 invite token->invitation, 0039 ingest secret->org, ...): the
-- credential presented IS what decides the tenant, so the lookup necessarily
-- precedes any `withTenant` scope. `mcp_grants` is FORCE ROW LEVEL SECURITY
-- (migration 0021) with no permissive fallback for an unset GUC (unlike
-- `mcp_authorization_codes` in the same migration) — a bare read or write
-- against it outside `withTenant` matches ZERO rows under `landfall_app`,
-- silently, not as an error.
--
-- `landfall_resolve_mcp_grant_by_hash` covers BOTH `resolveRefreshToken`
-- lookups (by `refresh_token_hash` for the current token, by
-- `previous_refresh_hash` for reuse detection) in one function — the caller
-- re-reads the full row via `withTenant` once it has `tenant_id`, then
-- distinguishes "current" vs "replayed" itself from fields it already has.
--
-- `landfall_resolve_mcp_grant_tenant` covers `revokeGrant`, which is handed a
-- bare grant id (no hash, no token) by `assistants.controller.ts`'s "connected
-- assistants" disconnect action.
--
-- Both expose `tenant_id` only, matching the discipline of every resolver
-- before them: the caller re-reads tenant-scoped via `withTenant` for anything
-- else it needs. `search_path` is pinned to defeat hijacking, as in all of
-- them.

CREATE OR REPLACE FUNCTION "landfall_resolve_mcp_grant_by_hash"(p_hash text)
  RETURNS TABLE(id uuid, tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT g.id, g.tenant_id
    FROM mcp_grants g
   WHERE (g.refresh_token_hash = p_hash OR g.previous_refresh_hash = p_hash)
     AND g.revoked_at IS NULL
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_mcp_grant_by_hash"(text) IS
  'SECURITY DEFINER resolver for the MCP connector''s refresh-token exchange and reuse detection: given the sha256 hash of a presented refresh token (current or previously-rotated-away-from), returns the owning grant''s id and tenant id. Runs as owner (bypasses FORCE RLS) because the token is what decides the tenant, so the lookup necessarily precedes any tenant scope. Exposes identifiers only — the caller re-reads the grant inside withTenant, where RLS is back in force.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_mcp_grant_by_hash"(text) TO "landfall_app";

CREATE OR REPLACE FUNCTION "landfall_resolve_mcp_grant_tenant"(p_grant_id uuid)
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT g.tenant_id
    FROM mcp_grants g
   WHERE g.id = p_grant_id
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_mcp_grant_tenant"(uuid) IS
  'SECURITY DEFINER resolver for direct MCP grant revocation (McpTokenService.revokeGrant): given a grant id, returns its tenant id. Runs as owner (bypasses FORCE RLS) so the caller can re-enter withTenant for the actual revoking write. Exposes tenant_id only.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_mcp_grant_tenant"(uuid) TO "landfall_app";
