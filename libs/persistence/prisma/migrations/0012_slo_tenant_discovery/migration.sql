-- Feature 032 follow-up fix (PR #114 review): SloEvaluatorService.evaluateAll()
-- needs to discover which tenants have SLO Definitions on every scheduled tick,
-- but `slo_definitions` is FORCE ROW LEVEL SECURITY like every other tenant
-- table -- a bare cross-tenant SELECT under the least-privilege `landfall_app`
-- role (production's DATABASE_URL role, see 0006_app_role) returns zero rows,
-- not all rows. The evaluator was silently no-oping in production as a result.
--
-- This mirrors 0006_app_role's `landfall_resolve_tenant_by_slug` pattern
-- exactly: a narrowly-scoped SECURITY DEFINER function that exposes ONLY
-- tenant ids (never SLO row data), so the background evaluator can enumerate
-- tenants to loop over, then re-enter RLS via `withTenant` for the actual
-- per-tenant read. `search_path` is pinned to defeat hijacking, matching the
-- existing resolver.
CREATE OR REPLACE FUNCTION "landfall_list_slo_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM slo_definitions;
$$;

COMMENT ON FUNCTION "landfall_list_slo_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for the SLO evaluator background job. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have SLO Definitions before re-entering RLS via withTenant for the actual read. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_slo_tenant_ids"() TO "landfall_app";
