// status.ts — the one-line status and the gate notice (Main-Context
// Governance FR-001, FR-003; spec 20260929-201526, FR-026). Pure.
import type { GovernanceStatus } from '../api/governance';
import { relativeTime } from './format';

export { sectionOf } from './votes';

export function statusLine(status: GovernanceStatus, nowIso: string): string {
  const changed = status.lastChangeAt ? `changed ${relativeTime(status.lastChangeAt, nowIso)}` : 'no changes yet';
  return `${status.inContext} in context · ${status.waiting} waiting · ${status.removed} removed · ${changed}`;
}

/** Plain words for a gate that is not holding anything; `null` in the normal
 * state, when nothing needs saying. */
export function gateNotice(status: Pick<GovernanceStatus, 'gateMode'>): string | null {
  if (status.gateMode === 'off') return 'The admission gate is off: every claim enters the shared context at once, so nothing waits for a vote here.';
  if (status.gateMode === 'shadow') return 'The admission gate is report-only: nothing is held back. The rules below are advisory; every claim is already in the shared context.';
  return null;
}
