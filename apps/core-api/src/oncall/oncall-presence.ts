// oncall-presence.ts — helper that maps an incident timeline into the presence
// projection (feature 006/024) and computes the current investigation status
// (feature 024/026 `w-status` shape), so the on-call join-state and the channel
// mirror read one source of truth (feature 028).
import { projectPresence, type EdgeTimelineEvent, type PresenceEntry } from '@landfall/edge-consolidation';
import type { InvestigationStatus } from '@landfall/oncall';

interface TimelineLike {
  seq?: number;
  type?: string | null;
  occurredAt?: string | null;
  payload?: unknown;
}

/** Presence roster derived from the incident timeline's `edge.*` events. */
export function presenceFromTimeline(timeline: TimelineLike[], nowMs = Date.now()): PresenceEntry[] {
  const events: EdgeTimelineEvent[] = timeline.map((e) => ({
    seq: e.seq,
    type: e.type ?? '',
    occurredAt: e.occurredAt ?? undefined,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  }));
  return projectPresence(events, nowMs);
}

const p = (e: TimelineLike) => (e.payload ?? {}) as Record<string, unknown>;

/**
 * Compute the current investigation status from the timeline — the SAME derivation
 * the chat reactor uses for the `w-status` widget: phase, findings count, leading
 * hypothesis, and any proposal awaiting approval. `open` drives freeze-on-close.
 */
export function investigationStatusFromTimeline(timeline: TimelineLike[], open: boolean): InvestigationStatus {
  const findings = timeline.filter((e) => e.type === 'agent.finding' || e.type === 'edge.finding').length;
  const hyp = [...timeline].reverse().find((e) => e.type === 'agent.hypothesis.raised');
  const prop = [...timeline]
    .reverse()
    .find((e) => e.type === 'agent.remediation.proposed' || e.type === 'edge.action.proposed');
  const hypothesis = hyp ? String(p(hyp).statement ?? '') : '';
  const proposal = prop ? String(p(prop).description ?? '') : '';
  return {
    phase: !open ? 'resolved' : proposal ? 'awaiting approval' : hypothesis ? 'hypothesis formed' : 'investigating',
    findings,
    hypothesis,
    proposal,
    open,
  };
}
