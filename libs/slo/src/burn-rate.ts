// burn-rate.ts — the pure, deterministic multi-window burn-rate calculator
// (feature 032, Slice A+B of GitHub issue #107). No I/O, no clock reads, no
// randomness: every timestamp is a caller-supplied argument. This is what makes
// the "same input -> same output" reproducibility guarantee (spec SC-001) hold.
import type {
  BurnRateProvenance,
  BurnRateResult,
  BurnWindow,
  SamplesByWindow,
  SloDefinition,
  WindowResult,
  WindowSample,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const BASIS_POINTS = 10_000;

/** The fraction of requests the SLO allows to fail, e.g. objectiveBps=9990 -> 0.001. */
function allowedErrorRate(def: SloDefinition): number {
  return (BASIS_POINTS - def.objectiveBps) / BASIS_POINTS;
}

/** Burn multiple for one window's sample: how many times faster than the
 * sustainable (budget-lasts-exactly-`windowDays`) rate we are currently
 * consuming budget. `null` when the window has no data (indeterminate). */
function windowBurnMultiple(def: SloDefinition, sample: WindowSample | undefined): number | null {
  if (!sample || sample.total <= 0) return null;
  const observedErrorRate = sample.bad / sample.total;
  const allowed = allowedErrorRate(def);
  if (allowed <= 0) return null; // a 100%-objective SLO allows zero error budget
  return observedErrorRate / allowed;
}

function computeWindowResults(
  def: SloDefinition,
  windows: BurnWindow[],
  samplesByWindow: SamplesByWindow,
): WindowResult[] {
  return windows.map((window) => {
    const sample = samplesByWindow[window.label];
    const burnMultiple = windowBurnMultiple(def, sample);
    return { window, burnMultiple, indeterminate: burnMultiple === null };
  });
}

/** Worst-case (max) burn multiple across the non-indeterminate windows, or null
 * when every window is indeterminate. */
function headlineBurnMultiple(windows: WindowResult[]): number | null {
  const values = windows
    .map((w) => w.burnMultiple)
    .filter((v): v is number => v !== null);
  if (values.length === 0) return null;
  return Math.max(...values);
}

/** Remaining budget as a fraction (0..1) of the full SLO-window allowed budget,
 * derived from a sample spanning the whole rolling `windowDays` period. `null`
 * when that sample is missing/empty (indeterminate — never fabricated, FR-005). */
function remainingBudgetFraction(def: SloDefinition, sloWindowSample: WindowSample | null): number | null {
  if (!sloWindowSample || sloWindowSample.total <= 0) return null;
  const allowed = allowedErrorRate(def);
  if (allowed <= 0) return null;
  const observedErrorRate = sloWindowSample.bad / sloWindowSample.total;
  const consumedFraction = observedErrorRate / allowed; // == the whole-window burn multiple
  return clamp01(1 - consumedFraction);
}

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** Projected ms until the budget is exhausted at the current headline burn
 * rate, or `null` ("not projected to breach") when burn is at/below 1x (the
 * budget replenishes at least as fast as it's consumed) or when the inputs
 * needed to project are indeterminate. Exactly 1x is "at budget," not a
 * breach (spec Edge Cases boundary). */
function projectBreach(
  def: SloDefinition,
  burnMultiple: number | null,
  remaining: number | null,
): number | null {
  if (burnMultiple === null || remaining === null) return null;
  if (burnMultiple <= 1) return null;
  const windowDurationMs = def.windowDays * DAY_MS;
  return Math.round((remaining * windowDurationMs) / burnMultiple);
}

export interface ComputeBurnRateInput {
  definition: SloDefinition;
  /** The window pairing to evaluate (defaults to fast+slow — see windows.ts). */
  windows: BurnWindow[];
  /** Per-window samples (short-lookback), used for spike detection. */
  samplesByWindow: SamplesByWindow;
  /** A sample spanning the whole rolling SLO window, used for remaining-budget
   * accounting. `null` when unavailable (reported as indeterminate, not zero). */
  sloWindowSample: WindowSample | null;
  /** Evaluation timestamp (ISO 8601) — caller-supplied for purity. */
  evaluatedAt: string;
  /** True when any underlying signal read was partial/unavailable this tick. */
  stale: boolean;
  provenance: BurnRateProvenance[];
}

/**
 * Compute a {@link BurnRateResult} for one SLO. Pure: identical input always
 * produces an identical (deep-equal) output (spec SC-001) — no clock reads, no
 * I/O, no randomness beyond the timestamps already present in the input.
 */
export function computeBurnRate(input: ComputeBurnRateInput): BurnRateResult {
  const { definition, windows, samplesByWindow, sloWindowSample, evaluatedAt, stale, provenance } = input;

  const windowResults = computeWindowResults(definition, windows, samplesByWindow);
  const burnMultiple = headlineBurnMultiple(windowResults);
  const remaining = remainingBudgetFraction(definition, sloWindowSample);
  const projectedBreachMs = projectBreach(definition, burnMultiple, remaining);

  return {
    sloId: definition.id,
    evaluatedAt,
    remainingBudgetFraction: remaining,
    windows: windowResults,
    burnMultiple,
    projectedBreachMs,
    stale,
    provenance,
  };
}
