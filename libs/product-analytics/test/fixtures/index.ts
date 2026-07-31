// test/fixtures/index.ts — the canned scenarios T043 asks for: ok, regressed,
// low-volume, outage (upstream volume halved), recovered, and query-failure.
// Every fixture (except query-failure) is expressed as StepCounts[] for ONE
// step transition — `landing.cta_clicked>signup.completed` — evaluated
// against DEFAULT_THRESHOLDS. Numbers are chosen deliberately (see the inline
// comments) so each fixture trips exactly the gate(s) its name promises.
import { GOLDEN_PATH_FUNNEL_ID, GOLDEN_PATH_TRANSITIONS, type StepTransition } from '../../src/funnels';
import type { FunnelDataSource, StepCounts } from '../../src/ports';
import { computeWindows } from '../../src/windows';
import { DEFAULT_THRESHOLDS } from '../../src/thresholds';

export const FIXTURE_TRANSITION: StepTransition = GOLDEN_PATH_TRANSITIONS[1]; // landing.cta_clicked>signup.completed
export const FIXTURE_NOW = new Date('2026-07-31T00:00:00.000Z');
export const FIXTURE_WINDOWS = computeWindows(FIXTURE_NOW, DEFAULT_THRESHOLDS);

export type FixtureName = 'ok' | 'regressed' | 'low-volume' | 'outage' | 'recovered';

function counts(entries: number, conversions: number, window: (typeof FIXTURE_WINDOWS)['W1']): StepCounts {
  return { transition: FIXTURE_TRANSITION, window, entries, conversions };
}

/** Canned StepCounts[] for one of the five data-bearing fixtures. */
export function fixtureCounts(name: FixtureName): StepCounts[] {
  const { W1, W2, BASELINE } = FIXTURE_WINDOWS;

  switch (name) {
    case 'ok':
      // Healthy funnel: W1/W2 rates sit right next to the baseline rate — no
      // gate reads this as a meaningful drop (verdict: 'ok').
      return [
        counts(1000, 195, W1), // 19.5%
        counts(1000, 205, W2), // 20.5%
        counts(4000, 800, BASELINE), // 20.0%
      ];

    case 'regressed':
      // The exact worked example from contracts/watcher-issue.md §5: a
      // sustained, significant, volume-healthy drop in BOTH windows.
      return [
        counts(1204, 96, W1), // 7.97%
        counts(1131, 101, W2), // 8.93%
        counts(4880, 704, BASELINE), // 14.43%
      ];

    case 'low-volume':
      // Below the 200-entries-per-window floor (G1) in both windows, even
      // though the baseline itself is healthy — must read 'insufficient-data',
      // never 'regression' (FR-010, the "brand-new step" edge case).
      return [
        counts(50, 5, W1),
        counts(45, 4, W2),
        counts(4000, 800, BASELINE),
      ];

    case 'outage':
      // Upstream volume roughly HALVED against the baseline's per-window rate
      // (baseline 4880/4 = 1220/window; ~550 is well under the 50% floor),
      // but the CONVERSION RATE is unchanged (~14.4%) — a traffic event, not a
      // conversion regression. Must read 'volume-anomaly', never 'regression'.
      return [
        counts(550, 79, W1), // 14.36%
        counts(560, 81, W2), // 14.46%
        counts(4880, 704, BASELINE), // 14.43%
      ];

    case 'recovered':
      // A metric that has recovered to baseline-healthy rates — used to prove
      // the watcher files nothing for it (and, separately, that it has no
      // mechanism to close whatever issue tracked the earlier regression).
      return [
        counts(1200, 173, W1), // 14.4%
        counts(1150, 166, W2), // 14.4%
        counts(4880, 704, BASELINE), // 14.43%
      ];

    default: {
      const _exhaustive: never = name;
      throw new Error(`Unknown fixture: ${_exhaustive as string}`);
    }
  }
}

/** A fixture-backed `FunnelDataSource` fake — no network, ever. */
export function fakeSource(counts: StepCounts[]): FunnelDataSource {
  return {
    async fetchStepCounts() {
      return counts;
    },
  };
}

/** The `query-failure` scenario: the data source rejects, as a real PostHog
 * non-2xx/timeout/malformed response would (contracts/watcher-issue.md §2). */
export function failingSource(message = 'PostHog query failed (500)'): FunnelDataSource {
  return {
    async fetchStepCounts() {
      throw new Error(message);
    },
  };
}

export { GOLDEN_PATH_FUNNEL_ID };
