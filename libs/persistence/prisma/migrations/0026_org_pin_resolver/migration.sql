-- 0026_org_pin_resolver — the facts `assertOrgPin` needs, resolvable before a
-- tenant is established.
--
-- Third and last call site of the same pre-tenant/RLS problem as 0006 (slug ->
-- id) and 0025 (user -> tenant ids). `SessionAuthGuard.assertPin` validates that
-- a tenant-PINNED session is being used on its own organization, and that the
-- organization's `session_generation` has not moved (org-wide revocation,
-- feature 043 FR-044). To do that it must read `organizations` — by slug for a
-- `/o/:slug` route, or by id otherwise — and it must do so BEFORE the request
-- has any tenant scope, since deciding the tenant is the whole point.
--
-- Under the least-privilege `landfall_app` role both of those reads are RLS
-- default-denied, so `routeTenantId` came back undefined and EVERY pinned
-- session was refused with "a tenant-pinned session was presented on a request
-- whose organization could not be resolved".
--
-- This stayed invisible while sessions were rarely pinned: `assertPin` returns
-- immediately for an unpinned session, so the dead read was never reached.
-- Sign-in now pins to the caller's sole organization (so that signing in can
-- put you IN it rather than asking which one you meant), which put this on the
-- path of essentially every authenticated request.
--
-- Returns the two auth-control values only — never tenant row data — matching
-- the discipline of the two existing resolvers. `search_path` is pinned to
-- defeat hijacking, as in both of those.

CREATE OR REPLACE FUNCTION "landfall_resolve_org_pin"(p_slug citext, p_tenant_id uuid)
  RETURNS TABLE(id uuid, session_generation integer)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT o.id, o.session_generation
    FROM organizations o
   WHERE (p_slug IS NOT NULL AND o.slug = p_slug)
      OR (p_slug IS NULL AND p_tenant_id IS NOT NULL AND o.id = p_tenant_id)
   LIMIT 1;
$$;

COMMENT ON FUNCTION "landfall_resolve_org_pin"(citext, uuid) IS
  'SECURITY DEFINER resolver for SessionAuthGuard.assertPin: given a route slug (preferred) or a pinned tenant id, returns that organization''s id and current session_generation. Runs as owner (bypasses FORCE RLS) because pin validation necessarily happens before any tenant scope exists. Exposes only the two auth-control values, never tenant row data.';

GRANT EXECUTE ON FUNCTION "landfall_resolve_org_pin"(citext, uuid) TO "landfall_app";
