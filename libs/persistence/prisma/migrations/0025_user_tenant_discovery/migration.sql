-- 0025_user_tenant_discovery — "which organizations does this user belong to?",
-- answerable before any tenant is established.
--
-- Same class of bug as 0012_slo_tenant_discovery, and the same fix. A user's
-- memberships span tenants by definition, but `memberships` is
-- FORCE ROW LEVEL SECURITY like every other tenant table, so a bare
-- cross-tenant SELECT under the least-privilege `landfall_app` role returns
-- ZERO rows rather than all of them — and a single statement cannot set the
-- per-transaction `app.tenant_id` GUC to many tenants at once, so there is no
-- `withTenant` formulation that would work either.
--
-- `OrganizationsService.listForUser` is the caller. Its own doc comment has
-- flagged this since it was written: "when the app switches to the
-- least-privilege `landfall_app` role this must move to a SECURITY DEFINER
-- function (mirroring `landfall_resolve_tenant_by_slug`, migration 0006)".
-- `dev` made that switch, so the read silently returned nothing: a signed-in
-- person appeared to belong to no organization at all.
--
-- This matters more than it used to. Sign-in no longer asks which organization
-- you are entering — it puts you in the one you belong to — so this lookup is
-- now on the critical path of every login, not just a picker nobody saw.
--
-- Mirrors the established discipline exactly: expose ONLY tenant ids, never row
-- data, so the function cannot be used to exfiltrate another tenant's rows. The
-- caller re-enters RLS via `withTenant` for each id to read anything real.
-- `search_path` is pinned to defeat hijacking, matching both prior resolvers.

CREATE OR REPLACE FUNCTION "landfall_list_user_tenant_ids"(p_user_id uuid)
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT m.tenant_id
    FROM memberships m
   WHERE m.user_id = p_user_id
     AND m.status = 'active';
$$;

COMMENT ON FUNCTION "landfall_list_user_tenant_ids"(uuid) IS
  'SECURITY DEFINER tenant-id discovery for "which organizations does this user belong to". Runs as owner (bypasses FORCE RLS) so the app role can enumerate a user''s active memberships across tenants before re-entering RLS via withTenant for the actual per-tenant read. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_user_tenant_ids"(uuid) TO "landfall_app";
