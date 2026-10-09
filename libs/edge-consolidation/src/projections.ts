// projections.ts — PURE folds over the incident timeline (feature 006). Presence,
// the "who is doing what" activity summary, and a member's own sub-tab trail are
// all derived from the edge.* events — no mutable store, fully reconstructable
// (Constitution IV). Jest-testable in-process (the merge gate).

import {
  DEFAULT_STALE_MS,
  EDGE_EVENT_TYPES,
  type ActivitySummaryItem,
  type EdgeTimelineEvent,
  type PresenceEntry,
  type PresenceStatus,
} from './types';

function ts(e: EdgeTimelineEvent): number {
  const at = e.payload?.at;
  if (typeof at === 'string') { const t = Date.parse(at); if (!Number.isNaN(t)) return t; }
  if (typeof e.occurredAt === 'string') { const t = Date.parse(e.occurredAt); if (!Number.isNaN(t)) return t; }
  return 0;
}

function key(p: Record<string, unknown>): string {
  return `${String(p.humanActorId ?? '')}::${String(p.agentInstanceId ?? '')}`;
}

const ACTIVITY_TYPES: ReadonlySet<string> = new Set([
  EDGE_EVENT_TYPES.finding, EDGE_EVENT_TYPES.query, EDGE_EVENT_TYPES.hypothesis,
  EDGE_EVENT_TYPES.actionProposed, EDGE_EVENT_TYPES.heartbeat,
  // Landfall Edge (T068/T069, FR-008): an automatically-captured step is
  // activity too. Left out, an investigator whose agent is working steadily
  // through the Default tier — and therefore emitting captures rather than
  // heartbeats — would read as `away` in the room while actively investigating.
  EDGE_EVENT_TYPES.captureSummarized,
]);

/**
 * Current presence roster. A participant is `present` until they leave or fall
 * silent longer than `staleMs` (→ `away`). Any edge.* event with their actor
 * fields counts as activity (a heartbeat or a contribution).
 */
export function projectPresence(events: EdgeTimelineEvent[], nowMs: number, staleMs = DEFAULT_STALE_MS): PresenceEntry[] {
  const map = new Map<string, PresenceEntry>();
  for (const e of events) {
    if (!e.type.startsWith('edge.')) continue;
    const p = e.payload ?? {};
    const human = String(p.humanActorId ?? '');
    const agent = String(p.agentInstanceId ?? '');
    if (!human || !agent) continue;
    const k = key(p);
    const at = ts(e);
    const cur = map.get(k);
    // feature 024: name + kind travel on the payload; carry forward first-seen.
    const dn = typeof p.displayName === 'string' && p.displayName ? (p.displayName as string) : undefined;
    const kd = p.kind as PresenceEntry['kind'] | undefined;
    if (e.type === EDGE_EVENT_TYPES.joined) {
      map.set(k, { humanActorId: human, agentInstanceId: agent, edgeAgentLabel: p.edgeAgentLabel as string | undefined, displayName: dn, kind: kd, joinedAt: at, lastActiveAt: at, status: 'present' });
    } else if (e.type === EDGE_EVENT_TYPES.left) {
      if (cur) { cur.lastActiveAt = Math.max(cur.lastActiveAt, at); cur.status = 'left'; }
      else map.set(k, { humanActorId: human, agentInstanceId: agent, edgeAgentLabel: p.edgeAgentLabel as string | undefined, displayName: dn, kind: kd, joinedAt: at, lastActiveAt: at, status: 'left' });
    } else {
      // any other edge.* event is activity
      if (cur) {
        if (cur.status !== 'left') cur.status = 'present';
        cur.lastActiveAt = Math.max(cur.lastActiveAt, at);
        if (!cur.edgeAgentLabel && p.edgeAgentLabel) cur.edgeAgentLabel = p.edgeAgentLabel as string;
        if (!cur.displayName && dn) cur.displayName = dn;
        if (!cur.kind && kd) cur.kind = kd;
      } else {
        map.set(k, { humanActorId: human, agentInstanceId: agent, edgeAgentLabel: p.edgeAgentLabel as string | undefined, displayName: dn, kind: kd, joinedAt: at, lastActiveAt: at, status: 'present' });
      }
    }
  }
  // apply staleness: present but silent beyond the window → away
  for (const entry of map.values()) {
    if (entry.status === 'present' && nowMs - entry.lastActiveAt > staleMs) {
      entry.status = 'away' as PresenceStatus;
    }
  }
  return [...map.values()];
}

