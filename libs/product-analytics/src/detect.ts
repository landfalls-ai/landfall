// detect.ts — detectStep / detectAll: the deterministic drop-off detector
// (research.md Decision 3, data-model.md §9, FR-010/FR-014/SC-007). Gates
// G1–G6 are evaluated INDEPENDENTLY in both W1 and W2; a transition is only
// `regression` when every gate passes in BOTH windows. No randomness, no
// wall-clock read (the caller supplies `now` via windows.ts), no dependence
// on any prior run — the same `StepCounts[]` always yields the same `Verdict`
// (asserted by detect.spec.ts running twice and deep-comparing).
import type { StepTransition } from './funnels';
import type { StepCounts } from './ports';
import type { Thresholds } from './thresholds';
import { twoProportionZ } from './ztest';

export type Verdict = 'ok' | 'insufficient-data' | 'volume-anomaly' | 'regression';
export type GateId = 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6';

export interface PerWindowResult {
  label: 'W1' | 'W2';
  entries: number;
  conversions: number;
  rate: number;
  gatesPassed: boolean;
  failedGate?: GateId;
}

export interface DetectResult {
  transition: StepTransition;
  verdict: Verdict;
  perWindow: PerWindowResult[];
  baseline: { entries: number; conversions: number; rate: number };
  /** Worst (largest — the more severe headline number) relative drop across
   * the evaluated windows — a fraction, e.g. 0.448 for "-44.8%". */
  relativeDrop: number;
  /** Worst (largest) absolute drop across the evaluated windows, e.g. 0.065
   * for "-6.5 percentage points". */
  absoluteDrop: number;
  /** Worst (smallest — the more conservative bound) one-sided z across the
   * evaluated windows: the claim must hold even under the WEAKER of the two
   * windows' evidence. */
  z: number;
  fingerprint: string;
}

function rateOf(entries: number, conversions: number): number {
  return entries > 0 ? conversions / entries : 0;
}

interface WindowEvaluation extends PerWindowResult {
  relativeDrop: number;
  absoluteDrop: number;
  windowZ: number;
}

function evaluateWindow(
  window: StepCounts,
  baseline: StepCounts,
  thresholds: Thresholds,
): WindowEvaluation {
  const rate = rateOf(window.entries, window.conversions);
  const baselineRate = rateOf(baseline.entries, baseline.conversions);

  const relativeDrop = baselineRate > 0 ? 1 - rate / baselineRate : 0;
  const absoluteDrop = baselineRate - rate;
  const windowZ = twoProportionZ(
    { entries: window.entries, conversions: window.conversions },
    { entries: baseline.entries, conversions: baseline.conversions },
  );

  // Per-7-day-equivalent baseline rate, so a window can be compared to a
  // baseline of a different length (research.md Decision 3, gate G3).
  const perWindowBaselineEntries =
    baseline.entries / (thresholds.baselineDays / thresholds.windowDays);

  const gates: Array<[GateId, boolean]> = [
    ['G1', window.entries >= thresholds.minWindowEntries],
    [
      'G2',
      baseline.entries >= thresholds.minBaselineEntries &&
        baseline.conversions >= thresholds.minBaselineConversions,
    ],
    ['G3', window.entries >= thresholds.volumeAnomalyFloor * perWindowBaselineEntries],
    ['G4', baselineRate > 0 && rate <= thresholds.relativeDropMax * baselineRate],
    ['G5', absoluteDrop >= thresholds.absoluteDropMin],
    ['G6', windowZ >= thresholds.minZ],
  ];

  const firstFailed = gates.find(([, passed]) => !passed);

  return {
    label: window.window.label as 'W1' | 'W2',
    entries: window.entries,
    conversions: window.conversions,
    rate,
    gatesPassed: !firstFailed,
    failedGate: firstFailed?.[0],
    relativeDrop,
    absoluteDrop,
    windowZ,
  };
}

/** Detects a regression on ONE step transition, given its W1/W2/BASELINE counts. */
export function detectStep(
  transition: StepTransition,
  countsByWindow: { W1: StepCounts; W2: StepCounts; BASELINE: StepCounts },
  thresholds: Thresholds,
): DetectResult {
  const baseline = countsByWindow.BASELINE;
  const w1 = evaluateWindow(countsByWindow.W1, baseline, thresholds);
  const w2 = evaluateWindow(countsByWindow.W2, baseline, thresholds);

  const failedGates = [w1.failedGate, w2.failedGate].filter((g): g is GateId => Boolean(g));

  let verdict: Verdict;
  if (failedGates.includes('G1') || failedGates.includes('G2')) {
    verdict = 'insufficient-data';
  } else if (failedGates.includes('G3')) {
    verdict = 'volume-anomaly';
  } else if (w1.gatesPassed && w2.gatesPassed) {
    verdict = 'regression';
  } else {
    verdict = 'ok';
  }

  const toPublic = (w: WindowEvaluation): PerWindowResult => ({
    label: w.label,
    entries: w.entries,
    conversions: w.conversions,
    rate: w.rate,
    gatesPassed: w.gatesPassed,
    failedGate: w.failedGate,
  });

  return {
    transition,
    verdict,
    perWindow: [toPublic(w1), toPublic(w2)],
    baseline: {
      entries: baseline.entries,
      conversions: baseline.conversions,
      rate: rateOf(baseline.entries, baseline.conversions),
    },
    relativeDrop: Math.max(w1.relativeDrop, w2.relativeDrop),
    absoluteDrop: Math.max(w1.absoluteDrop, w2.absoluteDrop),
    z: Math.min(w1.windowZ, w2.windowZ),
    fingerprint: `${transition.funnelId}:${transition.from}>${transition.to}`,
  };
}

/** Groups a flat `StepCounts[]` (as returned by `FunnelDataSource`) by
 * transition + window label, then runs `detectStep` over every transition. */
export function detectAll(counts: StepCounts[], thresholds: Thresholds): DetectResult[] {
  const byTransition = new Map<string, { W1?: StepCounts; W2?: StepCounts; BASELINE?: StepCounts; transition: StepTransition }>();

  for (const c of counts) {
    const key = `${c.transition.funnelId}:${c.transition.from}>${c.transition.to}`;
    const entry = byTransition.get(key) ?? { transition: c.transition };
    entry[c.window.label] = c;
    byTransition.set(key, entry);
  }

  const results: DetectResult[] = [];
  for (const { transition, W1, W2, BASELINE } of byTransition.values()) {
    if (!W1 || !W2 || !BASELINE) {
      throw new Error(
        `detectAll: missing window counts for transition ${transition.from}>${transition.to}`,
      );
    }
    results.push(detectStep(transition, { W1, W2, BASELINE }, thresholds));
  }
  return results;
}
