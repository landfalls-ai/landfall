// agent-liveness.ts: a cluster agent's liveness (specs/20261003-020000-k8s-cluster-agent,
// task S5; senior design review S4).
//
// Liveness is operational state, not an incident fact, so it is not on any timeline. The
// hot copy lives in the key-value store (one record per connection, refreshed by every
// heartbeat); `integration_configs.agent_state` / `last_seen_at` / `agent_meta` are
// persisted on a state change and at most every 5 minutes otherwise, so a heartbeat every
// 30 s is not a Postgres write every 30 s. The six states the Integrations card shows are
// DERIVED from both (`deriveAgentState`), so a page read between persists is still right:
//
//   connected    a heartbeat within 90 s, health ok
//   degraded     a heartbeat within 90 s, health degraded
//   unreachable  no heartbeat for 90 s (the sweep also persists it, and tells admins once)
//   uninstalled  the agent deregistered (its Helm release was deleted)
//   revoked      the connection's token was revoked
//   never        no agent has registered yet
import { Inject, Injectable } from '@nestjs/common';
import { KV_STORE, type KeyValueStore } from '@landfall/kv';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { ClusterAgentLiveness, ClusterAgentState } from '@landfall/integrations';
import { agentScopeKey } from './agent-integrations';

export const AGENT_HEARTBEAT_SECONDS = 30;
export const AGENT_POLL_SECONDS = 25;
/** Three missed heartbeats. */
export const AGENT_UNREACHABLE_AFTER_MS = 90_000;
/** A healthy agent's state is written to Postgres at most this often. */
export const AGENT_PERSIST_EVERY_MS = 5 * 60_000;
const RECORD_TTL_MS = 24 * 60 * 60_000;

/** The hot record, one per connection. */
export interface LivenessRecord {
  state: 'connected' | 'degraded' | 'uninstalled';
  lastSeenAt: string;
  reason?: string;
  /** What each module reported on the last heartbeat: one target per thing it reads (the
   * cluster; each MySQL database). Hot only: it is as fresh as the heartbeat. */
  targets?: AgentTarget[];
  /** When this record was last written to Postgres, and as what. */
  persistedAt?: string;
  persistedState?: ClusterAgentState;
}

/** One target a module heartbeats. */
export interface AgentTarget {
  module: string;
  id: string;
  /** connected | auth-failed | unreachable | degraded */
  state: string;
  reason?: string;
}

/** What `register` stores in `agent_meta` and what the card and the catalog read back. */
export interface AgentMeta {
  agent?: { version?: string; build?: string };
  identity?: { kind?: string; clusterName?: string };
  kubernetes?: { version?: string; nodeCount?: number };
  modules?: Array<{ name: string; operations: string[]; logs: boolean; nodeComponent: boolean }>;
  registeredAt?: string;
}

export const livenessKey = (tenantId: string, integrationId: string, connectionId: string): string =>
  `agent:live:${tenantId}:${agentScopeKey(integrationId, connectionId)}`;

/** The state the card shows, from the persisted row and the hot record. Pure. */
export function deriveAgentState(
  persisted: { agentState: string | null; lastSeenAt: Date | null },
  record: LivenessRecord | undefined,
  nowMs: number,
): ClusterAgentLiveness {
  if (persisted.agentState === 'revoked') return { state: 'revoked', ...seen(persisted.lastSeenAt, record) };
  const live = record?.state ?? persisted.agentState;
  // A token minted after a revoke: whatever was heard before belongs to the old token.
  if (live === 'never') return { state: 'never' };
  if (live === 'uninstalled') return { state: 'uninstalled', ...seen(persisted.lastSeenAt, record) };
  const lastSeen = latest(persisted.lastSeenAt, record?.lastSeenAt);
  if (lastSeen === undefined) return { state: 'never' };
  const lastSeenAt = new Date(lastSeen).toISOString();
  if (nowMs - lastSeen > AGENT_UNREACHABLE_AFTER_MS) return { state: 'unreachable', lastSeenAt };
  if (live === 'degraded') return { state: 'degraded', lastSeenAt, ...(record?.reason ? { reason: record.reason } : {}) };
  return { state: 'connected', lastSeenAt };
}

function latest(a: Date | null, b: string | undefined): number | undefined {
  const values = [a ? a.getTime() : NaN, b ? Date.parse(b) : NaN].filter(Number.isFinite);
  return values.length ? Math.max(...values) : undefined;
}

function seen(a: Date | null, record: LivenessRecord | undefined): { lastSeenAt?: string } {
  const at = latest(a, record?.lastSeenAt);
  return at === undefined ? {} : { lastSeenAt: new Date(at).toISOString() };
}

/** Whether a write to Postgres is due: the state changed, or the last write is 5 minutes old. Pure. */
export function persistDue(record: LivenessRecord | undefined, next: ClusterAgentState, nowMs: number): boolean {
  if (!record?.persistedAt || record.persistedState !== next) return true;
  return nowMs - Date.parse(record.persistedAt) >= AGENT_PERSIST_EVERY_MS;
}

/** One connection's agent, as the admin card and the catalog read it. */
export interface AgentView extends ClusterAgentLiveness {
  connectionId: string;
  meta?: AgentMeta;
  /** From the hot record: absent once the record expired or before the first heartbeat. */
  targets?: AgentTarget[];
}

function asMeta(value: Prisma.JsonValue | null): AgentMeta | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as AgentMeta) : undefined;
}

