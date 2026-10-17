import { businessImpactQueryOptions } from './useBusinessImpact';

describe('businessImpactQueryOptions', () => {
  const opts = businessImpactQueryOptions('acme', 'inc-1');
  const q = (data: unknown) => ({ state: { data } });

  it('stops polling and never goes stale once the feature is known to be off', () => {
    expect(opts.refetchInterval(q(null))).toBe(false);
    expect(opts.staleTime(q(null))).toBe(Infinity);
  });

  it('keeps the slow poll while the feature is on or the first answer is pending', () => {
    expect(opts.refetchInterval(q(undefined))).toBe(30_000);
    expect(opts.refetchInterval(q({ impact: {}, myReports: [] }))).toBe(30_000);
    expect(opts.staleTime(q(undefined))).toBe(0);
  });
});
