import { computeBusinessImpact, IMPACT_LIMITS, type ImpactInput } from '../src/impact';
import type { ArchitectureElement, ArchitectureRelationship } from '../src/types';

let n = 0;
const id = (p: string) => `${p}-${String(++n).padStart(4, '0')}`;

function el(title: string, elementType: ArchitectureElement['elementType'], over: Partial<ArchitectureElement> = {}): ArchitectureElement {
  return {
    id: over.id ?? id('el'),
    tenantId: 't',
    elementType,
    externalKind: null,
    elementKey: title.toLowerCase().replace(/\s+/g, '-'),
    title,
    summary: '',
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIds: [],
    lastObservedAt: '2026-01-01T00:00:00Z',
    humanCorrected: false,
    createdByUserId: null,
    createdByName: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...over,
  };
}
function link(from: ArchitectureElement, to: ArchitectureElement, over: Partial<ArchitectureRelationship> = {}): ArchitectureRelationship {
  return {
    id: id('rel'),
    tenantId: 't',
    fromElementId: from.id,
    toElementId: to.id,
    relationshipType: 'depends_on',
    relationshipKey: `${from.id}::depends_on::${to.id}`,
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIds: [],
    lastObservedAt: '2026-01-01T00:00:00Z',
    humanCorrected: false,
    createdByUserId: null,
    createdByName: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...over,
  };
}
const base = (over: Partial<ImpactInput>): ImpactInput => ({ elements: [], relationships: [], affectedElementIds: [], reports: [], claims: [], profiles: {}, ...over });

describe('computeBusinessImpact: traversal', () => {
  const db = el('orders-db', 'data_store');
  const api = el('payments-api', 'service');
  const checkout = el('Checkout', 'business_process');
  const tracking = el('Order tracking', 'business_process');
  const rels = [link(api, db), link(checkout, api), link(tracking, api)];
  const elements = [db, api, checkout, tracking];

  it('reaches a process through a 3 hop chain and lists each process once with its path', () => {
    const r = computeBusinessImpact(base({ elements, relationships: rels, affectedElementIds: [db.id] }));
    expect(r.state).toBe('impacted');
    expect(r.entries.map((e) => e.title)).toEqual(['Checkout', 'Order tracking']);
    expect(r.entries[0].path).toEqual(['Checkout', 'payments-api', 'orders-db']);
    expect(r.entries.every((e) => e.label === 'at-risk')).toBe(true);
    expect(r.affectedResourceCount).toBe(1);
  });

  it('lists a process once when two affected resources both reach it, using the shortest path', () => {
    const r = computeBusinessImpact(base({ elements, relationships: rels, affectedElementIds: [db.id, api.id] }));
    const c = r.entries.filter((e) => e.title === 'Checkout');
    expect(c).toHaveLength(1);
    expect(c[0].path).toEqual(['Checkout', 'payments-api']);
  });

  it('terminates on a dependency cycle', () => {
    const a = el('a', 'service');
    const b = el('b', 'service');
    const p = el('P', 'business_process');
    const r = computeBusinessImpact(base({ elements: [a, b, p], relationships: [link(a, b), link(b, a), link(p, a)], affectedElementIds: [b.id] }));
    expect(r.entries.map((e) => e.title)).toEqual(['P']);
  });

  it('skips deleted elements and deleted links', () => {
    const dead = link(checkout, api, { status: 'deleted' });
    const r = computeBusinessImpact(base({ elements, relationships: [link(api, db), dead], affectedElementIds: [db.id] }));
    expect(r.state).toBe('none-mapped');
    const gone = el('Gone', 'business_process', { status: 'deleted' });
    const r2 = computeBusinessImpact(base({ elements: [db, api, gone], relationships: [link(api, db), link(gone, api)], affectedElementIds: [db.id] }));
    expect(r2.entries).toHaveLength(0);
  });

  it('follows a process that depends on another process', () => {
    const payroll = el('Payroll run', 'business_process');
    const close = el('Month end close', 'business_process');
    const r = computeBusinessImpact(base({ elements: [db, api, payroll, close], relationships: [link(api, db), link(payroll, api), link(close, payroll)], affectedElementIds: [db.id] }));
    expect(r.entries.map((e) => e.title)).toEqual(['Month end close', 'Payroll run']);
    expect(r.entries[0].path).toEqual(['Month end close', 'Payroll run', 'payments-api', 'orders-db']);
  });

  it('reports not-known with no processes and none-mapped when none is reached', () => {
    expect(computeBusinessImpact(base({ elements: [db, api], relationships: [link(api, db)], affectedElementIds: [db.id] })).state).toBe('not-known');
    expect(computeBusinessImpact(base({ elements, relationships: rels, affectedElementIds: [] })).state).toBe('none-mapped');
    const lonely = el('lonely', 'service');
    expect(computeBusinessImpact(base({ elements: [...elements, lonely], relationships: rels, affectedElementIds: [lonely.id] })).state).toBe('none-mapped');
  });

  it('ignores affected ids that are not live elements of the map', () => {
    const r = computeBusinessImpact(base({ elements, relationships: rels, affectedElementIds: ['nope', db.id, db.id] }));
    expect(r.affectedResourceCount).toBe(1);
  });

  it('is independent of input order', () => {
    const expected = JSON.stringify(computeBusinessImpact(base({ elements, relationships: rels, affectedElementIds: [db.id] })));
    for (let i = 0; i < 100; i++) {
      const shuffle = <T,>(a: T[]) => a.map((v) => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
      const got = JSON.stringify(computeBusinessImpact(base({ elements: shuffle(elements), relationships: shuffle(rels), affectedElementIds: [db.id] })));
      expect(got).toBe(expected);
    }
  });

  it('is byte identical when called twice', () => {
    const a = JSON.stringify(computeBusinessImpact(base({ elements, relationships: rels, affectedElementIds: [db.id] })));
    const b = JSON.stringify(computeBusinessImpact(base({ elements, relationships: rels, affectedElementIds: [db.id] })));
    expect(a).toBe(b);
  });
});

describe('computeBusinessImpact: bounds', () => {
  it('caps entries and says how many were omitted', () => {
    const db = el('db', 'data_store');
    const procs = Array.from({ length: IMPACT_LIMITS.maxEntries + 5 }, (_, i) => el(`Process ${String(i).padStart(3, '0')}`, 'business_process'));
    const r = computeBusinessImpact(base({ elements: [db, ...procs], relationships: procs.map((p) => link(p, db)), affectedElementIds: [db.id] }));
    expect(r.entries).toHaveLength(IMPACT_LIMITS.maxEntries);
    expect(r.truncated).toBe(true);
    expect(r.omittedCount).toBe(5);
  });

  it('stops at the depth cap and flags truncation', () => {
    const chain = Array.from({ length: IMPACT_LIMITS.maxDepth + 3 }, (_, i) => el(`s${i}`, 'service'));
    const p = el('Deep', 'business_process');
    const rels = chain.slice(1).map((c, i) => link(c, chain[i]));
    rels.push(link(p, chain[chain.length - 1]));
    const r = computeBusinessImpact(base({ elements: [...chain, p], relationships: rels, affectedElementIds: [chain[0].id] }));
    expect(r.entries).toHaveLength(0);
    expect(r.truncated).toBe(true);
  });
});
