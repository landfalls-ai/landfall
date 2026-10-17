import { computeBusinessImpact, type ImpactInput } from '../src/impact';
import type { ArchitectureElement, ArchitectureRelationship } from '../src/types';

const T = '2026-01-01T00:00:00Z';
const el = (id: string, title: string, elementType: ArchitectureElement['elementType'], confidence: ArchitectureElement['confidence'] = 'established'): ArchitectureElement => ({
  id, tenantId: 't', elementType, externalKind: null, elementKey: id, title, summary: '', confidence, status: 'active', revision: 1,
  sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
});
const rel = (from: string, to: string, confidence: ArchitectureRelationship['confidence'] = 'established'): ArchitectureRelationship => ({
  id: `${from}>${to}`, tenantId: 't', fromElementId: from, toElementId: to, relationshipType: 'depends_on', relationshipKey: `${from}::depends_on::${to}`,
  confidence, status: 'active', revision: 1, sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
});

function run(over: Partial<ImpactInput> & { procConfidence?: ArchitectureElement['confidence']; linkConfidence?: ArchitectureRelationship['confidence'] } = {}) {
  const { procConfidence, linkConfidence, ...rest } = over;
  return computeBusinessImpact({
    elements: [el('db', 'orders-db', 'data_store'), el('api', 'payments-api', 'service'), el('p', 'Checkout', 'business_process', procConfidence ?? 'established')],
    relationships: [rel('api', 'db'), rel('p', 'api', linkConfidence ?? 'established')],
    affectedElementIds: ['db'],
    reports: [],
    claims: [],
    profiles: {},
    ...rest,
  });
}

describe('computeBusinessImpact: labels and confidence', () => {
  it('a process reachable only through a dependency is at-risk and never established', () => {
    const [e] = run().entries;
    expect(e.label).toBe('at-risk');
    expect(e.established).toBe(false);
    expect(e.evidence).toEqual([]);
  });

  it('a member report makes it observed, with the reporter as evidence', () => {
    const [e] = run({ reports: [{ processId: 'p', reportedBy: 'Dana' }] }).entries;
    expect(e.label).toBe('observed');
    expect(e.established).toBe(true);
    expect(e.evidence).toEqual([{ kind: 'member-report', by: 'Dana' }]);
  });

  it('an admitted observation claim about the process makes it observed; established only if the claim is', () => {
    const weak = run({ claims: [{ processId: 'p', seq: 7, established: false }] }).entries[0];
    expect(weak.label).toBe('observed');
    expect(weak.established).toBe(false);
    const strong = run({ claims: [{ processId: 'p', seq: 7, established: true }] }).entries[0];
    expect(strong.established).toBe(true);
  });

  it('a report for a different process does not make this one observed', () => {
    const [e] = run({ reports: [{ processId: 'other', reportedBy: 'Dana' }] }).entries;
    expect(e.label).toBe('at-risk');
  });

  it('an inferred process or an inferred link keeps even an observed entry unestablished', () => {
    const r1 = run({ procConfidence: 'unconfirmed', reports: [{ processId: 'p', reportedBy: 'Dana' }] }).entries[0];
    expect(r1.label).toBe('observed');
    expect(r1.established).toBe(false);
    const r2 = run({ linkConfidence: 'unconfirmed', reports: [{ processId: 'p', reportedBy: 'Dana' }] }).entries[0];
    expect(r2.established).toBe(false);
  });

  it('sorts observed first, then established, then title', () => {
    const els = [el('db', 'orders-db', 'data_store'), el('a', 'Alpha', 'business_process'), el('b', 'Beta', 'business_process'), el('c', 'Gamma', 'business_process', 'unconfirmed')];
    const r = computeBusinessImpact({
      elements: els, relationships: [rel('a', 'db'), rel('b', 'db'), rel('c', 'db')], affectedElementIds: ['db'],
      reports: [{ processId: 'c', reportedBy: 'x' }, { processId: 'b', reportedBy: 'x' }], claims: [], profiles: {},
    });
    expect(r.entries.map((e) => e.title)).toEqual(['Beta', 'Gamma', 'Alpha']);
  });

  it('carries profile attributes', () => {
    const [e] = run({ profiles: { p: { owner: 'Payments', criticalityTier: 1, rtoMinutes: 30, workaround: null, affectedWho: null } } }).entries;
    expect(e.tier).toBe(1);
    expect(e.rtoMinutes).toBe(30);
    expect(e.owner).toBe('Payments');
  });
});
