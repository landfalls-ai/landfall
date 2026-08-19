// schedule.spec.ts (story #212/#213, epic #193 P0-3) — pure fold of the timeline
// to the current ScheduleResolution. Mirrors roster.spec.ts's shape.
import { projectScheduleResolution, scheduleHistory, scheduleResolvedEvent } from '../src';
import type { OnCallEvent, ScheduleResolution } from '../src';

const RESOLVED_1: ScheduleResolution = {
  lookupSeq: 0,
  outcome: 'resolved',
  scheduleRef: 'SCHED1',
  current: {
    responders: [{ responderId: 'r1', displayName: 'Dana', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: { lookupSeq: 0, query: 'q' } }],
    startsAt: '2026-08-19T08:00:00.000Z',
    endsAt: '2026-08-19T16:00:00.000Z',
  },
  next: {
    responders: [{ responderId: 'r2', displayName: 'Ravi', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: { lookupSeq: 0, query: 'q' } }],
    startsAt: '2026-08-19T16:00:00.000Z',
    endsAt: '2026-08-20T00:00:00.000Z',
  },
  query: 'q',
  at: '2026-08-19T09:00:00.000Z',
};

function toEvent(seq: number, r: ScheduleResolution): OnCallEvent {
  const built = scheduleResolvedEvent(r);
  return { seq, type: built.type, payload: built.payload };
}

describe('projectScheduleResolution', () => {
  it('empty timeline → honest no-coverage, never fabricated', () => {
    const res = projectScheduleResolution([]);
    expect(res.outcome).toBe('no-coverage');
    expect(res.current).toBeNull();
    expect(res.next).toBeNull();
  });

  it('folds a resolved schedule event into current + next', () => {
    const res = projectScheduleResolution([toEvent(0, RESOLVED_1)]);
    expect(res.outcome).toBe('resolved');
    expect(res.current?.responders[0]).toMatchObject({ responderId: 'r1', displayName: 'Dana' });
    expect(res.next?.responders[0]).toMatchObject({ responderId: 'r2', displayName: 'Ravi' });
  });

  it('latest resolution wins', () => {
    const later: ScheduleResolution = { ...RESOLVED_1, lookupSeq: 1, at: '2026-08-19T10:00:00.000Z', current: null, next: null, outcome: 'no-coverage' };
    const res = projectScheduleResolution([toEvent(0, RESOLVED_1), toEvent(1, later)]);
    expect(res.outcome).toBe('no-coverage');
    expect(res.current).toBeNull();
  });

  it('a non-resolved outcome never carries a shift (honesty guard)', () => {
    const failed: ScheduleResolution = { ...RESOLVED_1, outcome: 'lookup-failed', detail: 'boom' };
    const res = projectScheduleResolution([toEvent(0, failed)]);
    expect(res.outcome).toBe('lookup-failed');
    expect(res.current).toBeNull();
    expect(res.next).toBeNull();
    expect(res.detail).toBe('boom');
  });

  it('scheduleHistory retains every resolution, oldest to newest', () => {
    const later: ScheduleResolution = { ...RESOLVED_1, lookupSeq: 1 };
    const { history } = scheduleHistory([toEvent(0, RESOLVED_1), toEvent(1, later)]);
    expect(history).toHaveLength(2);
    expect(history[0].lookupSeq).toBe(0);
    expect(history[1].lookupSeq).toBe(1);
  });

  it('ignores unrelated event types', () => {
    const events: OnCallEvent[] = [{ seq: 0, type: 'comms.message.drafted', payload: {} }];
    const res = projectScheduleResolution(events);
    expect(res.outcome).toBe('no-coverage');
  });
});
