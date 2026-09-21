// The topology builder is pure, so it is tested without a database.
import { validateWidgetData } from '@landfall/widget-catalog';
import type { ArchitectureElement, ArchitectureRelationship } from '@landfall/architecture-map';
import { TOPOLOGY_NODE_CAP, buildTopologyGraph, entityForElement, trustOf } from './topology-graph';

const el = (id: string, key: string, over: Partial<ArchitectureElement> = {}): ArchitectureElement =>
  ({
    id,
    tenantId: 't',
    elementType: 'service',
    externalKind: null,
    elementKey: key,
    title: key,
    summary: '',
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIds: [],
    lastObservedAt: '2026-09-21T00:00:00Z',
    humanCorrected: false,
    createdByUserId: null,
    createdByName: null,
    createdAt: '2026-09-21T00:00:00Z',
    updatedAt: '2026-09-21T00:00:00Z',
    ...over,
  }) as ArchitectureElement;

const rel = (id: string, from: string, to: string, over: Partial<ArchitectureRelationship> = {}): ArchitectureRelationship =>
  ({
    id,
    tenantId: 't',
    fromElementId: from,
    toElementId: to,
    relationshipType: 'depends_on',
    relationshipKey: `${from}->${to}`,
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIds: [],
    lastObservedAt: '2026-09-21T00:00:00Z',
    humanCorrected: false,
    ...over,
  }) as ArchitectureRelationship;

describe('trustOf', () => {
  it('lets a person override the model', () => {
    expect(trustOf({ confidence: 'unconfirmed', humanCorrected: true })).toBe('confirmed');
    expect(trustOf({ confidence: 'established', humanCorrected: false })).toBe('established');
    expect(trustOf({ confidence: 'unconfirmed', humanCorrected: false })).toBe('inferred');
  });
});

describe('entityForElement', () => {
  it('maps the element type onto the phase-3 entity vocabulary', () => {
    expect(entityForElement(el('1', 'orders', { elementType: 'data_store' })).kind).toBe('database');
    expect(entityForElement(el('2', 'stripe', { elementType: 'external_dependency' })).kind).toBe('external_dependency');
    expect(entityForElement(el('3', 'checkout')).kind).toBe('service');
  });
});

describe('buildTopologyGraph', () => {
  const elements = [el('a', 'checkout'), el('b', 'orders', { elementType: 'data_store' }), el('c', 'cart'), el('d', 'unrelated')];
  const relationships = [rel('r1', 'a', 'b'), rel('r2', 'c', 'b')];

  it('centres on the focus and produces a payload the contract accepts', () => {
    const { data, focusElement } = buildTopologyGraph({ elements, relationships, focusKey: 'service:checkout' });
    expect(focusElement?.elementKey).toBe('checkout');
    expect(data.focus).toBe('a');
    expect(validateWidgetData('graph', data as unknown as Record<string, unknown>)).toEqual({ ok: true, errors: [] });
  });

  it('carries confidence through as trust rather than flattening it', () => {
    // The whole point: an inferred dependency must not read like a confirmed one.
    const mixed = [el('a', 'checkout', { humanCorrected: true }), el('b', 'guess', { confidence: 'unconfirmed' })];
    const { data } = buildTopologyGraph({ elements: mixed, relationships: [rel('r', 'a', 'b', { confidence: 'unconfirmed' })], focusKey: 'service:checkout' });
    expect(data.nodes.find((n) => n.id === 'a')?.trust).toBe('confirmed');
    expect(data.nodes.find((n) => n.id === 'b')?.trust).toBe('inferred');
    expect(data.edges[0].trust).toBe('inferred');
    expect(data.legend).toContain('inferred');
  });

  it('says nothing about inference when everything is confirmed', () => {
    const sure = [el('a', 'checkout', { humanCorrected: true }), el('b', 'orders', { humanCorrected: true })];
    const { data } = buildTopologyGraph({ elements: sure, relationships: [rel('r', 'a', 'b', { humanCorrected: true })], focusKey: 'service:checkout' });
    expect(data.legend).toBeUndefined();
  });

  it('never emits an edge whose endpoint it did not keep', () => {
    // A dangling edge is a contract violation, so this is the guard that matters most.
    const many = Array.from({ length: TOPOLOGY_NODE_CAP + 20 }, (_, i) => el(`n${String(i).padStart(3, '0')}`, `svc-${i}`));
    const rels = many.slice(1).map((e, i) => rel(`r${i}`, 'n000', e.id));
    const { data } = buildTopologyGraph({ elements: many, relationships: rels, focusKey: 'service:svc-0' });
    const ids = new Set(data.nodes.map((n) => n.id));
    for (const e of data.edges) {
      expect(ids.has(e.from)).toBe(true);
      expect(ids.has(e.to)).toBe(true);
    }
    expect(validateWidgetData('graph', data as unknown as Record<string, unknown>).ok).toBe(true);
  });

  it('caps the payload and states how many it left out', () => {
    const many = Array.from({ length: TOPOLOGY_NODE_CAP + 20 }, (_, i) => el(`n${String(i).padStart(3, '0')}`, `svc-${i}`));
    const { data } = buildTopologyGraph({ elements: many, relationships: [], focusKey: 'service:svc-0' });
    expect(data.nodes.length).toBeLessThanOrEqual(TOPOLOGY_NODE_CAP);
    expect(data.omitted).toBe(many.length - data.nodes.length);
  });

  it('ignores a relationship pointing at an element that is gone', () => {
    const { data } = buildTopologyGraph({ elements, relationships: [...relationships, rel('r9', 'a', 'ghost')], focusKey: 'service:checkout' });
    expect(data.edges.every((e) => e.to !== 'ghost')).toBe(true);
    expect(validateWidgetData('graph', data as unknown as Record<string, unknown>).ok).toBe(true);
  });

  it('draws NOTHING when the subject matches no element, so the caller can refuse', () => {
    // Substituting the whole map would title a card after something not in the
    // picture, and would let an agent draw the entire org map by naming an entity
    // that does not exist.
    const { data, focusElement } = buildTopologyGraph({ elements, relationships, focusKey: 'service:nope' });
    expect(focusElement).toBeNull();
    expect(data.nodes).toEqual([]);
    expect(data.edges).toEqual([]);
  });

  it('is deterministic', () => {
    const a = buildTopologyGraph({ elements, relationships, focusKey: 'service:checkout' });
    const b = buildTopologyGraph({ elements: [...elements].reverse(), relationships: [...relationships].reverse(), focusKey: 'service:checkout' });
    expect(a.data.nodes.map((n) => n.id).sort()).toEqual(b.data.nodes.map((n) => n.id).sort());
  });
});
