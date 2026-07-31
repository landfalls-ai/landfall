// ztest.spec.ts — the z value matches hand-computed reference numbers.
import { twoProportionZ } from '../src/ztest';

describe('twoProportionZ', () => {
  it('matches a hand-computed reference value', () => {
    // window: 100/1000 = 10%, baseline: 150/1000 = 15%.
    // pooled = 250/2000 = 0.125; se = sqrt(0.125*0.875*(1/1000+1/1000)) ≈ 0.0147902
    // z = (0.15 - 0.10) / 0.0147902 ≈ 3.3806
    const z = twoProportionZ({ entries: 1000, conversions: 100 }, { entries: 1000, conversions: 150 });
    expect(z).toBeCloseTo(3.3806, 2);
  });

  it('matches the contracts/watcher-issue.md §5 worked example (W2 vs baseline)', () => {
    // W2: 101/1131 = 8.93%, baseline: 704/4880 = 14.43%.
    const z = twoProportionZ({ entries: 1131, conversions: 101 }, { entries: 4880, conversions: 704 });
    expect(z).toBeGreaterThan(4.5);
    expect(z).toBeLessThan(5.5);
  });

  it('is 0 when the rates are identical', () => {
    const z = twoProportionZ({ entries: 500, conversions: 100 }, { entries: 500, conversions: 100 });
    expect(z).toBe(0);
  });

  it('is negative when the window rate is HIGHER than the baseline (an increase, not a drop)', () => {
    const z = twoProportionZ({ entries: 1000, conversions: 300 }, { entries: 1000, conversions: 100 });
    expect(z).toBeLessThan(0);
  });

  it('returns 0 (not NaN) for zero entries in either sample', () => {
    expect(twoProportionZ({ entries: 0, conversions: 0 }, { entries: 1000, conversions: 100 })).toBe(0);
    expect(twoProportionZ({ entries: 1000, conversions: 100 }, { entries: 0, conversions: 0 })).toBe(0);
  });

  it('grows with sample size for the same observed rates (more data -> more significant)', () => {
    const small = twoProportionZ({ entries: 210, conversions: 15 }, { entries: 840, conversions: 84 });
    const large = twoProportionZ({ entries: 21000, conversions: 1500 }, { entries: 84000, conversions: 8400 });
    expect(large).toBeGreaterThan(small);
  });
});
