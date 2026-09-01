// When an incident is over, its clocks stop. The elapsed counter in the war-room
// header and the Status page ticked forever — even on a resolved or archived
// incident — because nothing ever derived an END time from the timeline.
//
// The vocabulary is the server's `DEFAULT_RESOLVED_STATUSES`
// (libs/org-metrics/src/types.ts) plus `archived`: the server deliberately
// keeps `archived` out of its TERMINAL set (it is a shelving action, see
// incident-events.ts), but for a wall clock the question is narrower — "is
// anyone still working this?" — and an archived incident's answer is no.
import type { IncidentEvent } from '../api/incidents';

const ENDED_INCIDENT_STATUSES: readonly string[] = [
  'resolved',
  'closed',
  'mitigated',
  'recovered',
  'done',
  'archived',
];

/** Is this projected status one where the incident clock should stand still? */
export function isEndedStatus(status: string | null | undefined): boolean {
  return status != null && ENDED_INCIDENT_STATUSES.includes(status.toLowerCase());
}

/**
 * The moment the incident ended, or `null` while it is still live. Mirrors the
 * server's fold: the LAST `status.changed` decides the current status, so the
 * incident is ended iff that event set an ended status — and its `occurredAt`
 * is when the clock stopped. A later `status.changed` back to something active
 * (a re-open) makes this `null` again, so the counter resumes.
 */
export function incidentEndedAt(events: readonly IncidentEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.type !== 'status.changed') continue;
    const status = (e.payload as { status?: unknown }).status;
    return typeof status === 'string' && isEndedStatus(status) ? (e.occurredAt ?? null) : null;
  }
  return null;
}
