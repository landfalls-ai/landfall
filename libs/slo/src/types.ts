// types.ts — pure data shapes for the SLO / burn-rate engine (feature 032, Slice A+B
// of GitHub issue #107). No I/O, no framework dependency (mirrors libs/org-metrics).

/** The objective this SLO targets, plus the good/bad field mapping into a signal's
 * RAW response shape (Clarifications: caller-supplied, no platform-side normalization). */
export interface SloDefinition {
  id: string;
  /** Objective as basis points, e.g. 9990 = 99.90%. */
  objectiveBps: number;
  /** Rolling SLO window, in days, e.g. 30. */
  windowDays: number;
}

/** One burn-rate window pairing (e.g. "fast": 1h long / 5m short). */
export interface BurnWindow {
  label: string;
  longMs: number;
  shortMs: number;
}

/** Good/bad counts observed within one window lookback. */
export interface WindowSample {
  total: number;
  bad: number;
}

/** Per-window burn-rate outcome. `burnMultiple` is null when indeterminate. */
export interface WindowResult {
  window: BurnWindow;
  burnMultiple: number | null;
  indeterminate: boolean;
}

/** Provenance of the read(s) a `BurnRateResult` was computed from. */
export interface BurnRateProvenance {
  source: string;
  operation: string;
  fetchedAt: string;
}

/** The evaluator's output for one SLO at one point in time. Ephemeral/derived —
 * NOT itself an event-sourced fact (see spec.md Clarifications). */
export interface BurnRateResult {
  sloId: string;
  evaluatedAt: string;
  /** Remaining error budget as a fraction (0..1) of the objective's allowed budget,
   * or null when indeterminate for the whole SLO window. */
  remainingBudgetFraction: number | null;
  windows: WindowResult[];
  /** Headline burn multiple — the worst (max) across windows, or null. */
  burnMultiple: number | null;
  /** Projected ms until budget exhaustion at the current burn rate, or null
   * ("not projected to breach" — burn at/below 1x, or indeterminate). */
  projectedBreachMs: number | null;
  /** True when the underlying signal read was partial/unavailable this tick. */
  stale: boolean;
  provenance: BurnRateProvenance[];
}

/** Windowed samples keyed by the `BurnWindow.label` they were computed for. */
export type SamplesByWindow = Record<string, WindowSample>;
