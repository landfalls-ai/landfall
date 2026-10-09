// agent-job-queue.ts: the cluster agent work queue (specs/20261003-020000-k8s-cluster-agent,
// task S6, research R4 as revised by the senior design review S1/M3).
//
// One Redis list per agent connection carries jobs; there is exactly one agent per
// connection, so consumer groups and redelivery would solve a problem this design does not
// have (and must never redeliver a job past its deadline). Every job carries an absolute
// `deadlineAt` the agent honours, and every key a TTL. Lives under `src/kv/` because a list
// is a raw-client operation (`no-raw-redis-outside-kv.spec.ts`); everything else goes
// through the ports.
//
//   agent-jobs:<tenant>:<connection>   the list (LPUSH in, drained oldest first by a poll)
//   agent-job:<jobId>                  the job record, so a result is checked against the
//                                      job's own connection and deadline (TTL past deadline)
//   agent-result:<jobId>               the agent's answer, short TTL, so a caller whose
//                                      subscriber a deploy recycled still finds it
//   agent-result:<jobId> (channel)     published when the answer is stored
//   agent-wake:<tenant>:<connection>   published on enqueue, frees a held poll
//
// N-up safe: a job can be enqueued by core-api or the worker, polled by any trigger-ingest
// replica, and its result awaited by whichever process enqueued it.
import type { Redis } from 'ioredis';
import type { KeyValueStore, PubSub, Unsubscribe } from '@landfall/kv';

/** One read waiting for one cluster agent. */
export interface AgentJob {
  jobId: string;
  tenantId: string;
  connectionId: string;
  /** Opaque per-connection incident reference (never the incident's id). */
  incidentRef?: string;
  operation: string;
  params: Record<string, unknown>;
  /** ISO 8601; after it the agent drops the job and the server answers its result 410. */
  deadlineAt: string;
}

/** How long a stored answer is kept for a caller that missed the publish. */
export const AGENT_RESULT_TTL_MS = 60_000;
/** How long past its deadline a job's record is kept (the 410 needs it to say "too late"). */
export const AGENT_JOB_RECORD_GRACE_MS = 5 * 60_000;
/** A list nobody drains disappears after this, so a removed connection leaves nothing behind. */
export const AGENT_JOB_LIST_TTL_MS = 10 * 60_000;
/** The most jobs one poll takes. */
export const AGENT_JOBS_PER_POLL = 20;

export const agentJobListKey = (tenantId: string, connectionId: string): string => `agent-jobs:${tenantId}:${connectionId}`;
export const agentWakeChannel = (tenantId: string, connectionId: string): string => `agent-wake:${tenantId}:${connectionId}`;
export const agentJobKey = (jobId: string): string => `agent-job:${jobId}`;
export const agentResultKey = (jobId: string): string => `agent-result:${jobId}`;
export const agentResultChannel = (jobId: string): string => `agent-result:${jobId}`;

/** The two list operations the ports do not offer. */
export interface AgentJobListStore {
  push(key: string, value: string, ttlMs: number): Promise<void>;
  /** Removes and returns every element, oldest first. */
  drain(key: string): Promise<string[]>;
}

export class RedisAgentJobListStore implements AgentJobListStore {
  constructor(private readonly client: Redis) {}

  async push(key: string, value: string, ttlMs: number): Promise<void> {
    await this.client.multi().lpush(key, value).pexpire(key, ttlMs).exec();
  }

  async drain(key: string): Promise<string[]> {
    const replies = await this.client.multi().lrange(key, 0, -1).del(key).exec();
    const range = replies?.[0];
    if (!range || range[0]) return [];
    // LPUSH puts the newest at the head; the oldest is last.
    return [...((range[1] as string[]) ?? [])].reverse();
  }
}

/** For `KV_STORE=memory` (tests, a single local process). */
export class InMemoryAgentJobListStore implements AgentJobListStore {
  private readonly lists = new Map<string, { items: string[]; expiresAt: number }>();

  async push(key: string, value: string, ttlMs: number): Promise<void> {
    const now = Date.now();
    const hit = this.lists.get(key);
    const items = hit && hit.expiresAt > now ? hit.items : [];
    items.push(value);
    this.lists.set(key, { items, expiresAt: now + ttlMs });
  }

  async drain(key: string): Promise<string[]> {
    const hit = this.lists.get(key);
    this.lists.delete(key);
    return hit && hit.expiresAt > Date.now() ? hit.items : [];
  }
}

