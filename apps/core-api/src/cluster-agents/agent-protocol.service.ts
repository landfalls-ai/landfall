// agent-protocol.service.ts: Landfall Agent Protocol v1, server side
// (contracts/agent-protocol.md; task S4). Every method runs for an already-authenticated
// agent (`AgentTokenGuard`): the principal's tenant, connection and token row.
//
//   register     binds the token to the agent's identity on first use (409 when it is bound
//                to another), refuses an agent below the minimum version (426), stores what
//                the agent offers, marks the connection connected.
//   heartbeat    refreshes liveness (Redis every time, Postgres on a change or every 5 min).
//   poll         hands over queued jobs, holding up to 25 s for one to arrive.
//   matches      milestone 2. Offers are not built yet, so nothing was offered and every
//                match is refused `not-offered` (the contract's own rule).
//   results      stores an answer for a job of THIS connection before its deadline (410 after).
//   deregister   the Helm release was deleted: the connection shows Uninstalled.
//
// The calls the protocol makes before `register` (a heartbeat or poll from an agent whose
// token was never bound, or was re-bound by an administrator) answer 409 `not-registered`,
// which the agent treats like any 409: it registers again.
import { ConflictException, GoneException, HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { AGENT_JOB_QUEUE, type AgentJob, type AgentJobQueue } from '../kv/agent-job-queue';
import { AGENT_HEARTBEAT_SECONDS, AGENT_POLL_SECONDS, AgentLivenessStore, type AgentMeta, type AgentTarget } from './agent-liveness';
import type { AgentPrincipal } from './agent-token.guard';
import { AGENT_MODULE, AGENT_OPERATION_IDS, AGENT_PRODUCT, agentScopeKey } from './agent-integrations';
import {
  MIN_AGENT_VERSION,
  versionBelow,
  type DeregisterBody,
  type HeartbeatBody,
  type MatchesBody,
  type PollBody,
  type RegisterBody,
  type ResultBody,
} from './agent-protocol.schemas';
import { errorMessage } from '../common/error-message';

export interface RegisterResponse {
  connectionId: string;
  heartbeatSeconds: number;
  pollSeconds: number;
  minAgentVersion: string;
  config: Record<string, unknown>;
}

export interface PollResponse {
  offerVersion: number;
  offersFull: boolean;
  offers: Array<{ incidentRef: string; hints: Array<{ kind: string; value: string }> }>;
  withdrawn: string[];
  jobs: Array<{ jobId: string; incidentRef?: string; operation: string; params: Record<string, unknown>; deadlineAt: string }>;
}

/** Milestone 1 has no offers: every agent is told version 0 and an empty set. */
export const OFFER_VERSION = 0;
/** The config the server hands an agent; versioned so a change can be noticed. */
export const AGENT_CONFIG_VERSION = 1;

/** What a held poll can be told to stop waiting for (the client went away). */
export interface PollAbort {
  readonly aborted: boolean;
  onAbort(handler: () => void): void;
}

function boundIdentityOf(identity: RegisterBody['identity']): string {
  return identity.kind === 'cluster' ? `cluster:${identity.clusterUid}` : `container:${identity.agentId}`;
}

function shortBound(bound: string): string {
  return bound.slice(bound.indexOf(':') + 1, bound.indexOf(':') + 9);
}

@Injectable()
export class AgentProtocolService {
  private readonly logger = new Logger(AgentProtocolService.name);
  /** How long a poll holds when nothing is queued. A spec shortens it. */
  pollHoldMs = AGENT_POLL_SECONDS * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly liveness: AgentLivenessStore,
    @Inject(AGENT_JOB_QUEUE) private readonly queue: AgentJobQueue,
  ) {}

  async register(agent: AgentPrincipal, body: RegisterBody, now = new Date()): Promise<RegisterResponse> {
    if (versionBelow(body.agent.version, MIN_AGENT_VERSION)) {
      // 426 Upgrade Required (Nest's HttpStatus enum has no member for it).
      throw new HttpException({ error: 'agent-too-old', minAgentVersion: MIN_AGENT_VERSION }, 426);
    }
    const identity = boundIdentityOf(body.identity);
    const bound = await withTenant(this.prisma, agent.tenantId, async (tx) => {
      // Bind on first use; conditional, so two first registrations race to one winner.
      await tx.integrationAgentToken.updateMany({
        where: { id: agent.tokenId, tenantId: agent.tenantId, boundIdentity: null },
        data: { boundIdentity: identity },
      });
      const row = await tx.integrationAgentToken.findFirst({
        where: { id: agent.tokenId, tenantId: agent.tenantId },
        select: { boundIdentity: true },
      });
      if (row?.boundIdentity === identity) {
        await tx.integrationAgentToken.update({ where: { id: agent.tokenId }, data: { lastUsedAt: now } });
      }
      return row?.boundIdentity ?? null;
    });
    if (bound !== identity) {
      throw new ConflictException({ error: 'bound-elsewhere', boundTo: bound ? shortBound(bound) : '' });
    }

    const meta: AgentMeta = {
      agent: { version: body.agent.version, ...(body.agent.build ? { build: body.agent.build } : {}) },
      identity: { kind: body.identity.kind, ...(body.identity.clusterName ? { clusterName: body.identity.clusterName } : {}) },
      kubernetes: {
        ...(body.kubernetes?.version ? { version: body.kubernetes.version } : {}),
        ...(body.kubernetes?.nodeCount !== undefined ? { nodeCount: body.kubernetes.nodeCount } : {}),
      },
      // Only the integration's own module, and only operation ids from the server's own closed
      // list for it, are kept: a registration cannot widen what the catalog will advertise,
      // and a MySQL agent's token cannot register a Kubernetes module (or the reverse).
      modules: body.modules
        .filter((m) => m.name === AGENT_MODULE[agent.integrationId])
        .map((m) => ({
          name: m.name,
          operations: m.capabilities.operations.map((o) => o.id).filter((id) => AGENT_OPERATION_IDS[agent.integrationId].has(id)),
          logs: m.capabilities.logs === true,
          nodeComponent: m.capabilities.nodeComponent === true,
        })),
      registeredAt: now.toISOString(),
    };
    await this.liveness.registered(agent.tenantId, agent.integrationId, agent.connectionId, meta, now);
    return {
      connectionId: agent.connectionId,
      heartbeatSeconds: AGENT_HEARTBEAT_SECONDS,
      pollSeconds: AGENT_POLL_SECONDS,
      minAgentVersion: MIN_AGENT_VERSION,
      config: {},
    };
  }

  async heartbeat(agent: AgentPrincipal, body: HeartbeatBody, now = new Date()): Promise<{ configVersion: number }> {
    await this.assertRegistered(agent);
    const module = AGENT_MODULE[agent.integrationId];
    const targets: AgentTarget[] = (body.modules ?? [])
      .filter((m) => m.name === module)
      .flatMap((m) => m.targets.map((t) => ({ module: m.name, id: t.id, state: t.state, ...(t.reason ? { reason: t.reason } : {}) })));
    await this.liveness.heartbeat(
      agent.tenantId,
      agent.integrationId,
      agent.connectionId,
      { status: body.health.status, ...(body.health.reason ? { reason: body.health.reason } : {}) },
      body.kubernetes?.nodeCount,
      now,
      body.modules ? targets : undefined,
    );
    return { configVersion: AGENT_CONFIG_VERSION };
  }

  async poll(agent: AgentPrincipal, body: PollBody, abort: PollAbort): Promise<PollResponse> {
    await this.assertRegistered(agent);
    const answer = (jobs: AgentJob[]): PollResponse => ({
      offerVersion: OFFER_VERSION,
      // An agent holding a version this server never issued replaces its whole (empty) set.
      offersFull: body.offerVersion !== OFFER_VERSION,
      offers: [],
      withdrawn: [],
      jobs: jobs.map((j) => ({
        jobId: j.jobId,
        ...(j.incidentRef ? { incidentRef: j.incidentRef } : {}),
        operation: j.operation,
        params: j.params,
        deadlineAt: j.deadlineAt,
      })),
    });

    let wake: () => void = () => undefined;
    let woken = false;
    const unsubscribe = await this.queue.onWake(agent.tenantId, agentScopeKey(agent.integrationId, agent.connectionId), () => {
      woken = true;
      wake();
    });
    try {
      const deadline = Date.now() + this.pollHoldMs;
      for (;;) {
        if (abort.aborted) return answer([]);
        woken = false;
        const jobs = await this.queue.take(agent.tenantId, agentScopeKey(agent.integrationId, agent.connectionId));
        if (jobs.length > 0) return answer(jobs);
        const remaining = deadline - Date.now();
        if (remaining <= 0) return answer([]);
        if (woken) continue;
        let timer: NodeJS.Timeout | undefined;
        await new Promise<void>((resolve) => {
          wake = resolve;
          abort.onAbort(resolve);
          // Re-check at least every 5 s, in case a wake-up was lost.
          timer = setTimeout(resolve, Math.min(remaining, 5_000));
        });
        wake = () => undefined;
        if (timer) clearTimeout(timer);
      }
    } finally {
      await unsubscribe().catch((e: unknown) => this.logger.debug(`poll unsubscribe failed: ${errorMessage(e)}`));
    }
  }

  matches(agent: AgentPrincipal, body: MatchesBody): { accepted: number[]; refused: Array<{ index: number; reason: string }> } {
    // Offers arrive in milestone 2. Until then nothing was offered, so nothing can match.
    if (body.matches.length > 0) {
      this.logger.log(`${AGENT_PRODUCT[agent.integrationId]} ${agent.connectionId} reported ${body.matches.length} match(es) for an offer never made; refused`);
    }
    return { accepted: [], refused: body.matches.map((_, index) => ({ index, reason: 'not-offered' })) };
  }

  async result(agent: AgentPrincipal, jobId: string, body: ResultBody, now = Date.now()): Promise<{ ok: true }> {
    const job = await this.queue.job(jobId);
    // An unknown job, another connection's job and a late answer are the same answer: gone.
    if (!job || job.tenantId !== agent.tenantId || job.connectionId !== agentScopeKey(agent.integrationId, agent.connectionId) || Date.parse(job.deadlineAt) <= now) {
      throw new GoneException({ error: 'gone' });
    }
    if (await this.queue.hasResult(jobId)) return { ok: true };
    await this.queue.storeResult(jobId, JSON.stringify(body));
    return { ok: true };
  }

  async deregister(agent: AgentPrincipal, body: DeregisterBody): Promise<{ ok: true }> {
    this.logger.log(`${AGENT_PRODUCT[agent.integrationId]} ${agent.connectionId} deregistered (${body.reason ?? 'no reason'})`);
    await this.liveness.deregistered(agent.tenantId, agent.integrationId, agent.connectionId);
    return { ok: true };
  }

  /**
   * A heartbeat or poll must follow a register: from a token that is not bound yet (or was
   * re-bound by an administrator), or after the agent deregistered, it is 409 not-registered,
   * and the agent registers again. A deregister is therefore final (a straggling heartbeat
   * from the pod being deleted cannot flip the card back to Connected), and a register after
   * it is a fresh install. 401 stays reserved for a bad token.
   */
  private async assertRegistered(agent: AgentPrincipal): Promise<void> {
    const row = await withTenant(this.prisma, agent.tenantId, (tx) =>
      tx.integrationAgentToken.findFirst({ where: { id: agent.tokenId, tenantId: agent.tenantId }, select: { boundIdentity: true } }),
    );
    if (!row?.boundIdentity) throw new ConflictException({ error: 'not-registered' });
    const live = await this.liveness.record(agent.tenantId, agent.integrationId, agent.connectionId);
    if (live?.state === 'uninstalled') throw new ConflictException({ error: 'not-registered' });
  }
}
