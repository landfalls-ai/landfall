// specs/20261017-business-impact-v2 slice 3: peak levels for the record, and unmapped impact.
import { computeBusinessImpact, type ImpactInput } from '../src/impact';
import { PROCESS_IMPACT_REPORTED, projectPeakLevels } from '../src/impact-reports';
import type { ArchitectureElement, ArchitectureRelationship } from '../src/types';

const ev = (reportedBy: string, extra: Record<string, unknown>, processId = 'p') => ({ type: PROCESS_IMPACT_REPORTED, payload: { processId, reportedBy, ...extra } });

describe('projectPeakLevels', () => {
  it('keeps the worst level any standing report ever held, not the current one', () => {
    const peak = projectPeakLevels([ev('a', { level: 'full' }), ev('a', { level: 'restored' }), ev('b', { level: 'degraded' })]);
    expect(peak.get('p')).toBe('full');
  });
  it('ignores a withdrawn report and reports without a level', () => {
    const peak = projectPeakLevels([ev('a', { level: 'full' }), ev('a', { withdrawn: true }), ev('b', { level: 'partial' }), ev('c', {}, 'q')]);
    expect(peak.get('p')).toBe('partial');
    expect(peak.has('q')).toBe(false);
  });
  it('a member who withdrew and reported again counts with the new report', () => {
    expect(projectPeakLevels([ev('a', { level: 'full' }), ev('a', { withdrawn: true }), ev('a', { level: 'degraded' })]).get('p')).toBe('full');
  });
});

describe('unmapped impact', () => {
  const T = '2026-01-01T00:00:00Z';
  const el = (id: string, title: string, elementType: ArchitectureElement['elementType'], confidence: ArchitectureElement['confidence'] = 'established'): ArchitectureElement => ({
    id, tenantId: 't', elementType, externalKind: null, elementKey: id, title, summary: '', confidence, status: 'active', revision: 1,
    sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
  });
  const rel = (from: string, to: string): ArchitectureRelationship => ({
    id: `${from}>${to}`, tenantId: 't', fromElementId: from, toElementId: to, relationshipType: 'depends_on', relationshipKey: `${from}::${to}`,
    confidence: 'established', status: 'active', revision: 1, sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
  });
  const run = (over: Partial<ImpactInput>) =>
    computeBusinessImpact({
      elements: [el('api', 'payments-api', 'service'), el('p', 'Checkout', 'business_process'), el('w', 'Warehouse picking', 'business_process'), el('x', 'Payroll', 'business_process', 'unconfirmed')],
      relationships: [rel('p', 'api')],
      affectedElementIds: ['api'],
      reports: [],
      claims: [],
      profiles: {},
      ...over,
    });

  it('keeps a reported process no link reaches, labelled unmapped, with the process alone as its path', () => {
    const r = run({ reports: [{ processId: 'w', reportedBy: 'Dana', level: 'partial' }] });
    const w = r.entries.find((e) => e.title === 'Warehouse picking')!;
    expect(w).toMatchObject({ label: 'observed', established: true, path: ['Warehouse picking'], mapped: false, level: 'partial' });
    expect(r.entries.find((e) => e.title === 'Checkout')).not.toHaveProperty('mapped');
  });

  it('an unconfirmed process stays a working theory even when reported', () => {
    const r = run({ reports: [{ processId: 'x', reportedBy: 'Dana' }] });
    expect(r.entries.find((e) => e.title === 'Payroll')).toMatchObject({ established: false, mapped: false });
  });

  it('reports naming a technical element or an unknown id are ignored', () => {
    const r = run({ reports: [{ processId: 'api', reportedBy: 'Dana' }, { processId: 'nope', reportedBy: 'Dana' }] });
    expect(r.entries.some((e) => e.mapped === false)).toBe(false);
  });

  it('unmapped impact is reported even when nothing the incident touches reaches any process', () => {
    const r = run({ affectedElementIds: [], reports: [{ processId: 'w', reportedBy: 'Dana' }] });
    expect(r.state).toBe('impacted');
    expect(r.entries.map((e) => e.title)).toEqual(['Warehouse picking']);
  });
});
