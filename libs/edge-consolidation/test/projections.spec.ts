// projections.spec.ts — feature-006 gate test. Two members + their edge agents
// consolidate onto one timeline; presence, activity summary, and per-member trail
// are derived correctly; the actor-model + propose-only invariants hold.

import {
  contributionEvent,
  filterTrail,
  heartbeatEvent,
  joinedEvent,
  leftEvent,
  projectActivitySummary,
  projectPresence,
  EDGE_EVENT_TYPES,
  type ActorRef,
  type EdgeTimelineEvent,
} from '../src';

const A: ActorRef = { humanActorId: 'user-a', agentInstanceId: 'agent-a1', edgeAgentLabel: 'Claude Code' };
const B: ActorRef = { humanActorId: 'user-b', agentInstanceId: 'agent-b1', edgeAgentLabel: 'Cursor' };
const T0 = Date.parse('2026-07-23T10:00:00.000Z');
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

// Build a consolidated timeline as the server would (builders stamp actor fields).
function timeline(): EdgeTimelineEvent[] {
  return [
    joinedEvent(A, iso(0)),
    joinedEvent(B, iso(1_000)),
    contributionEvent(A, iso(2_000), 'query', { source: 'cloudwatch', operation: 'getMetricData', resource: 'origin/p99' }),
    contributionEvent(B, iso(3_000), 'finding', { text: '5xx spike correlates with rollback', resource: 'cloudfront/5xxErrorRate' }),
    contributionEvent(A, iso(4_000), 'hypothesis', { statement: 'origin regression', confidence: 0.7 }),
  ];
}

describe('edge consolidation — one shared timeline, attributed (US1)', () => {
  it('stamps every contribution with humanActorId + agentInstanceId', () => {
    const ev = contributionEvent(A, iso(0), 'finding', { text: 'x' });
    expect(ev.type).toBe(EDGE_EVENT_TYPES.finding);
    expect(ev.payload).toMatchObject({ humanActorId: 'user-a', agentInstanceId: 'agent-a1' });
  });

  it('an action contribution is propose-only + approval-gated; no execution smuggled (INV-4)', () => {
    const ev = contributionEvent(A, iso(0), 'action', { description: 'roll back origin', dryRunPreview: 'aws deploy ... --dry-run', execute: true, effect: 'DELETE' } as Record<string, unknown>);
    expect(ev.type).toBe(EDGE_EVENT_TYPES.actionProposed);
    expect(ev.payload.needsApproval).toBe(true);
    expect(ev.payload).not.toHaveProperty('execute');
    expect(ev.payload).not.toHaveProperty('effect');
  });

  it('a widget contribution (022) is data-only and closed: allowlisted type, no extra fields', () => {
    const ev = contributionEvent(A, iso(0), 'widget', {
      widgetType: 'stat',
      title: 'Checkout desiredCount',
      data: { value: 0, unit: 'tasks', trend: 'down' },
      code: 'process.exit(1)', // smuggled — must be dropped
      dataDescriptor: { source: 'cloudwatch' }, // smuggled — must be dropped
    } as Record<string, unknown>);
    expect(ev.type).toBe(EDGE_EVENT_TYPES.widget);
    expect(ev.payload).toMatchObject({
      humanActorId: 'user-a',
      widgetType: 'stat',
      title: 'Checkout desiredCount',
      data: { value: 0, unit: 'tasks', trend: 'down' },
    });
    expect(ev.payload).not.toHaveProperty('code');
    expect(ev.payload).not.toHaveProperty('dataDescriptor');
  });

  it('a widget contribution sanitizes an unknown type and non-object data', () => {
    const ev = contributionEvent(A, iso(0), 'widget', {
      widgetType: 'iframe', // not allowlisted
      title: 42,
      data: '<script>alert(1)</script>', // not a plain object
    } as Record<string, unknown>);
    expect(ev.payload.widgetType).toBe('stat');
    expect(ev.payload.title).toBe('42');
    expect(ev.payload.data).toEqual({});
  });
});

describe('presence (US2)', () => {
  it('lists both members with their edge agent while active', () => {
    const p = projectPresence(timeline(), T0 + 5_000);
    expect(p).toHaveLength(2);
    expect(p.find((e) => e.humanActorId === 'user-a')).toMatchObject({ agentInstanceId: 'agent-a1', edgeAgentLabel: 'Claude Code', status: 'present' });
    expect(p.find((e) => e.humanActorId === 'user-b')).toMatchObject({ status: 'present' });
  });

  it('a silent member goes away after the staleness window; an explicit leave is left', () => {
    const events = [...timeline(), leftEvent(B, iso(6_000))];
    // now is far past A's last activity (4s) with a 45s window
    const p = projectPresence(events, T0 + 60_000, 45_000);
    expect(p.find((e) => e.humanActorId === 'user-a')?.status).toBe('away');
    expect(p.find((e) => e.humanActorId === 'user-b')?.status).toBe('left');
  });

  it('a heartbeat keeps a member present', () => {
    const events = [...timeline(), heartbeatEvent(A, iso(59_000), 'reviewing the 5xx chart')];
    const p = projectPresence(events, T0 + 60_000, 45_000);
    expect(p.find((e) => e.humanActorId === 'user-a')?.status).toBe('present');
  });
});

describe('activity summary (US2) + member sub-tab (US3)', () => {
  it('names each present member\'s most recent action, newest first, none omitted', () => {
    const s = projectActivitySummary(timeline(), T0 + 5_000);
    expect(s.map((i) => i.humanActorId).sort()).toEqual(['user-a', 'user-b']);
    const a = s.find((i) => i.humanActorId === 'user-a');
    expect(a?.doing).toContain('hypothesis'); // A's latest was the hypothesis
  });

  it('excludes members who have left', () => {
    const events = [...timeline(), leftEvent(B, iso(6_000))];
    const s = projectActivitySummary(events, T0 + 7_000);
    expect(s.find((i) => i.humanActorId === 'user-b')).toBeUndefined();
    expect(s.find((i) => i.humanActorId === 'user-a')).toBeDefined();
  });

  it('a member sub-tab shows only that member\'s trail; the union stays whole', () => {
    const all = timeline();
    const aTrail = filterTrail(all, 'user-a');
    expect(aTrail.length).toBe(3); // join + query + hypothesis
    expect(aTrail.every((e) => e.payload.humanActorId === 'user-a')).toBe(true);
    // no cross-member leakage
    expect(aTrail.some((e) => e.payload.humanActorId === 'user-b')).toBe(false);
    // agent-instance filter narrows further
    expect(filterTrail(all, 'user-a', 'agent-a1').length).toBe(3);
    expect(filterTrail(all, 'user-a', 'other').length).toBe(0);
  });
});
