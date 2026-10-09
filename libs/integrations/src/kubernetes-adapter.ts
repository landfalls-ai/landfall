// kubernetes-adapter.ts: the `kubernetes` integration (specs/20261003-020000-k8s-cluster-agent,
// tasks S2, contracts/agent-protocol.md).
//
// A Kubernetes connection is a cluster running the Landfall cluster agent. The agent dials
// out to Landfall; Landfall never reaches into the cluster. So there is no credential to
// type into the wizard and nothing to probe: the one field is the cluster's name, the
// agent token is minted per connection by an administrator (the dedicated routes under
// `o/:slug/integrations/kubernetes/connections/:connectionId/agent-token`), and the agent
// reports in by itself once installed.
//
// `verify()` therefore READS the agent's liveness for the stored connection, never probes:
// `runHealthCheck` always calls `verify` (registry.ts), and a probe would have to reach a
// network the agent is the only door into. The reader is injected by the platform
// (core-api reads `integration_configs.agent_state`/`last_seen_at` with Redis on top), so
// this library stays free of any database or cache.

import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export const KUBERNETES_INTEGRATION_ID = 'kubernetes';

/** The six states a cluster connection shows (contracts/agent-protocol.md "States shown in Landfall"). */
export const CLUSTER_AGENT_STATES = ['never', 'connected', 'degraded', 'unreachable', 'uninstalled', 'revoked'] as const;
export type ClusterAgentState = (typeof CLUSTER_AGENT_STATES)[number];

/** What verify reads about one connection's agent. */
export interface ClusterAgentLiveness {
  state: ClusterAgentState;
  /** ISO 8601, absent when the agent has never been heard from. */
  lastSeenAt?: string;
  /** The agent's own short reason when it reports itself degraded. */
  reason?: string;
}

/** Reads a connection's agent liveness; the platform supplies it. */
export type ClusterAgentLivenessReader = (tenantId: string, connectionId: string) => Promise<ClusterAgentLiveness | undefined>;

/** A cluster name as the wizard accepts it: printable, short, no path separators. */
export function isAcceptableClusterName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,62}$/.test(name);
}

function ago(lastSeenAt: string | undefined, nowMs: number): string {
  if (!lastSeenAt) return 'never';
  const seconds = Math.max(0, Math.round((nowMs - Date.parse(lastSeenAt)) / 1000));
  if (seconds < 120) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

const FAILED_DETAIL: Record<Exclude<ClusterAgentState, 'connected' | 'degraded'>, string> = {
  never: 'the agent has not reported in yet. Install it with the command shown when the token was minted.',
  unreachable: 'no heartbeat from the agent for over 90 seconds. Check that its pod is running and can reach Landfall.',
  uninstalled: 'the agent was uninstalled (it deregistered when its Helm release was deleted).',
  revoked: 'the agent token was revoked. Mint a new one and update the cluster.',
};

export class KubernetesIntegrationAdapter implements IntegrationAdapter {
  readonly id = KUBERNETES_INTEGRATION_ID;
  readonly name = 'Kubernetes cluster';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/kubernetes';
  readonly configSchema = {
    fields: [
      {
        key: 'clusterName',
        label: 'Cluster name',
        type: 'text' as const,
        required: true,
        help: 'How the room names this cluster, e.g. prod-eu. The agent you install reports in under this connection.',
      },
    ],
  };

  /** @param liveness the platform's reader; without one a stored connection cannot be judged and verify says so. */
  constructor(private readonly liveness?: ClusterAgentLivenessReader) {}

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const clusterName = String(config.clusterName ?? '').trim();
    if (!isAcceptableClusterName(clusterName)) {
      return { ok: false, status: 'failed', detail: 'clusterName must be 1 to 63 letters, digits, spaces, dots, dashes or underscores' };
    }
    if (!ctx.connectionId) {
      // A pre-save "Test connection": nothing exists to test until an agent reports in.
      return { ok: false, status: 'failed', detail: 'save the connection, mint an agent token and install the agent; it reports in by itself' };
    }
    if (!this.liveness) return { ok: false, status: 'failed', detail: 'agent liveness is not available in this process' };
    const live = await this.liveness(ctx.tenantId, ctx.connectionId);
    const state = live?.state ?? 'never';
    const nowMs = ctx.nowMs ?? Date.now();
    if (state === 'connected') {
      return { ok: true, status: 'connected', detail: `agent heard from ${ago(live?.lastSeenAt, nowMs)}` };
    }
    if (state === 'degraded') {
      return {
        ok: true,
        status: 'connected',
        detail: `agent heard from ${ago(live?.lastSeenAt, nowMs)}, reporting degraded${live?.reason ? `: ${live.reason}` : ''}`,
      };
    }
    return { ok: false, status: 'failed', detail: `Kubernetes: ${FAILED_DETAIL[state]}` };
  }
}
