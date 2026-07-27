import { computeBurnRate } from '../src/burn-rate';
import { DEFAULT_WINDOWS, FAST_WINDOW, SLOW_WINDOW } from '../src/windows';
import type { SloDefinition } from '../src/types';

// 99.9% objective / 30-day window, matching spec.md's US2 acceptance scenarios.
const DEF: SloDefinition = { id: 'slo-1', objectiveBps: 9990, windowDays: 30 };
const NOW = '2026-07-27T10:00:00.000Z';

describe('computeBurnRate', () => {
  it('reports a fast burn: high multiple + breach projected in hours (US2#1)', () => {
    const result = computeBurnRate({
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      // 10% error rate in both the fast and slow lookbacks -> ~100x burn (allowed rate 0.1%).
      samplesByWindow: {
        fast: { total: 1000, bad: 100 },
        slow: { total: 1000, bad: 100 },
      },
      sloWindowSample: { total: 100_000, bad: 10 }, // budget barely touched so far this window
      evaluatedAt: NOW,
      stale: false,
      provenance: [],
    });

    expect(result.burnMultiple).not.toBeNull();
    expect(result.burnMultiple!).toBeGreaterThan(10); // "well above 1x"
    expect(result.projectedBreachMs).not.toBeNull();
    const hours = result.projectedBreachMs! / (60 * 60 * 1000);
    expect(hours).toBeGreaterThan(0);
    expect(hours).toBeLessThan(24); // "on the order of hours, not weeks"
  });

  it('reports a slow burn: modest multiple + breach projected in days, distinguishable from fast burn (US2#2)', () => {
    const result = computeBurnRate({
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      // 0.5% error rate sustained -> 5x burn (allowed rate 0.1%).
      samplesByWindow: {
        fast: { total: 1000, bad: 5 },
        slow: { total: 1000, bad: 5 },
      },
      sloWindowSample: { total: 100_000, bad: 10 },
      evaluatedAt: NOW,
      stale: false,
      provenance: [],
    });

    expect(result.burnMultiple).not.toBeNull();
    expect(result.burnMultiple!).toBeGreaterThan(1);
    expect(result.burnMultiple!).toBeLessThan(10); // "modestly above 1x", not the fast-burn magnitude
    expect(result.projectedBreachMs).not.toBeNull();
    const days = result.projectedBreachMs! / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(1); // "on the order of days"
  });

  it('is distinguishable: the fast-burn projected breach is far sooner than the slow-burn one', () => {
    const fast = computeBurnRate({
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      samplesByWindow: { fast: { total: 1000, bad: 100 }, slow: { total: 1000, bad: 100 } },
      sloWindowSample: { total: 100_000, bad: 10 },
      evaluatedAt: NOW,
      stale: false,
      provenance: [],
    });
    const slow = computeBurnRate({
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      samplesByWindow: { fast: { total: 1000, bad: 5 }, slow: { total: 1000, bad: 5 } },
      sloWindowSample: { total: 100_000, bad: 10 },
      evaluatedAt: NOW,
      stale: false,
      provenance: [],
    });

    expect(fast.projectedBreachMs!).toBeLessThan(slow.projectedBreachMs!);
  });

  it('reports no burn: multiple at/below 1x, no projected breach (US2#3)', () => {
    const result = computeBurnRate({
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      // 0.05% error rate <= 0.1% allowed -> 0.5x burn.
      samplesByWindow: {
        fast: { total: 10_000, bad: 5 },
        slow: { total: 10_000, bad: 5 },
      },
      sloWindowSample: { total: 100_000, bad: 50 },
      evaluatedAt: NOW,
      stale: false,
      provenance: [],
    });

    expect(result.burnMultiple).not.toBeNull();
    expect(result.burnMultiple!).toBeLessThanOrEqual(1);
    expect(result.projectedBreachMs).toBeNull();
    expect(result.remainingBudgetFraction).not.toBeNull();
    expect(result.remainingBudgetFraction!).toBeGreaterThan(0);
  });

  it('is deterministic: identical input produces identical output (US2#4, SC-001)', () => {
    const input = {
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      samplesByWindow: { fast: { total: 1000, bad: 42 }, slow: { total: 4000, bad: 90 } },
      sloWindowSample: { total: 200_000, bad: 300 },
      evaluatedAt: NOW,
      stale: false,
      provenance: [{ source: 'cloudwatch', operation: 'getMetricStatistics', fetchedAt: NOW }],
    };

    const a = computeBurnRate(input);
    const b = computeBurnRate(input);
    expect(a).toEqual(b);
  });

  it('reports a window as indeterminate rather than fabricating a number (US2#5, Edge Cases)', () => {
    const result = computeBurnRate({
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      // fast window has no data at all.
      samplesByWindow: {
        fast: { total: 0, bad: 0 },
        slow: { total: 1000, bad: 5 },
      },
      sloWindowSample: { total: 100_000, bad: 10 },
      evaluatedAt: NOW,
      stale: false,
      provenance: [],
    });

    const fastResult = result.windows.find((w) => w.window.label === 'fast')!;
    expect(fastResult.indeterminate).toBe(true);
    expect(fastResult.burnMultiple).toBeNull();

    const slowResult = result.windows.find((w) => w.window.label === 'slow')!;
    expect(slowResult.indeterminate).toBe(false);
    // headline still reflects the one valid window rather than going null.
    expect(result.burnMultiple).not.toBeNull();
  });

  it('reports the whole SLO as indeterminate when the full-window sample is missing', () => {
    const result = computeBurnRate({
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      samplesByWindow: { fast: { total: 1000, bad: 5 }, slow: { total: 1000, bad: 5 } },
      sloWindowSample: null,
      evaluatedAt: NOW,
      stale: false,
      provenance: [],
    });

    expect(result.remainingBudgetFraction).toBeNull();
  });

  it('treats exactly 1x burn as "at budget," not yet a breach (Edge Cases boundary)', () => {
    const result = computeBurnRate({
      definition: DEF,
      windows: DEFAULT_WINDOWS,
      // 0.1% error rate == allowed rate exactly -> burnMultiple === 1.
      samplesByWindow: {
        fast: { total: 100_000, bad: 100 },
        slow: { total: 100_000, bad: 100 },
      },
      sloWindowSample: { total: 100_000, bad: 100 },
      evaluatedAt: NOW,
      stale: false,
      provenance: [],
    });

    expect(result.burnMultiple).toBe(1);
    expect(result.remainingBudgetFraction).toBe(0);
    expect(result.projectedBreachMs).toBeNull(); // at budget, not a breach
  });

  it('uses the fast (1h/5m) and slow (6h/30m) window pairing by default', () => {
    expect(FAST_WINDOW.longMs).toBe(60 * 60 * 1000);
    expect(FAST_WINDOW.shortMs).toBe(5 * 60 * 1000);
    expect(SLOW_WINDOW.longMs).toBe(6 * 60 * 60 * 1000);
    expect(SLOW_WINDOW.shortMs).toBe(30 * 60 * 1000);
  });
});
