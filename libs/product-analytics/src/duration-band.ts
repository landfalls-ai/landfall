// duration-band.ts — how long an incident was open, coarsened.
//
// Feature 102 (research R8). `incident.resolved` carries how long the incident
// was open. It deliberately does NOT carry the open and close timestamps:
// at this population an exact pair could be correlated against a customer's own
// records or a public status page to re-identify a specific incident, which is
// the kind of leak the never-sent list in contracts/events.md exists to prevent.
// A band answers "are incidents being closed quickly" without that.

export const DURATION_BANDS = ['under_15m', 'under_1h', 'under_4h', 'under_1d', 'over_1d'] as const;
export type DurationBand = (typeof DURATION_BANDS)[number];

const MINUTE = 60_000;

/** Band the open-to-close duration. A close before the open (clock skew, a
 * backfilled event) is treated as the smallest band rather than throwing —
 * this runs on an analytics path that must never break a request. */
export function durationBand(openedAt: Date | string, closedAt: Date | string): DurationBand {
  const ms = new Date(closedAt).getTime() - new Date(openedAt).getTime();
  if (!Number.isFinite(ms) || ms < 15 * MINUTE) return 'under_15m';
  if (ms < 60 * MINUTE) return 'under_1h';
  if (ms < 4 * 60 * MINUTE) return 'under_4h';
  if (ms < 24 * 60 * MINUTE) return 'under_1d';
  return 'over_1d';
}

/**
 * The statuses that mean an incident is over.
 *
 * Taken verbatim from `apps/web/src/lib/incidentEnd.ts`, which the war-room
 * elapsed-time counter already uses to decide when to stop counting. Two
 * different opinions about what "ended" means would show up as an incident that
 * the UI calls closed and analytics calls ongoing, so there is one list and
 * this comment says where it came from.
 */
const ENDED_INCIDENT_STATUSES = new Set([
  'resolved',
  'closed',
  'mitigated',
  'recovered',
  'done',
  'archived',
]);

export function isEndedStatus(status: unknown): boolean {
  return typeof status === 'string' && ENDED_INCIDENT_STATUSES.has(status.toLowerCase());
}
