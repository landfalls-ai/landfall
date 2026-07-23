// health-freshness.spec.ts — feature 019d: pure staleness classification.
import { DEFAULT_STALE_AFTER_MS, healthFreshness } from '../src';

const NOW = 1_700_000_000_000;

describe('healthFreshness (019d)', () => {
  it('never checked → "never", age null', () => {
    expect(healthFreshness(null, NOW)).toEqual({ freshness: 'never', ageMs: null });
    expect(healthFreshness(undefined, NOW)).toEqual({ freshness: 'never', ageMs: null });
    expect(healthFreshness('not-a-date', NOW)).toEqual({ freshness: 'never', ageMs: null });
  });

  it('recent check within the window → "fresh"', () => {
    const checkedAt = new Date(NOW - 60_000).toISOString();
    const r = healthFreshness(checkedAt, NOW);
    expect(r.freshness).toBe('fresh');
    expect(r.ageMs).toBe(60_000);
  });

  it('older than the window → "stale"', () => {
    const checkedAt = new Date(NOW - (DEFAULT_STALE_AFTER_MS + 1000)).toISOString();
    expect(healthFreshness(checkedAt, NOW).freshness).toBe('stale');
  });

  it('custom window is honored', () => {
    const checkedAt = new Date(NOW - 5000).toISOString();
    expect(healthFreshness(checkedAt, NOW, 1000).freshness).toBe('stale');
    expect(healthFreshness(checkedAt, NOW, 10_000).freshness).toBe('fresh');
  });

  it('future timestamp is clamped to age 0 (fresh)', () => {
    const checkedAt = new Date(NOW + 60_000).toISOString();
    expect(healthFreshness(checkedAt, NOW)).toEqual({ freshness: 'fresh', ageMs: 0 });
  });
});
