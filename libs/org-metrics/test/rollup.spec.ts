// rollup.spec.ts — feature 047: rollupOrgMetrics, the aggregation half of
// computeOrgMetrics extracted so it can run over projection rows as well as
// freshly-folded timelines.
import { rollupOrgMetrics, type IncidentMetrics } from '../src';

function metrics(partial: Partial<IncidentMetrics> & { incidentId: string }): IncidentMetrics {
  return {
    openedAt: null,
    acknowledgedAt: null,
    resolvedAt: null,
    timeToAcknowledgeMs: null,
    timeToResolveMs: null,
    status: null,
    severity: null,
    open: true,
    ...partial,
  };
}

describe('rollupOrgMetrics (047)', () => {
  it('empty input yields totalIncidents: 0 with null means (not 0)', () => {
    const org = rollupOrgMetrics([], 0);
    expect(org).toEqual({
      totalIncidents: 0,
      openIncidents: 0,
      resolvedIncidents: 0,
      mttaMs: null,
      mttrMs: null,
      bySeverity: {},
      byStatus: {},
      excludedIncidentCount: 0,
    });
  });

  it('event-less incidents are counted and reported open', () => {
    const org = rollupOrgMetrics([metrics({ incidentId: 'i1', open: true })], 0);
    expect(org.totalIncidents).toBe(1);
    expect(org.openIncidents).toBe(1);
    expect(org.resolvedIncidents).toBe(0);
  });

  it('means ignore null durations rather than treating them as zero', () => {
    const org = rollupOrgMetrics(
      [
        metrics({ incidentId: 'i1', open: false, timeToResolveMs: 100 }),
        metrics({ incidentId: 'i2', open: false, timeToResolveMs: null }),
      ],
      0,
    );
    // mean of [100] = 100, NOT mean of [100, 0] = 50
    expect(org.mttrMs).toBe(100);
  });

  it('20260826-org-metrics-clarity FR-007: excludedIncidentCount passes through verbatim', () => {
    const org = rollupOrgMetrics([metrics({ incidentId: 'i1', open: true })], 5);
    expect(org.excludedIncidentCount).toBe(5);
  });
});
