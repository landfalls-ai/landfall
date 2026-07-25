// roster.spec.ts (T006, US1) — the on-call roster projection gate. Honest empty +
// latest-wins + no-fabrication on failure (FR-002/SC-001).
import { projectRoster, rosterHistory, ONCALL_EVENT_TYPES, resolvedEvent } from '../src';
import type { OnCallEvent, OnCallResolution } from '../src';

function ev(payload: Record<string, unknown>, seq: number): OnCallEvent {
  return { seq, type: ONCALL_EVENT_TYPES.resolved, payload };
}

const responder = {
  responderId: 'PUSER1',
  displayName: 'Dana Ops',
  email: 'dana@acme.example',
  slackReachable: 'reachable' as const,
  slackHandle: 'U0SLACK1',
  role: 'primary' as const,
  escalationPolicyRef: 'PABC123',
  provenance: { lookupSeq: 12, query: 'q' },
};

describe('projectRoster (FR-002 / SC-001)', () => {
  it('empty timeline → no-oncall, empty roster (never fabricated)', () => {
    const r = projectRoster([]);
    expect(r.outcome).toBe('no-oncall');
    expect(r.responders).toEqual([]);
  });

  it('unknown event types are ignored; never throws', () => {
    expect(() => projectRoster([{ type: 'chat.message', payload: {} } as OnCallEvent])).not.toThrow();
    expect(projectRoster([{ type: 'chat.message', payload: {} } as OnCallEvent]).outcome).toBe('no-oncall');
  });

  it('two resolutions → later wins; earlier retained in history', () => {
    const first = ev({ lookupSeq: 1, outcome: 'resolved', serviceRef: 'svc', query: 'q1', responders: [responder], at: 't1' }, 1);
    const second = ev({ lookupSeq: 5, outcome: 'resolved', serviceRef: 'svc', query: 'q2', responders: [{ ...responder, responderId: 'PUSER2', displayName: 'Ravi On' }], at: 't2' }, 5);
    const r = projectRoster([first, second]);
    expect(r.lookupSeq).toBe(5);
    expect(r.responders.map((x) => x.responderId)).toEqual(['PUSER2']);
    expect(rosterHistory([first, second]).history).toHaveLength(2);
  });

  it('lookup-failed → empty roster, provenance/detail preserved, no fabrication', () => {
    const failed = ev({ lookupSeq: 3, outcome: 'lookup-failed', serviceRef: 'svc', query: 'GET /oncalls', responders: [responder], detail: 'pagerduty unreachable', at: 't' }, 3);
    const r = projectRoster([failed]);
    expect(r.outcome).toBe('lookup-failed');
    expect(r.responders).toEqual([]); // honesty guard: no responders on a failed lookup
    expect(r.query).toBe('GET /oncalls');
    expect(r.detail).toBe('pagerduty unreachable');
  });

  it('resolvedEvent builder round-trips through projectRoster', () => {
    const resolution: OnCallResolution = { lookupSeq: 9, outcome: 'resolved', responders: [responder], serviceRef: 'svc_cloudfront', query: 'q', at: 't' };
    const built = resolvedEvent(resolution);
    const r = projectRoster([{ seq: 9, type: built.type, payload: built.payload }]);
    expect(r.outcome).toBe('resolved');
    expect(r.responders[0].responderId).toBe('PUSER1');
    expect(r.responders[0].provenance.lookupSeq).toBe(9);
  });
});
