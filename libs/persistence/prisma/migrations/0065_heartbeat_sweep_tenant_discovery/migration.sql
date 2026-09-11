-- 0065_heartbeat_sweep_tenant_discovery — specs/067-heartbeat-sweep (epic #199, story #226).
--
-- Reads the `heartbeats` table introduced by sibling story #224's migration 0064 — added by THIS
-- feature's own migration since this feature adds no new table of its own (function-only).
--
-- `background-worker` connects as `landfall_app` with RLS FORCED and no `app.tenant_id` set, so a
-- bare SELECT against `heartbeats` returns zero rows for every tenant, always — the identical
-- pre-tenant chicken-and-egg problem `landfall_list_vendor_status_watch_tenant_ids()` (migration
-- 0061) already solves. Same shape, scoped to heartbeats.

CREATE OR REPLACE FUNCTION "landfall_list_heartbeat_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM heartbeats;
$$;

COMMENT ON FUNCTION "landfall_list_heartbeat_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for HeartbeatSweepJob. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have a registered heartbeat before re-entering RLS via withTenant for the actual evaluate/ingest work. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_heartbeat_tenant_ids"() TO "landfall_app";
