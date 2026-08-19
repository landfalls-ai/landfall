// findings.ts — feature 20260817-095429 (FR-004, FR-020). ONE finding count for
// the whole room: the Status page tile and the diagnosis agent's status-widget
// overlay both read this, so they cannot disagree. A `note` (an edge.finding
// carrying `contributionKind: 'note'`, libs/edge-consolidation) is not a finding.
export interface FindingLike {
  type: string;
  payload?: Record<string, unknown> | null;
}

export function isNote(payload: Record<string, unknown> | null | undefined): boolean {
  return payload?.contributionKind === 'note';
}

export function isFindingEvent(e: FindingLike): boolean {
  if (e.type === 'agent.finding') return true;
  if (e.type === 'edge.finding') return !isNote(e.payload ?? undefined);
  return false;
}

// Feature 20260818 (incident-lifecycle-workflows), senior review S10: a
// workflow-configured query step posts its own, DELIBERATELY DISTINCT event
// type — 'workflow.finding' — precisely so it does NOT fall into either branch
// above and silently inflate this count. Recorded here as a deliberate
// exclusion, not an oversight: this counter is load-bearing for the Status
// page tile and the w-status overlay, both of which mean "agent/edge
// findings" specifically. A workflow step's own outcome is a different kind
// of thing and gets its own attribution in the room, not folded into this one.

export function countFindings(events: readonly FindingLike[]): number {
  return events.reduce((n, e) => (isFindingEvent(e) ? n + 1 : n), 0);
}
