// cluster-agent-sweep.job.ts: marks a silent cluster agent Unreachable
// (specs/20261003-020000-k8s-cluster-agent, task S5; FR-005, SC-002).
//
// Every 30 s, in the `sweeps` role (today the background-worker), under the registry's
// distributed lock: (1) `landfall_list_cluster_agent_tenant_ids()` finds the tenants with
// an agent persisted as connected or degraded (cross-tenant, SECURITY DEFINER, tolerant of
// a `db push` schema); (2) per tenant, re-enter RLS and derive each such connection's state
// from its row and its hot record; (3) one that has gone 90 s without a heartbeat is moved
// to `unreachable` by a conditional update, and only the sweep that moved it emails the
// organization's owners and admins, once per transition (the shared notifier).
//
// The card itself never waits for this: the state it shows is derived on read, so it says
// Unreachable at 90 s even between sweeps. The sweep is what persists it and tells people.
import { Injectable, Logger } from '@nestjs/common';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PrismaService, isUndefinedFunction, withTenant } from '@landfall/persistence';
import { IntegrationStaleNotifier } from '../integrations/integration-stale-notifier';
import { AGENT_INTEGRATION_IDS, AGENT_PRODUCT, isAgentIntegrationId } from './agent-integrations';
import { AgentLivenessStore } from './agent-liveness';
import { errorMessage } from '../common/error-message';

export const CLUSTER_AGENT_SWEEP_CRON = '*/30 * * * * *';

@ScheduledJobProvider()
@Injectable()
export class ClusterAgentSweepJob implements ScheduledJob {
  readonly name = 'cluster-agent-liveness';
  readonly cron = CLUSTER_AGENT_SWEEP_CRON;
  readonly ownedBy = 'sweeps' as const;

  private readonly logger = new Logger(ClusterAgentSweepJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly liveness: AgentLivenessStore,
    private readonly notifier: IntegrationStaleNotifier,
  ) {}

  async run(): Promise<void> {
    for (const tenantId of await this.tenants()) {
      try {
        await this.processTenant(tenantId);
      } catch (error) {
        // One tenant's failure does not stop the others; the next tick retries it.
        this.logger.warn(`cluster agent sweep: tenant ${tenantId} failed: ${errorMessage(error)}`);
      }
    }
  }

  private async tenants(): Promise<string[]> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`SELECT tenant_id FROM landfall_list_cluster_agent_tenant_ids()`;
      return rows.map((r) => r.tenant_id);
    } catch (error) {
      if (!isUndefinedFunction(error)) throw error;
      // A `db push` schema (local, CI): superuser, so the direct read is correct there.
      const rows = await this.prisma.integrationConfig.findMany({
        where: { integrationId: { in: [...AGENT_INTEGRATION_IDS] }, agentState: { in: ['connected', 'degraded'] } },
        select: { tenantId: true },
        distinct: ['tenantId'],
      });
      return rows.map((r) => r.tenantId);
    }
  }

  /** Public for tests. Returns the connection ids this pass moved to unreachable. */
  async processTenant(tenantId: string, nowMs = Date.now()): Promise<string[]> {
    const { org, rows } = await withTenant(this.prisma, tenantId, async (tx) => ({
      org: await tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }),
      rows: await tx.integrationConfig.findMany({
        where: { tenantId, integrationId: { in: [...AGENT_INTEGRATION_IDS] }, agentState: { in: ['connected', 'degraded'] } },
        select: { integrationId: true, connectionId: true, label: true },
      }),
    }));
    const moved: string[] = [];
    for (const row of rows) {
      if (!isAgentIntegrationId(row.integrationId)) continue;
      const integrationId = row.integrationId;
      const view = await this.liveness.view(tenantId, integrationId, row.connectionId, nowMs);
      if (view?.state !== 'unreachable') continue;
      if (!(await this.liveness.markUnreachable(tenantId, integrationId, row.connectionId))) continue;
      moved.push(row.connectionId);
      if (org) {
        await this.notifier.notify({
          slug: org.slug,
          tenantId,
          integrationId,
          connectionId: row.connectionId,
          providerName: integrationId === 'mysql' ? 'MySQL' : 'Kubernetes cluster',
          connectionName: row.label ?? row.connectionId,
          detail: `no heartbeat from the ${AGENT_PRODUCT[integrationId]} since ${view.lastSeenAt ?? 'it registered'}. Check that it is running and can reach Landfall.`,
        });
      }
    }
    return moved;
  }
}
