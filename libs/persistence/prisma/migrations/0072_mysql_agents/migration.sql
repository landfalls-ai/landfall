-- 0072_mysql_agents (specs/20261003-030000-mysql-signals)
--
-- The Landfall MySQL agent is a second agent product on the same protocol: a `mysql`
-- integration connection is one MySQL agent, with its own per-connection token, exactly as a
-- `kubernetes` connection is one cluster agent. Two definitions from 0071 named Kubernetes
-- only; both now name the agent integrations. Nothing else changes: the token table, the
-- resolver and RLS are integration-neutral already.

ALTER TABLE "integration_agent_tokens" DROP CONSTRAINT "integration_agent_tokens_integration_id_check";
ALTER TABLE "integration_agent_tokens" ADD CONSTRAINT "integration_agent_tokens_integration_id_check"
  CHECK ("integration_id" IN ('kubernetes', 'mysql'));

CREATE OR REPLACE FUNCTION "landfall_list_cluster_agent_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT c.tenant_id
    FROM integration_configs c
   WHERE c.integration_id IN ('kubernetes', 'mysql')
     AND c.agent_state IN ('connected', 'degraded');
$$;

COMMENT ON FUNCTION "landfall_list_cluster_agent_tenant_ids"() IS
  'SECURITY DEFINER tenant discovery for the agent liveness sweep: the tenants with at least one agent connection (kubernetes or mysql) whose agent is connected or degraded. Tenant ids only; the sweep re-enters RLS per tenant.';

GRANT EXECUTE ON FUNCTION "landfall_list_cluster_agent_tenant_ids"() TO "landfall_app";
