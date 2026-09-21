// `WidgetEntityRef` is a re-declaration, and this suite is what keeps it honest.
//
// This package CANNOT import `@landfall/contracts`: the dependency runs the other way
// (three contracts DTOs import `@landfall/widget-catalog`). So the entity shape a widget
// payload carries is declared structurally here, and `@landfall/contracts` remains the
// source of record for the vocabulary. A drift between the two would mean a widget
// accepting an entity the rest of the platform refuses, or the reverse, which is exactly
// the class of bug that made three incompatible entity shapes in the first place
// (feature 20260921-112107 folded those into one).
//
// The import below is TEST-ONLY and deliberate. It must never move into `src/`.
import { EntityRefSchema, entityKey, type EntityRef } from '@landfall/contracts';
import { validateWidgetData, type WidgetEntityRef } from '../src';

describe('WidgetEntityRef stays compatible with the contracts EntityRef', () => {
  it('is assignable in both directions for the fields it carries', () => {
    const fromContracts: EntityRef = { kind: 'cloudfront_distribution', id: 'E123ABC', label: 'checkout CDN' };
    const asWidget: WidgetEntityRef = fromContracts;
    const backAgain: EntityRef = asWidget;
    expect(entityKey(backAgain)).toBe('cloudfront_distribution:E123ABC');
  });

  const graphWith = (entity: unknown) => validateWidgetData('graph', { nodes: [{ id: 'a', label: 'a', entity }], edges: [] }).ok;

  it('accepts exactly what EntityRefSchema accepts', () => {
    for (const ref of [
      { kind: 'service', id: 'checkout' },
      { kind: 'log_group', id: '/landfall/cloudfront/E123ABC' },
      { kind: 'nats_consumer', id: 'orders' }, // open vocabulary, both sides
      { kind: 'a'.repeat(40), id: 'x' },
      { kind: 'service', id: 'x'.repeat(512) },
      { kind: 'service', id: 'x', label: 'y'.repeat(200) },
    ]) {
      expect(EntityRefSchema.safeParse(ref).success).toBe(true);
      expect(graphWith(ref)).toBe(true);
    }
  });

  it('rejects exactly what EntityRefSchema rejects', () => {
    for (const ref of [
      { kind: 'Service', id: 'x' }, // upper case
      { kind: '1service', id: 'x' }, // leading digit
      { kind: 'a'.repeat(41), id: 'x' }, // kind too long
      { kind: 'service', id: '' }, // empty id
      { kind: 'service', id: 'x'.repeat(513) }, // id too long
      { kind: 'service', id: 'x', label: 'y'.repeat(201) }, // label too long
      { kind: 'service', id: 'x', extra: 1 }, // closed
    ]) {
      expect(EntityRefSchema.safeParse(ref).success).toBe(false);
      expect(graphWith(ref)).toBe(false);
    }
  });

  it('does not carry relations, and refuses a payload that tries to', () => {
    // A widget payload NAMES things; the relation chain belongs to the incident record,
    // which the resource page already reads. Contracts accepts relations, this does not,
    // and that asymmetry is deliberate rather than drift.
    const withRelations = { kind: 'service', id: 'checkout', relations: [{ kind: 'database', id: 'orders' }] };
    expect(EntityRefSchema.safeParse(withRelations).success).toBe(true);
    expect(graphWith(withRelations)).toBe(false);
  });
});
