// observation.spec.ts: specs/20261002-second-brain-learning-cycle (FR-017,
// FR-018). The two pure decisions behind `observeFromIncident`: which
// existing element an incident's resource is, and what an observation may do
// to it. The store applies them; nothing else decides.
import { decideObservation, findObservedElement } from '../src/matching';

type Row = { id: string; elementKey: string; title: string; status: 'active' | 'conflicted' | 'deleted' };
const el = (id: string, elementKey: string, title: string, status: Row['status'] = 'active'): Row => ({ id, elementKey, title, status });

describe('findObservedElement (key, then normalized key, then title)', () => {
  const elements = [
    el('a', 'aws:ecs:checkout-api', 'checkout-api'),
    el('b', 'orders db', 'Orders database'),
    el('c', 'E123ABC', 'CloudFront (checkout)'),
  ];

  it('matches the key exactly as stored, case included', () => {
    expect(findObservedElement(elements, { key: 'E123ABC', title: 'anything' })?.id).toBe('c');
  });

  it('matches a key that differs only in case and spacing', () => {
    expect(findObservedElement(elements, { key: '  Orders   DB ', title: 'x' })?.id).toBe('b');
    expect(findObservedElement(elements, { key: 'e123abc', title: 'x' })?.id).toBe('c');
  });

  it('falls back to the title, so a provider-namespaced element is not duplicated', () => {
    expect(findObservedElement(elements, { key: 'checkout-api', title: 'checkout-api' })?.id).toBe('a');
    expect(findObservedElement(elements, { key: 'orders-database', title: 'orders   DATABASE' })?.id).toBe('b');
  });

  it('matches nothing when neither key nor title is known', () => {
    expect(findObservedElement(elements, { key: 'billing-api', title: 'Billing API' })).toBeUndefined();
    expect(findObservedElement([], { key: 'x', title: 'x' })).toBeUndefined();
  });

  it('prefers a row that still exists over a deleted one of the same key, and still reports a deleted-only match', () => {
    const both = [el('gone', 'cache', 'Cache', 'deleted'), el('live', 'cache', 'Cache')];
    expect(findObservedElement(both, { key: 'cache', title: 'Cache' })?.id).toBe('live');
    expect(findObservedElement([el('gone', 'cache', 'Cache', 'deleted')], { key: 'cache', title: 'Cache' })?.id).toBe('gone');
  });
});

describe('decideObservation (an observation may only add)', () => {
  it('creates when the map does not hold the row', () => {
    expect(decideObservation(undefined)).toEqual({ kind: 'create' });
  });

  it('observes an existing row, conflicted included: the open conflict is a person\'s to resolve, the sighting is still a fact', () => {
    expect(decideObservation({ status: 'active', humanCorrected: false })).toEqual({ kind: 'observe' });
    expect(decideObservation({ status: 'conflicted', humanCorrected: false })).toEqual({ kind: 'observe' });
  });

  it('never touches a row a person corrected: evidence is recorded beside it', () => {
    expect(decideObservation({ status: 'active', humanCorrected: true })).toEqual({ kind: 'evidence_only' });
  });

  it('skips a deleted row, corrected or not: learning does not bring it back', () => {
    expect(decideObservation({ status: 'deleted', humanCorrected: false })).toEqual({ kind: 'skip' });
    expect(decideObservation({ status: 'deleted', humanCorrected: true })).toEqual({ kind: 'skip' });
  });

  it('never decides a revise or a conflict', () => {
    const kinds = [undefined, { status: 'active' as const, humanCorrected: false }, { status: 'active' as const, humanCorrected: true }, { status: 'deleted' as const, humanCorrected: false }].map((r) => decideObservation(r).kind);
    expect(kinds).toEqual(['create', 'observe', 'evidence_only', 'skip']);
  });
});
