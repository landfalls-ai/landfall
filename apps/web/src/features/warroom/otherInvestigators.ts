// otherInvestigators.ts — feature 115 (US3). WHICH events belong to the
// "other investigators found" section on a focused sub-investigation view,
// as a pure function of the incident's events.
//
// A module of its own, beside `shadowBadge.ts`/`vettingRealtime.ts` and for
// the same reason: the rule is worth testing directly, and `CanvasPanel.tsx`
// cannot be imported into a unit test without dragging in the Vite-only api
// client (it renders `ArtifactCard`, which fetches artifact bytes).
//
// Deliberately takes a MINIMAL local event shape rather than importing
// `IncidentEvent` from `../../api` — even a type-only import of that barrel
// is avoided here so this file can never accidentally gain a runtime edge
// back to the api client as the codebase evolves.

/** The subset of an incident event this decision reads. */
export interface EdgeTrailEvent {
  seq?: number;
  type: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

/** One OTHER investigator's edge.* activity, grouped by humanActorId, for
 * the cross-referenced section on the focused sub-investigation view. */
export interface OtherInvestigatorGroup {
  humanActorId: string;
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
  edgeAgentLabel?: string;
  trail: EdgeTrailEvent[];
}

const EDGE_TRAIL_TYPES = ['edge.finding', 'edge.hypothesis', 'edge.query', 'edge.action.proposed', 'edge.widget'];

/**
 * Every OTHER investigator's edge.* activity, grouped by humanActorId —
 * deliberately excludes the focused investigator (subTab) and, by
 * construction (the edge. prefix filter), the diagnosis agent's own
 * agent.* family (FR-008: no denylist needed). A presentation-layer
 * re-filter of the SAME events array already in memory — no new query.
 */
export function otherInvestigators(events: EdgeTrailEvent[], subTab: string): OtherInvestigatorGroup[] {
  const groups = new Map<string, OtherInvestigatorGroup>();
  for (const e of events) {
    if (!EDGE_TRAIL_TYPES.includes(e.type)) continue;
    const p = e.payload as { humanActorId?: string; displayName?: string; kind?: OtherInvestigatorGroup['kind']; edgeAgentLabel?: string };
    const human = String(p.humanActorId ?? '');
    if (!human || human === subTab) continue;
    const g = groups.get(human) ?? { humanActorId: human, displayName: p.displayName, kind: p.kind, edgeAgentLabel: p.edgeAgentLabel, trail: [] };
    if (!g.displayName && p.displayName) g.displayName = p.displayName;
    if (!g.kind && p.kind) g.kind = p.kind;
    g.trail.push(e);
    groups.set(human, g);
  }
  return [...groups.values()];
}
