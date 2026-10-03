// agent-relay.service.ts: core-api's `AgentRelay` (specs/20261003-020000-k8s-cluster-agent,
// task S6; senior design review M3). The `kubernetes` plugin hands a read to this port
// (`FactoryDeps.agentRelay`); this turns it into a job on the connection's queue and waits
// for the agent's answer. Bound wherever plugins resolve: core-api (the hosted connector,
// the invoke route, widget data) and the background-worker (Beacon). Never the sandbox
// worker, which reads through core-api's widget-data route and holds no queue.
//
// Before anything is queued the involvement rule is applied again (the catalog and the read
// routes refuse first, in words): no incident, or an incident that does not involve this
// cluster (or is resolved), is refused here, so a path that reaches the registry directly
// cannot read a cluster the room did not involve.
import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AgentDescription, AgentRelay, AgentRelayOutcome, AgentRelayRequest, AgentResultWire } from '@landfall/signals';
import { AGENT_JOB_QUEUE, type AgentJobQueue } from '../kv/agent-job-queue';
import { AgentLivenessStore } from './agent-liveness';
import { CLUSTER_INVOLVEMENT, type ClusterInvolvementPort } from './cluster-involvement.reader';
import { AGENT_MODULE, AGENT_NOUN, AGENT_PRODUCT, agentScopeKey, integrationOfModule, isAgentIntegrationId, type AgentIntegrationId } from './agent-integrations';
import { errorMessage } from '../common/error-message';

export const AGENT_RELAY = Symbol('AGENT_RELAY');

/** Extra wait past the job's own deadline, for an answer posted at the last moment. */
const ANSWER_GRACE_MS = 1_000;

/**
 * The opaque reference an agent sees for an incident: a truncated sha256 over the tenant,
 * the connection and the incident, never the incident's id (plan "Offers and matches").
 */
export function incidentRefFor(tenantId: string, connectionId: string, incidentId: string): string {
  return createHash('sha256').update(`landfall-agent|${tenantId}|${connectionId}|${incidentId}`).digest('hex').slice(0, 16);
}

const QUERYABLE = new Set(['connected', 'degraded']);

@Injectable()
export class AgentRelayService implements AgentRelay {
  private readonly logger = new Logger(AgentRelayService.name);
  /** The clock; a spec replaces it. */
  now: () => number = Date.now;

  constructor(
    @Inject(AGENT_JOB_QUEUE) private readonly queue: AgentJobQueue,
    private readonly liveness: AgentLivenessStore,
    @Inject(CLUSTER_INVOLVEMENT) private readonly involvement: ClusterInvolvementPort,
  ) {}

  async invoke(request: AgentRelayRequest): Promise<AgentRelayOutcome> {
    const integrationId: AgentIntegrationId = isAgentIntegrationId(request.integrationId) ? request.integrationId : 'kubernetes';
    const noun = AGENT_NOUN[integrationId];
    const product = AGENT_PRODUCT[integrationId];
    if (!request.incidentId) {
      return {
        ok: false,
        code: 'cluster-not-involved',
        message: `a ${noun} is read only for an incident it is involved in, and this read names no incident`,
      };
    }
    const scope = agentScopeKey(integrationId, request.connectionId);
    const involved = await this.involvement.involved(request.tenantId, request.incidentId);
    if (!involved.has(scope)) {
      return {
        ok: false,
        code: 'cluster-not-involved',
        message: `this ${noun} is not part of this investigation. A person in the room can add it.`,
      };
    }
    const view = await this.liveness.view(request.tenantId, integrationId, request.connectionId, this.now());
    const state = view?.state ?? 'never';
    if (!QUERYABLE.has(state)) {
      return { ok: false, code: 'agent-not-connected', message: `the ${product} is ${state === 'never' ? 'not registered yet' : state}` };
    }

    const jobId = randomUUID();
    const deadlineMs = this.now() + request.timeoutMs;
    try {
      await this.queue.enqueue({
        jobId,
        tenantId: request.tenantId,
        connectionId: scope,
        incidentRef: incidentRefFor(request.tenantId, scope, request.incidentId),
        operation: request.operation,
        params: request.params,
        deadlineAt: new Date(deadlineMs).toISOString(),
      });
    } catch (error) {
      this.logger.warn(`cluster agent job not queued for ${request.connectionId}: ${errorMessage(error)}`);
      return { ok: false, code: 'unavailable', message: `the ${product} queue is unavailable` };
    }
    const raw = await this.queue.awaitResult(jobId, deadlineMs + ANSWER_GRACE_MS);
    if (raw === undefined) {
      return {
        ok: false,
        code: 'timeout',
        message: `the ${product} did not answer within ${Math.round(request.timeoutMs / 1000)} s`,
      };
    }
    try {
      return { ok: true, result: JSON.parse(raw) as AgentResultWire };
    } catch {
      return { ok: false, code: 'unavailable', message: `the ${product} answer could not be read` };
    }
  }

  async describe(tenantId: string, connectionId: string, moduleName = 'kubernetes'): Promise<AgentDescription | undefined> {
    const integrationId = integrationOfModule(moduleName);
    if (!integrationId) return undefined;
    const view = await this.liveness.view(tenantId, integrationId, connectionId, this.now());
    if (!view) return undefined;
    const module = view.meta?.modules?.find((m) => m.name === AGENT_MODULE[integrationId]);
    const targets = view.targets?.filter((t) => t.module === module?.name).map((t) => ({ id: t.id, state: t.state, ...(t.reason ? { reason: t.reason } : {}) }));
    return {
      ...(targets ? { targets } : {}),
      state: view.state,
      operations: module?.operations ?? [],
      logs: module?.logs === true,
      ...(view.meta?.agent?.version ? { agentVersion: view.meta.agent.version } : {}),
      ...(view.meta?.kubernetes?.version ? { kubernetesVersion: view.meta.kubernetes.version } : {}),
    };
  }
}
