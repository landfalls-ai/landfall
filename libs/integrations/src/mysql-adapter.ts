// mysql-adapter.ts: the `mysql` integration (specs/20261003-030000-mysql-signals).
//
// A MySQL connection is one Landfall MySQL agent, a standalone product installed next to the
// databases it reads (docker run, or its own Helm chart). Like a cluster agent it dials out to
// Landfall and Landfall never reaches the database, so there is nothing to type into the
// wizard but a name: the token is minted per connection by an administrator (the routes under
// `o/:slug/integrations/mysql/connections/:connectionId/agent-token`), the database's password
// stays in the customer's network, and `verify()` READS the agent's liveness, never probes.

import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import { isAcceptableClusterName, type ClusterAgentLivenessReader } from './kubernetes-adapter';

export const MYSQL_INTEGRATION_ID = 'mysql';

function ago(lastSeenAt: string | undefined, nowMs: number): string {
  if (!lastSeenAt) return 'never';
  const seconds = Math.max(0, Math.round((nowMs - Date.parse(lastSeenAt)) / 1000));
  if (seconds < 120) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

const FAILED_DETAIL = {
  never: 'the agent has not reported in yet. Run it with the command shown when the token was minted.',
  unreachable: 'no heartbeat from the agent for over 90 seconds. Check that it is running and can reach Landfall.',
  uninstalled: 'the agent was uninstalled.',
  revoked: 'the agent token was revoked. Mint a new one and restart the agent with it.',
} as const;

export class MysqlIntegrationAdapter implements IntegrationAdapter {
  readonly id = MYSQL_INTEGRATION_ID;
  readonly name = 'MySQL';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/mysql';
  readonly configSchema = {
    fields: [
      {
        key: 'name',
        label: 'Agent name',
        type: 'text' as const,
        required: true,
        help: 'How the room names this agent and its databases, e.g. orders-prod. The agent you run reports in under this connection.',
      },
    ],
  };

  /** @param liveness the platform's reader; without one a stored connection cannot be judged and verify says so. */
  constructor(private readonly liveness?: ClusterAgentLivenessReader) {}

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const name = String(config.name ?? '').trim();
    if (!isAcceptableClusterName(name)) {
      return { ok: false, status: 'failed', detail: 'name must be 1 to 63 letters, digits, spaces, dots, dashes or underscores' };
    }
    if (!ctx.connectionId) {
      return { ok: false, status: 'failed', detail: 'save the connection, mint an agent token and run the agent; it reports in by itself' };
    }
    if (!this.liveness) return { ok: false, status: 'failed', detail: 'agent liveness is not available in this process' };
    const live = await this.liveness(ctx.tenantId, ctx.connectionId);
    const state = live?.state ?? 'never';
    const nowMs = ctx.nowMs ?? Date.now();
    if (state === 'connected' || state === 'degraded') {
      return {
        ok: true,
        status: 'connected',
        detail: `agent heard from ${ago(live?.lastSeenAt, nowMs)}${state === 'degraded' ? `, reporting degraded${live?.reason ? `: ${live.reason}` : ''}` : ''}`,
      };
    }
    return { ok: false, status: 'failed', detail: `MySQL: ${FAILED_DETAIL[state]}` };
  }
}
