// a6-adaptiveness.ts — FR-013: no hypothesis/finding may cite, as supporting
// evidence, a query whose result was an error or an empty payload. Grounded in
// the operator's own live screenshot of incident #27: a fixed 6-query batch
// fired in ~21s with no branching, 2 errored ("log group does not exist"), yet
// `agent.hypothesis.raised` cited all 6 resources as `evidence` regardless.
//
// HONEST LIMITATION, found while implementing (verified against
// `diagnosis.service.ts`'s real `narrate()` handler): the persisted
// `agent.query` event distinguishes `failed`/`denied` explicitly, but there is
// NO field recording "succeeded with zero data points" — a CloudWatch
// GetMetricStatistics call returning no datapoints is, today, indistinguishable
// on the timeline from one that returned something useful. This assertion
// therefore checks the `failed`/`denied` half of FR-013 faithfully (which IS
// observable and IS what incident #27 actually exhibited) and cannot check the
// "empty payload" half from persisted events alone. Closing that gap needs
// `diagnosis.service.ts`'s `narrate()` to persist an `empty: true` marker for a
// zero-datapoint success — a real, separate, small follow-up, not silently
// assumed solved here.
import type { HarnessRun, PitfallAssertion } from '../types';
import { eventsOfType, evidence, payloadOf } from './timeline-helpers';

const HYPOTHESIS_TYPES = ['agent.hypothesis.raised', 'agent.finding', 'edge.finding'];

export function assertAdaptiveness(run: HarnessRun): PitfallAssertion {
  const queries = eventsOfType(run.events, 'agent.query');
  const badResources = new Set(
    queries
      .filter((q) => {
        const qp = payloadOf(q);
        return qp.failed === true || qp.denied === true || qp.empty === true;
      })
      .map((q) => payloadOf(q).resource as string | undefined)
      .filter((r): r is string => Boolean(r)),
  );

  if (badResources.size === 0) {
    return { id: 'A6', verdict: 'pass', evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }), shortfall: null };
  }

  for (const type of HYPOTHESIS_TYPES) {
    for (const h of eventsOfType(run.events, type)) {
      const hp = payloadOf(h);
      const citedEvidence = (hp.evidence as string[] | undefined) ?? [];
      const badCitation = citedEvidence.find((r) => badResources.has(r));
      if (badCitation) {
        return {
          id: 'A6',
          verdict: 'fail',
          evidence: evidence({ seq: h.seq }),
          shortfall: `${type} (seq ${h.seq}) cites "${badCitation}" as supporting evidence, but the agent.query for that resource errored/was denied/returned empty`,
        };
      }
    }
  }

  return { id: 'A6', verdict: 'pass', evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }), shortfall: null };
}