@Injectable()
export class AgentLivenessStore {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(KV_STORE) private readonly kv: KeyValueStore,
  ) {}

  async record(tenantId: string, integrationId: string, connectionId: string): Promise<LivenessRecord | undefined> {
    const raw = await this.kv.get(livenessKey(tenantId, integrationId, connectionId));
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as LivenessRecord;
    } catch {
      return undefined;
    }
  }

  private async write(tenantId: string, integrationId: string, connectionId: string, record: LivenessRecord): Promise<void> {
    await this.kv.set(livenessKey(tenantId, integrationId, connectionId), JSON.stringify(record), RECORD_TTL_MS);
  }

  /** `register`: the agent is connected now, and what it registered is persisted at once. */
  async registered(tenantId: string, integrationId: string, connectionId: string, meta: AgentMeta, now = new Date()): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.updateMany({
        where: { tenantId, integrationId, connectionId },
        data: { agentState: 'connected', lastSeenAt: now, agentMeta: meta as Prisma.InputJsonValue },
      }),
    );
    await this.write(tenantId, integrationId, connectionId, {
      state: 'connected',
      lastSeenAt: now.toISOString(),
      persistedAt: now.toISOString(),
      persistedState: 'connected',
    });
  }

  /**
   * `heartbeat`: refresh the hot record; persist on a state change or every 5 minutes.
   * Returns the state the heartbeat put the connection in.
   */
  async heartbeat(
    tenantId: string,
    integrationId: string,
    connectionId: string,
    health: { status: 'ok' | 'degraded'; reason?: string },
    nodeCount: number | undefined,
    now = new Date(),
    targets?: AgentTarget[],
  ): Promise<ClusterAgentState> {
    const prior = await this.record(tenantId, integrationId, connectionId);
    const state: 'connected' | 'degraded' = health.status === 'degraded' ? 'degraded' : 'connected';
    const next: LivenessRecord = {
      state,
      lastSeenAt: now.toISOString(),
      ...(state === 'degraded' && health.reason ? { reason: health.reason } : {}),
      ...(targets ? { targets } : prior?.targets ? { targets: prior.targets } : {}),
      ...(prior?.persistedAt ? { persistedAt: prior.persistedAt } : {}),
      ...(prior?.persistedState ? { persistedState: prior.persistedState } : {}),
    };
    if (persistDue(prior, state, now.getTime())) {
      await withTenant(this.prisma, tenantId, async (tx) => {
        const row = await tx.integrationConfig.findFirst({
          where: { tenantId, integrationId, connectionId },
          select: { agentMeta: true },
        });
        const meta = asMeta(row?.agentMeta ?? null) ?? {};
        const merged: AgentMeta =
          nodeCount === undefined ? meta : { ...meta, kubernetes: { ...(meta.kubernetes ?? {}), nodeCount } };
        await tx.integrationConfig.updateMany({
          where: { tenantId, integrationId, connectionId },
          data: { agentState: state, lastSeenAt: now, agentMeta: merged as Prisma.InputJsonValue },
        });
      });
      next.persistedAt = now.toISOString();
      next.persistedState = state;
    }
    await this.write(tenantId, integrationId, connectionId, next);
    return state;
  }

  /** `deregister`: the Helm release was deleted. Persisted at once. */
  async deregistered(tenantId: string, integrationId: string, connectionId: string, now = new Date()): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.updateMany({
        where: { tenantId, integrationId, connectionId },
        data: { agentState: 'uninstalled', lastSeenAt: now },
      }),
    );
    await this.write(tenantId, integrationId, connectionId, {
      state: 'uninstalled',
      lastSeenAt: now.toISOString(),
      persistedAt: now.toISOString(),
      persistedState: 'uninstalled',
    });
  }

  /** The token was revoked (or the connection removed): the card says so, and the hot record goes. */
  async revoked(tenantId: string, integrationId: string, connectionId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.updateMany({
        where: { tenantId, integrationId, connectionId },
        data: { agentState: 'revoked' },
      }),
    );
    await this.kv.del(livenessKey(tenantId, integrationId, connectionId));
  }

  /** A fresh token after a revoke: nothing has registered with it yet. */
  async reset(tenantId: string, integrationId: string, connectionId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.updateMany({
        where: { tenantId, integrationId, connectionId, agentState: 'revoked' },
        data: { agentState: 'never' },
      }),
    );
  }

  /**
   * The sweep's transition: connected/degraded to unreachable, conditional so two sweeps (or
   * a sweep racing a heartbeat that already persisted) move it once. True when this call did.
   */
  async markUnreachable(tenantId: string, integrationId: string, connectionId: string): Promise<boolean> {
    const { count } = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.updateMany({
        where: { tenantId, integrationId, connectionId, agentState: { in: ['connected', 'degraded'] } },
        data: { agentState: 'unreachable' },
      }),
    );
    if (count > 0) {
      const prior = await this.record(tenantId, integrationId, connectionId);
      if (prior) await this.write(tenantId, integrationId, connectionId, { ...prior, persistedState: 'unreachable', persistedAt: new Date().toISOString() });
    }
    return count > 0;
  }

  /** One connection's derived state. */
  async view(tenantId: string, integrationId: string, connectionId: string, nowMs = Date.now()): Promise<AgentView | undefined> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findFirst({
        where: { tenantId, integrationId, connectionId },
        select: { agentState: true, lastSeenAt: true, agentMeta: true },
      }),
    );
    if (!row) return undefined;
    const record = await this.record(tenantId, integrationId, connectionId);
    const derived = deriveAgentState(row, record, nowMs);
    const meta = asMeta(row.agentMeta);
    const targets = derived.state === 'connected' || derived.state === 'degraded' ? record?.targets : undefined;
    return { connectionId, ...derived, ...(meta ? { meta } : {}), ...(targets ? { targets } : {}) };
  }
}
