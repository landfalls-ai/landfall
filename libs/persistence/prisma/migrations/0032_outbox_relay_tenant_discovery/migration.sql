-- 0032_outbox_relay_tenant_discovery — issue #1303's deep root cause.
--
-- The outbox → NATS relay (`OutboxService.relayPendingEvents`) read pending
-- rows with a bare cross-tenant `SELECT … FROM outbox_events WHERE
-- published_at IS NULL`. `outbox_events` is FORCE ROW LEVEL SECURITY
-- (0001/0006), so under the least-privilege `landfall_app` role with no
-- `app.tenant_id` GUC set that query matches ZERO rows — the relay silently
-- published nothing, every tick, and every NATS consumer (the feature-026
-- chat reactor, the feature-054 org-memory listeners) starved. Local/CI run
-- as superuser on `db push` schemas, so no test ever saw it.
--
-- Same problem class and same fix as 0012's `landfall_list_slo_tenant_ids`
-- and 0027's voice-retention discovery: a background job needs to enumerate
-- WHICH tenants have work before re-entering RLS via `withTenant` for the
-- actual rows. SECURITY DEFINER runs as the table owner (sees past RLS) but
-- exposes only tenant ids, never row data. `search_path` pinned to defeat
-- hijacking, matching the existing resolvers.
CREATE OR REPLACE FUNCTION "landfall_list_pending_outbox_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM outbox_events WHERE published_at IS NULL;
$$;

COMMENT ON FUNCTION "landfall_list_pending_outbox_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for the outbox->NATS relay. Runs as owner (bypasses FORCE RLS) so the app role can enumerate which tenants have unpublished outbox rows before re-entering RLS via withTenant for the actual read+mark. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_pending_outbox_tenant_ids"() TO "landfall_app";