/** Feature 116: exported so `EdgeService.contribute()` can derive the same
 * "doing" text for the LIVE presence store that this fold has always derived
 * for the durable one — one description function, not two that can drift. */
export function describe(type: string, p: Record<string, unknown>): string {
  switch (type) {
    case EDGE_EVENT_TYPES.query: return `querying ${String(p.source ?? '')}/${String(p.operation ?? '')} · ${String(p.resource ?? '')}`;
    case EDGE_EVENT_TYPES.finding: return `finding: ${String(p.text ?? '')}`;
    case EDGE_EVENT_TYPES.hypothesis: return `hypothesis: ${String(p.statement ?? '')}`;
    case EDGE_EVENT_TYPES.actionProposed: return `proposed: ${String(p.description ?? '')}`;
    case EDGE_EVENT_TYPES.heartbeat: return String(p.doing ?? 'active');
    // The summary IS the description — FR-011's whole point is that a capture
    // arrives already readable, so there is nothing to reword here.
    case EDGE_EVENT_TYPES.captureSummarized: return String(p.summary ?? 'investigating');
    default: return 'active';
  }
}

/**
 * The live "who is doing what" summary: the most recent meaningful action per
 * participant who is not `left`. Ordered by most-recent-first.
 */
export function projectActivitySummary(events: EdgeTimelineEvent[], nowMs: number, staleMs = DEFAULT_STALE_MS): ActivitySummaryItem[] {
  const presence = new Map(projectPresence(events, nowMs, staleMs).map((e) => [key({ humanActorId: e.humanActorId, agentInstanceId: e.agentInstanceId }), e]));
  const latest = new Map<string, ActivitySummaryItem>();
  for (const e of events) {
    if (!ACTIVITY_TYPES.has(e.type)) continue;
    const p = e.payload ?? {};
    const human = String(p.humanActorId ?? '');
    const agent = String(p.agentInstanceId ?? '');
    if (!human || !agent) continue;
    const k = key(p);
    const at = ts(e);
    const prev = latest.get(k);
    if (!prev || at >= prev.at) {
      latest.set(k, {
        humanActorId: human,
        agentInstanceId: agent,
        edgeAgentLabel: p.edgeAgentLabel as string | undefined,
        displayName: (typeof p.displayName === 'string' && p.displayName ? p.displayName : prev?.displayName) as string | undefined,
        kind: (p.kind ?? prev?.kind) as ActivitySummaryItem['kind'] | undefined,
        doing: describe(e.type, p),
        at,
      });
    }
  }
  return [...latest.entries()]
    .filter(([k]) => presence.get(k)?.status !== 'left')
    .map(([, v]) => v)
    .sort((a, b) => b.at - a.at);
}

/**
 * A member's own sub-tab: the events attributed to that member (optionally that
 * specific agent instance), in order. The shared timeline is the union of all.
 */
export function filterTrail(events: EdgeTimelineEvent[], humanActorId: string, agentInstanceId?: string): EdgeTimelineEvent[] {
  return events.filter((e) => {
    const p = e.payload ?? {};
    if (String(p.humanActorId ?? '') !== humanActorId) return false;
    if (agentInstanceId && String(p.agentInstanceId ?? '') !== agentInstanceId) return false;
    return true;
  });
}
