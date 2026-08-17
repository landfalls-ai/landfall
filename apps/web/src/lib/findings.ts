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

export function countFindings(events: readonly FindingLike[]): number {
  return events.reduce((n, e) => (isFindingEvent(e) ? n + 1 : n), 0);
}
