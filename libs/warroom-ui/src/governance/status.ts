// status.ts — the one-line status and the gate notice the Context page, the
// canvas bar and the tab badge all share (Main-Context Governance FR-001,
// FR-003). Pure.
import type { ContextItem, GovernanceStatus } from '../api/governance';
import type { ItemSection } from './ItemList';
import { relativeTime } from './format';

export function statusLine(status: GovernanceStatus, nowIso: string): string {
  const changed = status.lastChangeAt ? `changed ${relativeTime(status.lastChangeAt, nowIso)}` : 'no changes yet';
  return `${status.inContext} in context · ${status.waiting} waiting · ${status.removed} removed · ${changed}`;
}

/** FR-003: plain words for a gate that is not enforcing; `null` when it is. */
export function gateNotice(status: Pick<GovernanceStatus, 'gateMode'>): string | null {
  if (status.gateMode === 'off') return 'Admission gate is off: every claim enters the main context immediately, so an empty waiting list means nothing here was corroborated.';
  if (status.gateMode === 'shadow') return 'Admission gate is report-only: nothing is held. The bars below are advisory; every claim is already in the main context.';
  return null;
}

export function sectionOf(item: Pick<ContextItem, 'state'>): ItemSection {
  switch (item.state) {
    case 'waiting':
      return 'waiting';
    case 'in-context':
      return 'in-context';
    case 'removed':
      return 'removed';
    default:
      return 'not-admitted';
  }
}
