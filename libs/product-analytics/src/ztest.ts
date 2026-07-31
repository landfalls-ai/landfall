// ztest.ts — one-sided two-proportion z-test (research.md Decision 3, gate G6).
// Pure arithmetic, no dependency: the only gate that scales with sample size,
// so a step with 210 entries needs a bigger observed drop than one with
// 20,000 to clear the same z bar.

export interface ProportionSample {
  entries: number;
  conversions: number;
}

/**
 * One-sided two-proportion z, testing whether `window`'s conversion rate is
 * SIGNIFICANTLY LOWER than `baseline`'s (the only direction this detector
 * cares about — a significant INCREASE is never a "regression"). Returns 0
 * when the pooled variance is degenerate (e.g. zero entries) rather than NaN,
 * so callers can compare against `minZ` without a NaN special case.
 */
export function twoProportionZ(window: ProportionSample, baseline: ProportionSample): number {
  const { entries: n1, conversions: x1 } = window;
  const { entries: n2, conversions: x2 } = baseline;
  if (n1 <= 0 || n2 <= 0) return 0;

  const p1 = x1 / n1;
  const p2 = x2 / n2;
  const pooled = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (se === 0) return 0;

  // Positive z means the window's rate is BELOW the baseline's — a drop.
  const z = (p2 - p1) / se;
  return z;
}
