// agent-integrations.ts: the agent products that speak Landfall Agent Protocol v1
// (specs/20261003-020000-k8s-cluster-agent, specs/20261003-030000-mysql-signals).
//
// Each is its own installable project with its own Landfall integration, connection and
// token: a `kubernetes` connection is one cluster agent, a `mysql` connection one MySQL agent.
// They share every server path here (the token guard, liveness, the job queue, the relay, the
// involvement rule, the sweep), which reads the integration from the token's row.
import { AGENT_INTEGRATION_IDS, agentScopeKey, isAgentIntegrationId, type AgentIntegrationId } from '@landfall/contracts';
import { KUBERNETES_OPERATION_IDS, MYSQL_OPERATION_IDS } from '@landfall/signals';

export { AGENT_INTEGRATION_IDS, agentScopeKey, isAgentIntegrationId, type AgentIntegrationId };

/** The one module an agent of each integration registers. */
export const AGENT_MODULE: Record<AgentIntegrationId, string> = { kubernetes: 'kubernetes', mysql: 'mysql' };

/** The server's own closed operation list per integration: a registration cannot widen it. */
export const AGENT_OPERATION_IDS: Record<AgentIntegrationId, ReadonlySet<string>> = {
  kubernetes: KUBERNETES_OPERATION_IDS,
  mysql: MYSQL_OPERATION_IDS,
};

/** How copy names what one connection reads ("this cluster", "this database"). */
export const AGENT_NOUN: Record<AgentIntegrationId, string> = { kubernetes: 'cluster', mysql: 'database' };

/** How copy names the agent product ("the cluster agent", "the MySQL agent"). */
export const AGENT_PRODUCT: Record<AgentIntegrationId, string> = { kubernetes: 'cluster agent', mysql: 'MySQL agent' };

/** The integration whose module this is, if any. */
export function integrationOfModule(module: string): AgentIntegrationId | undefined {
  return AGENT_INTEGRATION_IDS.find((id) => AGENT_MODULE[id] === module);
}
