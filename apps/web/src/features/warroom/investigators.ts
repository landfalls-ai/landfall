// investigators.ts — feature 20260817-095429 (FR-012). The crew strip's roster,
// folded from the TIMELINE (every `edge.*` event) and merely REFINED by live
// presence. Before this, `CrewFilter` rendered live presence alone, and
// `getPresence()` deliberately drops a participant who has left (feature 116),
// so the moment an investigator disconnected the only door to their
// sub-investigation vanished — Landfall 51 showed "0 ACTIVE", no chip, six
// published widgets unreachable, while chat still said "click their tile".
//
// Pure (no api import) so it is unit-testable; keyed by the same
// `humanActorId::agentInstanceId` pair `chipKey` and the server's participant
// sections use, so three concurrent sessions of one person stay distinct.
import { chipKey } from './chipKey';

export type RosterState = 'present' | 'away' | 'left';

export interface RosterEntry {
  humanActorId: string;
  agentInstanceId: string;
  displayName?: string;
  edgeAgentLabel?: string;
  kind?: string;
  state: RosterState;
  /** ms since epoch of the last edge.* event (or presence refresh). */
  lastActiveAt: number;
}

interface EdgeEventLike {
  type: string;
  occurredAt?: string;
  payload?: Record<string, unknown> | null;
}
interface PresenceLike {
  humanActorId: string;
  agentInstanceId: string;
  displayName?: string;
  edgeAgentLabel?: string;
  kind?: string;
  status: 'present' | 'away' | 'left';
}

/** Silent longer than this ⇒ `away` even without a live presence answer. */
export const ROSTER_STALE_MS = 2 * 60_000;

export function projectInvestigators(
  events: readonly EdgeEventLike[],
  presence: readonly PresenceLike[],
  nowMs: number,
): RosterEntry[] {
  const map = new Map<string, RosterEntry & { left: boolean }>();
  for (const e of events) {
    if (!e.type.startsWith('edge.')) continue;
    const p = e.payload ?? {};
    const human = String(p.humanActorId ?? '');
    const agent = String(p.agentInstanceId ?? '');
    if (!human || !agent) continue;
    const key = chipKey(human, agent);
    const at = e.occurredAt ? Date.parse(e.occurredAt) : NaN;
    const ts = Number.isNaN(at) ? 0 : at;
    const cur = map.get(key) ?? {
      humanActorId: human,
      agentInstanceId: agent,
      state: 'away' as RosterState,
      lastActiveAt: 0,
      left: false,
    };
    if (typeof p.displayName === 'string' && p.displayName && !cur.displayName) cur.displayName = p.displayName;
    if (typeof p.edgeAgentLabel === 'string' && p.edgeAgentLabel && !cur.edgeAgentLabel) cur.edgeAgentLabel = p.edgeAgentLabel;
    if (typeof p.kind === 'string' && p.kind && !cur.kind) cur.kind = p.kind;
    cur.lastActiveAt = Math.max(cur.lastActiveAt, ts);
    if (e.type === 'edge.participant.left') cur.left = true;
    else if (e.type === 'edge.participant.joined') cur.left = false;
    map.set(key, cur);
  }
  // Live presence refines: an entry the store knows about is present/away by
  // its word; one it does not know is `left` if the timeline says so, else
  // `away` (honest uncertainty, never a fabricated `present`).
  const live = new Map(presence.map((p) => [chipKey(p.humanActorId, p.agentInstanceId), p]));
  for (const [key, entry] of map) {
    const l = live.get(key);
    if (l) {
      entry.state = l.status === 'left' ? 'left' : l.status;
      if (!entry.displayName && l.displayName) entry.displayName = l.displayName;
      if (!entry.edgeAgentLabel && l.edgeAgentLabel) entry.edgeAgentLabel = l.edgeAgentLabel;
      if (!entry.kind && l.kind) entry.kind = l.kind;
      if (l.status === 'present') entry.lastActiveAt = Math.max(entry.lastActiveAt, nowMs);
    } else if (entry.left) {
      entry.state = 'left';
    } else {
      entry.state = nowMs - entry.lastActiveAt > ROSTER_STALE_MS ? 'away' : 'present';
    }
  }
  // Someone the presence store knows but the timeline does not (a join that
  // has not been polled yet): include, from presence.
  for (const [key, l] of live) {
    if (map.has(key)) continue;
    map.set(key, {
      humanActorId: l.humanActorId,
      agentInstanceId: l.agentInstanceId,
      displayName: l.displayName,
      edgeAgentLabel: l.edgeAgentLabel,
      kind: l.kind,
      state: l.status,
      lastActiveAt: nowMs,
      left: false,
    });
  }
  const order: Record<RosterState, number> = { present: 0, away: 1, left: 2 };
  return [...map.values()]
    .map(({ left: _l, ...r }) => r)
    .sort((a, b) => order[a.state] - order[b.state] || b.lastActiveAt - a.lastActiveAt);
}
