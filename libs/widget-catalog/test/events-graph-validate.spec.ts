// The closed contracts for `events` and `graph` (feature 20260921-140000).
// Both types are data-only as well, so an edge agent can post either one: every rule
// below is what stops a producer putting something the renderer would have to trust.
import { validateWidgetData, WIDGET_LIMITS } from '../src';

const actor = { kind: 'role', id: 'deploy-ci' };
const anEvent = { t: '2026-09-21T03:12:44Z', actor, action: 'UpdateDistribution' };

describe('events contract', () => {
  it('accepts the full shape', () => {
    const r = validateWidgetData('events', {
      window: { from: 'a', to: 'b' },
      truncated: true,
      events: [
        {
          ...anEvent,
          target: { kind: 'cloudfront_distribution', id: 'E123ABC', label: 'checkout CDN' },
          outcome: 'denied',
          sourceIp: '203.0.113.42',
          userAgent: 'aws-cli/2',
          errorCode: 'AccessDenied',
          detail: 'policy denied',
        },
      ],
    });
    expect(r).toEqual({ ok: true, errors: [] });
  });

  it('requires a time, an actor and an action on every event', () => {
    expect(validateWidgetData('events', { events: [{ actor, action: 'x' }] }).ok).toBe(false);
    expect(validateWidgetData('events', { events: [{ t: 'x', action: 'x' }] }).ok).toBe(false);
    expect(validateWidgetData('events', { events: [{ t: 'x', actor }] }).ok).toBe(false);
  });

  it('keeps the actor vocabulary OPEN but insists on a lower-case token', () => {
    // A provider's identity vocabulary is theirs and it grows: CloudTrail alone has
    // eleven. An unfamiliar-but-well-formed kind must pass.
    expect(validateWidgetData('events', { events: [{ ...anEvent, actor: { kind: 'web_identity_user', id: 'x' } }] }).ok).toBe(true);
    expect(validateWidgetData('events', { events: [{ ...anEvent, actor: { kind: 'IAMUser', id: 'x' } }] }).ok).toBe(false);
    expect(validateWidgetData('events', { events: [{ ...anEvent, actor: { kind: 'role', id: '' } }] }).ok).toBe(false);
  });

  it('closes the outcome vocabulary, which is Landfall’s own summary and not a vendor field', () => {
    expect(validateWidgetData('events', { events: [{ ...anEvent, outcome: 'success' }] }).ok).toBe(true);
    expect(validateWidgetData('events', { events: [{ ...anEvent, outcome: 'ERROR' }] }).ok).toBe(false);
  });

  it('rejects an unknown key anywhere, so nothing can be smuggled toward the renderer', () => {
    expect(validateWidgetData('events', { events: [anEvent], extra: 1 }).ok).toBe(false);
    expect(validateWidgetData('events', { events: [{ ...anEvent, onclick: 'x' }] }).ok).toBe(false);
    expect(validateWidgetData('events', { events: [{ ...anEvent, actor: { ...actor, href: 'x' } }] }).ok).toBe(false);
  });

  it('caps the event count', () => {
    const many = Array.from({ length: WIDGET_LIMITS.MAX_AUDIT_EVENTS + 1 }, () => anEvent);
    expect(validateWidgetData('events', { events: many }).ok).toBe(false);
  });
});

const n = (id: string) => ({ id, label: id });

describe('graph contract', () => {
  it('accepts nodes, edges, a focus and an omitted count', () => {
    const r = validateWidgetData('graph', {
      focus: 'a',
      omitted: 3,
      legend: 'Dashed links were inferred.',
      nodes: [{ ...n('a'), entity: { kind: 'service', id: 'checkout' }, tone: 'critical', trust: 'confirmed' }, n('b')],
      edges: [{ from: 'a', to: 'b', kind: 'depends_on', trust: 'inferred', direction: 'forward' }],
    });
    expect(r).toEqual({ ok: true, errors: [] });
  });

  it('REJECTS an edge naming a node that does not exist', () => {
    // A renderer that has to invent an endpoint would be drawing a claim the data
    // never made, so this is an error rather than something the body papers over.
    const r = validateWidgetData('graph', { nodes: [n('a')], edges: [{ from: 'a', to: 'ghost' }] });
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('names no node');
  });

  it('rejects a focus that names no node, and duplicate node ids', () => {
    expect(validateWidgetData('graph', { nodes: [n('a')], edges: [], focus: 'b' }).ok).toBe(false);
    expect(validateWidgetData('graph', { nodes: [n('a'), n('a')], edges: [] }).ok).toBe(false);
  });

  it('closes the trust vocabulary', () => {
    expect(validateWidgetData('graph', { nodes: [{ ...n('a'), trust: 'inferred' }], edges: [] }).ok).toBe(true);
    expect(validateWidgetData('graph', { nodes: [{ ...n('a'), trust: 'probably' }], edges: [] }).ok).toBe(false);
  });

  it('caps nodes and edges', () => {
    const nodes = Array.from({ length: WIDGET_LIMITS.MAX_GRAPH_NODES + 1 }, (_, i) => n(`n${i}`));
    expect(validateWidgetData('graph', { nodes, edges: [] }).ok).toBe(false);
    const ok = Array.from({ length: 3 }, (_, i) => n(`n${i}`));
    const edges = Array.from({ length: WIDGET_LIMITS.MAX_GRAPH_EDGES + 1 }, () => ({ from: 'n0', to: 'n1' }));
    expect(validateWidgetData('graph', { nodes: ok, edges }).ok).toBe(false);
  });

  it('rejects an unknown key on a node or an edge', () => {
    expect(validateWidgetData('graph', { nodes: [{ ...n('a'), x: 1 }], edges: [] }).ok).toBe(false);
    expect(validateWidgetData('graph', { nodes: [n('a')], edges: [{ from: 'a', to: 'a', x: 1 }] }).ok).toBe(false);
  });
});
