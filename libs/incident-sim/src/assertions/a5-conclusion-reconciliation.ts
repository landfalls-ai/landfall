// a5-conclusion-reconciliation.ts — FR-012: a concluded-investigation state
// MUST NOT survive a later finding that contradicts the hypothesis it was
// derived from. `WarRoomHeader.tsx:371`'s badge reads a one-shot
// `agent.run.concluded` flag and never revisits it — this assertion works at
// the layer it can observe (the timeline): if a finding or claim lands AFTER
// `agent.run.concluded` with nothing on the timeline that reconciles the
// conclusion against it, the conclusion is stale by construction.
//
// Honest limitation recorded rather than hidden (mirrors A6's): whether a
// later finding actually SEMANTICALLY contradicts the concluded hypothesis is
// not structurally encoded anywhere in the current event schema — free-text
// content comparison is out of scope for a pure, deterministic assertion.
// This assertion therefore uses the same proxy the audit itself used for
// incident #27: ANY finding/claim landing strictly after `agent.run.concluded`
// with no later reconciling event is treated as unreconciled. A true semantic-
// contradiction check would need FR-012's eventual product fix (re-deriving
// from admitted-claim state) to have landed first, which is Phase 5's job, not
// this assertion's.
import type { HarnessRun, PitfallAssertion } from '../types';
import { eventsOfType, evidence } from './timeline-helpers';

const FINDING_TYPES = new Set(['agent.finding', 'edge.finding']);
const RECONCILING_TYPES = new Set(['agent.run.concluded', 'status.changed']);

export function assertConclusionReconciliation(run: HarnessRun): PitfallAssertion {
  const concludedEvents = eventsOfType(run.events, 'agent.run.concluded');
  if (concludedEvents.length === 0) {
    return { id: 'A5', verdict: 'pass', evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }), shortfall: null };
  }
  const lastConclusion = concludedEvents.at(-1)!;
  const concludedSeq = lastConclusion.seq ?? 0;

  const laterFindings = run.events.filter((e) => (e.seq ?? 0) > concludedSeq && FINDING_TYPES.has(e.type ?? ''));
  if (laterFindings.length === 0) {
    return { id: 'A5', verdict: 'pass', evidence: evidence({ seq: lastConclusion.seq }), shortfall: null };
  }

  const lastFinding = laterFindings.at(-1)!;
  const reconciledAfter = run.events.some(
    (e) => (e.seq ?? 0) > (lastFinding.seq ?? 0) && RECONCILING_TYPES.has(e.type ?? ''),
  );
  if (!reconciledAfter) {
    return {
      id: 'A5',
      verdict: 'fail',
      evidence: evidence({ seq: lastFinding.seq }),
      shortfall: `agent.run.concluded (seq ${concludedSeq}) was never revisited despite a later finding at seq ${lastFinding.seq} — the conclusion badge is stale`,
    };
  }

  return { id: 'A5', verdict: 'pass', evidence: evidence({ seq: lastFinding.seq }), shortfall: null };
}
