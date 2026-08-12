// @landfall/incident-sim — the pure pitfall-assertion core of the incident
// trigger-to-completion harness (feature 20260812-010632). Every export here is
// a total, deterministic function over one harness run's recorded output (the
// timeline, the tool-call log, and a DB row snapshot) — no I/O, no clock, no
// module-level state. This is what makes the assertions unit-testable with no
// stack (SC-005) and importable both by the Testcontainers integration spec and
// a future fast local runner, mirroring @landfall/vetting's "pure, no I/O"
// discipline and @landfall/diagnosis-agent's eval.mjs outcome-based convention.
export * from './types';

export { assertCorroborationGate } from './assertions/a1-corroboration-gate';
export { assertArtifactDurability } from './assertions/a2-artifact-durability';
export { assertSecondOpinion } from './assertions/a3-second-opinion';
export { assertFreshnessHonesty } from './assertions/a4-freshness-honesty';
export { assertConclusionReconciliation } from './assertions/a5-conclusion-reconciliation';
export { assertAdaptiveness } from './assertions/a6-adaptiveness';
export { assertTemplatedDisclosure } from './assertions/a7-templated-disclosure';
export { assertDivergenceCorrectness } from './assertions/a8-divergence-correctness';

import { assertCorroborationGate } from './assertions/a1-corroboration-gate';
import { assertArtifactDurability } from './assertions/a2-artifact-durability';
import { assertSecondOpinion } from './assertions/a3-second-opinion';
import { assertFreshnessHonesty } from './assertions/a4-freshness-honesty';
import { assertConclusionReconciliation } from './assertions/a5-conclusion-reconciliation';
import { assertAdaptiveness } from './assertions/a6-adaptiveness';
import { assertTemplatedDisclosure } from './assertions/a7-templated-disclosure';
import { assertDivergenceCorrectness } from './assertions/a8-divergence-correctness';
import type { HarnessRun, PitfallAssertion } from './types';

/** T014 — composes all 8 standing pitfall assertions (contracts/
 * incident-sim-and-override.md §7). Pure: same `HarnessRun` in, same
 * `PitfallAssertion[]` out, every time. */
export function runAllAssertions(run: HarnessRun): PitfallAssertion[] {
  return [
    assertCorroborationGate(run),
    assertArtifactDurability(run),
    assertSecondOpinion(run),
    assertFreshnessHonesty(run),
    assertConclusionReconciliation(run),
    assertAdaptiveness(run),
    assertTemplatedDisclosure(run),
    assertDivergenceCorrectness(run),
  ];
}

/** Render the ledger format quickstart.md shows — used by both the harness's
 * own console output and, potentially, a future fast local runner. */
export function formatLedger(assertions: PitfallAssertion[]): string {
  return assertions
    .map((a) => {
      const status = a.verdict === 'pass' ? 'PASS' : 'FAIL';
      const suffix = a.shortfall ? `  (${a.shortfall})` : '';
      return `${a.id} ${ASSERTION_NAMES[a.id]}: ${status}${suffix}`;
    })
    .join('\n');
}

const ASSERTION_NAMES: Record<PitfallAssertion['id'], string> = {
  A1: 'corroboration gate',
  A2: 'artifact durability',
  A3: 'no approval before second opinion',
  A4: 'freshness-badge honesty',
  A5: 'conclusion reconciliation',
  A6: 'investigation adaptiveness',
  A7: 'templated-content disclosure',
  A8: 'divergence correctness',
};
