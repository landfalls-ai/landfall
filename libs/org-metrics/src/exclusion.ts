// exclusion.ts — metrics-only incident exclusion (feature 047, GitHub issue
// #122). Moved out of the inline closure in
// apps/core-api/src/incidents/incidents.service.ts so the same rule can be
// applied both at fold time (the projection write path) and at rebuild time,
// from one definition.
import type { MetricEvent } from './types';

/**
 * Feature 036 FR-013: the ONE first-run guided demo incident is excluded from
 * every org-level metric, unconditionally — no "unless explicitly included"
 * exception. Detected the same way any other reader distinguishes it:
 * {@link isSyntheticIncident} (a `demo.marked` event with `synthetic: true` on
 * its timeline, or the Demo sandbox's `synthetic: true` on the seq-0 alert).
 *
 * Feature 040 FR-015: self-monitoring incidents (`selfmon.marked`) are
 * excluded from the SAME metrics, for a DIFFERENT reason. The demo incident
 * is excluded because it never happened; a self-monitoring incident really
 * happened — just to Landfall's own infrastructure, not to the customer's.
 * Counting our own alarms as the customer's incident volume would distort
 * exactly the numbers (MTTR, incident count) the org dashboard exists to
 * report.
 *
 * Crucially they are excluded from METRICS ONLY. Unlike the demo incident, a
 * self-monitoring incident STAYS in the incident list and in postmortems —
 * hiding a real incident because it is inconvenient to count would be worse
 * than counting it.
 */
export function isExcludedFromMetrics(events: MetricEvent[]): boolean {
  return (
    isSyntheticIncident(events) ||
    events.some(
      (e) => e.type === 'selfmon.marked' && (e.payload as Record<string, unknown>)?.['selfMonitoring'] === true,
    )
  );
}

/**
 * The event types that can say an incident is synthetic (a demo). A reader that
 * only needs this answer can restrict its timeline read to these two types.
 */
export const SYNTHETIC_MARKER_EVENT_TYPES: readonly string[] = ['demo.marked', 'incident.triggered'];

/** The minimum of a timeline event {@link isSyntheticIncident} reads. */
export interface SyntheticMarkerEvent {
  type?: string | null;
  payload?: unknown;
}

/**
 * THE one answer to "did this incident never really happen?", for every reader:
 * metrics, analytics, the incident list, similar incidents, the resolved email,
 * comms egress, and every reactor that would otherwise act on a demo room
 * (specs/20261002-124029-practice-rooms).
 *
 * Two signals, either is enough:
 *   - `demo.marked { synthetic: true }`, the marker of record. The first-run
 *     guided demo and the Demo sandbox both append it right after creating the
 *     incident.
 *   - `synthetic: true` on the seq-0 `incident.triggered`. A Demo sandbox room is
 *     opened by the trigger core, so its marker can only land a moment after the
 *     alert. The alert itself carries the flag, so the room is a demo from its
 *     first event, and stays one even if the start dies before the marker lands.
 *
 * Both event types are server-only (`SERVER_ONLY_EVENT_TYPES` in
 * `@landfall/contracts`), so no member or agent can forge either signal.
 */
export function isSyntheticIncident(events: readonly SyntheticMarkerEvent[]): boolean {
  return events.some((e) => {
    if (e.type !== 'demo.marked' && e.type !== 'incident.triggered') return false;
    const payload = e.payload;
    return !!payload && typeof payload === 'object' && (payload as Record<string, unknown>)['synthetic'] === true;
  });
}
