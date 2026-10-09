// widget-entity.spec.ts — 20260921-112107 (resource identity on every widget,
// research R8): an edge widget may carry the entity it is about, validated
// against the ONE platform entity shape and added by a conditional spread so a
// widget without one keeps its exact key set.
import { EDGE_EVENT_TYPES, contributionEvent, type ActorRef } from '../src';

const A: ActorRef = { humanActorId: 'user-a', agentInstanceId: 'agent-a1', edgeAgentLabel: 'Claude Code', displayName: 'Ada', kind: 'member' };
const AT = '2026-09-21T10:00:00Z';

describe('edge widget `entity` (20260921-112107)', () => {
  it('keeps a valid EntityRef, including label and one-level relations', () => {
    const entity = {
      kind: 'service',
      id: 'checkout-api',
      label: 'Checkout API',
      relations: [{ kind: 'database', id: 'postgres:landfall' }],
    };
    const ev = contributionEvent(A, AT, 'widget', { widgetType: 'stat', title: 'p99', data: { v: 1 }, entity });
    expect(ev.type).toBe(EDGE_EVENT_TYPES.widget);
    expect(ev.payload.entity).toEqual(entity);
  });

  it('omits the key entirely when no entity is sent (no `entity: undefined`)', () => {
    const ev = contributionEvent(A, AT, 'widget', { widgetType: 'stat', title: 'p99', data: {} });
    expect('entity' in ev.payload).toBe(false);
  });

  it.each([
    ['a non-object', 'service:checkout-api'],
    ['a missing id', { kind: 'service' }],
    ['an upper-case kind', { kind: 'Service', id: 'x' }],
    ['an extra key (strict)', { kind: 'service', id: 'x', widgetId: 'gov' }],
    ['a nested relation chain', { kind: 'service', id: 'x', relations: [{ kind: 'cache', id: 'c', relations: [] }] }],
  ])('drops %s rather than coercing it', (_label, entity) => {
    const ev = contributionEvent(A, AT, 'widget', { widgetType: 'stat', title: 'p99', data: {}, entity });
    expect('entity' in ev.payload).toBe(false);
  });
});
