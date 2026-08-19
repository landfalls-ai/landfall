// schedule-events.spec.ts (story #212/#213, epic #193 P0-3) — schedule/handoff
// event payload shape + isOnCallEvent recognition.
import {
  handoffOccurredEvent,
  isOnCallEvent,
  ONCALL_EVENT_TYPES,
  scheduleResolvedEvent,
} from '../src';
import type { HandoffRecord, ScheduleResolution } from '../src';

describe('schedule/handoff event builders', () => {
  it('scheduleResolvedEvent payload shape (resolved)', () => {
    const r: ScheduleResolution = {
      lookupSeq: 3,
      outcome: 'resolved',
      scheduleRef: 'SCHED1',
      current: {
        responders: [{ responderId: 'r1', displayName: 'Dana', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: { lookupSeq: 3, query: 'q' } }],
        startsAt: '2026-08-19T08:00:00.000Z',
        endsAt: '2026-08-19T16:00:00.000Z',
      },
      next: null,
      query: 'q',
      at: '2026-08-19T09:00:00.000Z',
    };
    const e = scheduleResolvedEvent(r);
    expect(e.type).toBe(ONCALL_EVENT_TYPES.scheduleResolved);
    expect(e.payload).toMatchObject({ lookupSeq: 3, outcome: 'resolved', scheduleRef: 'SCHED1' });
    expect(e.payload.detail).toBeUndefined();
  });

  it('scheduleResolvedEvent carries detail when present (lookup-failed)', () => {
    const r: ScheduleResolution = {
      lookupSeq: 4,
      outcome: 'lookup-failed',
      scheduleRef: 'SCHED1',
      current: null,
      next: null,
      query: 'q',
      at: 't1',
      detail: 'PagerDuty GET /schedules HTTP 500',
    };
    const e = scheduleResolvedEvent(r);
    expect(e.payload.detail).toBe('PagerDuty GET /schedules HTTP 500');
  });

  it('handoffOccurredEvent payload shape', () => {
    const rec: Omit<HandoffRecord, 'seq'> = {
      scheduleRef: 'SCHED1',
      outgoingResponderId: 'r1',
      outgoingDisplayName: 'Dana',
      incomingResponderId: 'r2',
      incomingDisplayName: 'Ravi',
      handoffAt: '2026-08-19T16:00:00.000Z',
      sourceLookupSeq: 3,
      idempotencyKey: 'inc-1:SCHED1:2026-08-19T16:00:00.000Z',
    };
    const e = handoffOccurredEvent(rec);
    expect(e.type).toBe(ONCALL_EVENT_TYPES.handoffOccurred);
    expect(e.payload).toMatchObject(rec);
  });

  it('isOnCallEvent recognizes both new types and still rejects an unrelated one', () => {
    expect(isOnCallEvent('oncall.schedule.resolved')).toBe(true);
    expect(isOnCallEvent('oncall.handoff.occurred')).toBe(true);
    expect(isOnCallEvent('comms.message.drafted')).toBe(false);
  });
});
