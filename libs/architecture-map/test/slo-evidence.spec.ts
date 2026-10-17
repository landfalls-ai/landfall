// specs/20261017-business-impact-v2 slice 2: a bound SLO burning fast as evidence.
import { computeBusinessImpact, type ImpactInput } from '../src/impact';
import { PROCESS_SLO_BURN_OBSERVED, SLO_BURN_THRESHOLDS, projectSloBurnEvidence, sloBurnCrossing } from '../src/slo-evidence';
import type { ArchitectureElement, ArchitectureRelationship } from '../src/types';

describe('sloBurnCrossing', () => {
  it('uses the SRE workbook thresholds, fast window first', () => {
    expect(SLO_BURN_THRESHOLDS).toEqual({ fast: 14.4, slow: 6 });
    expect(sloBurnCrossing([{ label: 'fast', burnMultiple: 20 }, { label: 'slow', burnMultiple: 8 }])).toEqual({ window: 'fast', burnMultiple: 20 });
    expect(sloBurnCrossing([{ label: 'fast', burnMultiple: 3 }, { label: 'slow', burnMultiple: 6 }])).toEqual({ window: 'slow', burnMultiple: 6 });
  });
  it('does not cross below the thresholds, on indeterminate windows, or on nonsense', () => {
    expect(sloBurnCrossing([{ label: 'fast', burnMultiple: 14.3 }, { label: 'slow', burnMultiple: 5.9 }])).toBeNull();
    expect(sloBurnCrossing([{ label: 'fast', burnMultiple: null }])).toBeNull();
    expect(sloBurnCrossing([{ label: 'fast', burnMultiple: Infinity }])).toBeNull();
    expect(sloBurnCrossing([])).toBeNull();
  });
  it('rounds the recorded multiple to one decimal', () => {
    expect(sloBurnCrossing([{ label: 'fast', burnMultiple: 16.6666 }])?.burnMultiple).toBe(16.7);
  });
});

describe('projectSloBurnEvidence', () => {
  const ev = (payload: Record<string, unknown>) => ({ type: PROCESS_SLO_BURN_OBSERVED, payload });
  it('keeps the first observation per process and SLO and ignores malformed rows', () => {
    const r = projectSloBurnEvidence([
      ev({ processId: 'p', sloId: 's', sloName: 'checkout-availability', burnMultiple: 20, window: 'fast', authoritative: true }),
      ev({ processId: 'p', sloId: 's', sloName: 'checkout-availability', burnMultiple: 40, window: 'fast', authoritative: true }),
      ev({ processId: 'p', sloId: 's2', burnMultiple: 'lots', window: 'fast' }),
      ev({ processId: 'p', sloId: 's3', burnMultiple: 7, window: 'weekly' }),
      { type: 'process.impact_reported', payload: { processId: 'p' } },
    ]);
    expect(r).toEqual([{ processId: 'p', sloId: 's', sloName: 'checkout-availability', burnMultiple: 20, window: 'fast', authoritative: true }]);
  });
  it('a missing authoritative flag reads as not authoritative', () => {
    expect(projectSloBurnEvidence([ev({ processId: 'p', sloId: 's', burnMultiple: 7, window: 'slow' })])[0]).toMatchObject({ authoritative: false, sloName: 'an SLO' });
  });
});

describe('computeBusinessImpact with SLO evidence', () => {
  const T = '2026-01-01T00:00:00Z';
  const el = (id: string, title: string, elementType: ArchitectureElement['elementType']): ArchitectureElement => ({
    id, tenantId: 't', elementType, externalKind: null, elementKey: id, title, summary: '', confidence: 'established', status: 'active', revision: 1,
    sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
  });
  const rel = (from: string, to: string): ArchitectureRelationship => ({
    id: `${from}>${to}`, tenantId: 't', fromElementId: from, toElementId: to, relationshipType: 'depends_on', relationshipKey: `${from}::${to}`,
    confidence: 'established', status: 'active', revision: 1, sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
  });
  const run = (over: Partial<ImpactInput>) =>
    computeBusinessImpact({ elements: [el('api', 'payments-api', 'service'), el('p', 'Checkout', 'business_process')], relationships: [rel('p', 'api')], affectedElementIds: ['api'], reports: [], claims: [], profiles: {}, ...over });

  it('a burning SLO makes the process observed but a working theory unless the binding is authoritative', () => {
    const [e] = run({ signals: [{ processId: 'p', sloName: 'checkout-availability', burnMultiple: 20, window: 'fast', authoritative: false }] }).entries;
    expect(e).toMatchObject({ label: 'observed', established: false });
    expect(e.evidence).toEqual([{ kind: 'slo-burn', slo: 'checkout-availability', burnMultiple: 20, window: 'fast', authoritative: false }]);
  });

  it('an authoritative binding can establish it', () => {
    const [e] = run({ signals: [{ processId: 'p', sloName: 'checkout-availability', burnMultiple: 20, window: 'fast', authoritative: true }] }).entries;
    expect(e).toMatchObject({ label: 'observed', established: true });
  });

  it('without signals the result is unchanged', () => {
    expect(JSON.stringify(run({}))).toBe(JSON.stringify(run({ signals: [] })));
  });
});