function parseJob(raw: string): AgentJob | undefined {
  try {
    const job = JSON.parse(raw) as AgentJob;
    return typeof job?.jobId === 'string' && typeof job.deadlineAt === 'string' ? job : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The queue itself. The ports (`KeyValueStore`, `PubSub`) carry records, results and
 * wake-ups; only the list goes through {@link AgentJobListStore}.
 */
export class AgentJobQueue {
  constructor(
    private readonly lists: AgentJobListStore,
    private readonly kv: KeyValueStore,
    private readonly pubsub: PubSub,
    private readonly now: () => number = Date.now,
  ) {}

  /** Queue a job for its connection's agent and wake a poll that is holding. */
  async enqueue(job: AgentJob): Promise<void> {
    const deadlineMs = Date.parse(job.deadlineAt);
    const recordTtl = Math.max(1_000, deadlineMs - this.now() + AGENT_JOB_RECORD_GRACE_MS);
    const raw = JSON.stringify(job);
    await this.kv.set(agentJobKey(job.jobId), raw, recordTtl);
    await this.lists.push(agentJobListKey(job.tenantId, job.connectionId), raw, AGENT_JOB_LIST_TTL_MS);
    await this.pubsub.publish(agentWakeChannel(job.tenantId, job.connectionId), job.jobId);
  }

  /** Everything queued for this connection whose deadline has not passed, oldest first. */
  async take(tenantId: string, connectionId: string, max = AGENT_JOBS_PER_POLL): Promise<AgentJob[]> {
    const raw = await this.lists.drain(agentJobListKey(tenantId, connectionId));
    const now = this.now();
    const live = raw
      .map(parseJob)
      .filter((job): job is AgentJob => !!job && job.tenantId === tenantId && job.connectionId === connectionId && Date.parse(job.deadlineAt) > now);
    if (live.length > max) {
      // Put back what this poll does not take, in order, for the next one.
      for (const job of live.slice(max)) {
        await this.lists.push(agentJobListKey(tenantId, connectionId), JSON.stringify(job), AGENT_JOB_LIST_TTL_MS);
      }
    }
    return live.slice(0, max);
  }

  /** The job's record, while it is kept (until a while past its deadline). */
  async job(jobId: string): Promise<AgentJob | undefined> {
    const raw = await this.kv.get(agentJobKey(jobId));
    return raw ? parseJob(raw) : undefined;
  }

  /** Whether an answer is already stored (a repeat post is then a no-op). */
  async hasResult(jobId: string): Promise<boolean> {
    return (await this.kv.get(agentResultKey(jobId))) !== null;
  }

  /** Store an answer under its short-TTL key, then publish that it is there. */
  async storeResult(jobId: string, result: string): Promise<void> {
    await this.kv.set(agentResultKey(jobId), result, AGENT_RESULT_TTL_MS);
    await this.pubsub.publish(agentResultChannel(jobId), '1');
  }

  /**
   * Wait for a job's answer until `deadlineMs` (epoch ms). Subscribes BEFORE reading the
   * key, so an answer stored between the two is not missed; `undefined` on timeout.
   */
  async awaitResult(jobId: string, deadlineMs: number): Promise<string | undefined> {
    let signalled = false;
    let wake: (() => void) | undefined;
    const unsubscribe = await this.pubsub.subscribe(agentResultChannel(jobId), () => {
      signalled = true;
      wake?.();
    });
    try {
      for (;;) {
        signalled = false;
        const stored = await this.kv.get(agentResultKey(jobId));
        if (stored !== null) return stored;
        const remaining = deadlineMs - this.now();
        if (remaining <= 0) return undefined;
        if (signalled) continue;
        let timer: NodeJS.Timeout | undefined;
        await new Promise<void>((resolve) => {
          wake = resolve;
          // Re-read at least every 5 s: a publish lost to a recycled subscriber is still found.
          timer = setTimeout(resolve, Math.min(remaining, 5_000));
        });
        wake = undefined;
        if (timer) clearTimeout(timer);
      }
    } finally {
      await unsubscribe();
    }
  }

  /** Call `handler` whenever a job is queued for this connection. */
  onWake(tenantId: string, connectionId: string, handler: () => void): Promise<Unsubscribe> {
    return this.pubsub.subscribe(agentWakeChannel(tenantId, connectionId), () => handler());
  }
}

/** DI token for the process's one {@link AgentJobQueue}. */
export const AGENT_JOB_QUEUE = Symbol('AGENT_JOB_QUEUE');
