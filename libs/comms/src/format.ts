// format.ts — deterministic draft formatters (feature 009). Structured, not LLM
// prose (an LLM polish pass is a later enhancement); jest-testable.

import type { IncidentStateInput, StatusUpdateDraft } from './types';

/** Draft a concise external-facing status update from the incident state. */
export function buildStatusUpdate(state: IncidentStateInput): StatusUpdateDraft {
  const severity = state.severity ?? 'SEV-?';
  const impact = state.impact ?? 'Impact under assessment.';
  const status = state.status ?? 'investigating';
  const nextUpdate = state.nextUpdateMins != null ? `within ${state.nextUpdateMins} minutes` : 'when we have more information';
  const entity = state.entity ? ` affecting ${state.entity}` : '';
  const text = `[${severity}] We are currently ${status}${entity}. ${impact} We will provide the next update ${nextUpdate}.`;
  return { severity, impact, status, nextUpdate, text };
}

const MILESTONE_TEXT: Record<string, (detail: string) => string> = {
  opened: (d) => `An incident has been opened. ${d}`.trim(),
  'root-cause': (d) => `Likely root cause identified: ${d}`.trim(),
  'remediation-executed': (d) => `A remediation has been executed: ${d}`.trim(),
  resolved: (d) => `The incident is resolved. ${d}`.trim(),
};

/** Draft a milestone mirror message body. Unknown milestones get a generic line. */
export function buildMilestoneMessage(milestone: string, detail = ''): string {
  const fn = MILESTONE_TEXT[milestone];
  return fn ? fn(detail) : `Incident update (${milestone}): ${detail}`.trim();
}
