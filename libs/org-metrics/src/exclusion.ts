// exclusion.ts — metrics-only incident exclusion (feature 047, GitHub issue
// #122). Moved out of the inline closure in
// apps/core-api/src/incidents/incidents.service.ts so the same rule can be
// applied both at fold time (the projection write path) and at rebuild time,
// from one definition.
import type { MetricEvent } from './types';

/**
 * Feature 036 FR-013: the ONE first-run guided demo incident is excluded from
 * every org-level metric, unconditionally — no "unless explicitly included"
 * exception. Detected the same way any other reader distinguishes it: a
 * `demo.marked` event with `synthetic: true` on its timeline.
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
  return events.some(
    (e) =>
      (e.type === 'demo.marked' && (e.payload as Record<string, unknown>)?.['synthetic'] === true) ||
      (e.type === 'selfmon.marked' &&
        (e.payload as Record<string, unknown>)?.['selfMonitoring'] === true),
  );
}
