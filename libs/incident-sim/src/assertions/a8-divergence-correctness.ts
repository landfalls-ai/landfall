// a8-divergence-correctness.ts — FR-015: STUB per tasks.md T013. The
// divergence detector this assertion is meant to check (Phase 6/US4, `apps/
// core-api/src/vetting/divergence.ts`, `external/landfall-cli/src/attention.mjs`)
// does not exist yet — this feature's own Dependencies & Sequencing section
// requires US4 to land only after US2(b)'s claim-staging half, which is a
// later phase than this one. Real logic replaces this stub in T041.
//
// Deliberate, documented exception to the general "shortfall is null on pass"
// convention (task's own instruction): the stub always reports 'pass' but with
// a NON-null shortfall string, so a reader of the ledger can immediately tell
// this A8 result is a placeholder, not a genuine verdict on real behavior.
import type { HarnessRun, PitfallAssertion } from '../types';
import { evidence } from './timeline-helpers';

export function assertDivergenceCorrectness(run: HarnessRun): PitfallAssertion {
  // `run` is intentionally read (for evidence) even though the check itself is
  // a stub — keeps the function signature identical to every other assertion
  // so T041 can drop in real logic with zero call-site changes.
  return {
    id: 'A8',
    verdict: 'pass',
    evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
    shortfall: 'no divergence detector yet — see US4 (T039-T045); this is a placeholder pass, not a verified behavior',
  };
}
