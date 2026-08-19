// handoff.spec.ts (story #213, epic #193 P0-3) — pure handoff-warning decision +
// durable handoff-record projection.
import {
  dueHandoffWarning,
  handoffAlreadyRecorded,
  handoffIdempotencyKey,
  handoffOccurredEvent,
  projectHandoffRecords,
} from '../src';
import type { HandoffRecord, OnCallEvent, ScheduleResolution } from '../src';

const OUTGOING = { responderId: 'r1', displayName: 'Dana', slackReachable: 'unmatched' as const, role: 'primary' as const, escalationPolicyRef: '', provenance: { lookupSeq: 0, query: 'q' } };
const INCOMING = { responderId: 'r2', displayName: 'Ravi', slackReachable: 'unmatched' as const, role: 'primary' as const, escalationPolicyRef: '', provenance: { lookupSeq: 0, query: 'q' } };

const RESOLUTION: ScheduleResolution = {
  lookupSeq: 0,
  outcome: 'resolved',
  scheduleRef: 'SCHED1',
  current: { responders: [OUTGOING], startsAt: '2026-08-19T08:00:00.000Z', endsAt: '2026-08-19T16:00:00.000Z' },
  next: { responders: [INCOMING], startsAt: '2026-08-19T16:00:00.000Z', endsAt: '2026-08-20T00:00:00.000Z' },
  query: 'q',
  at: '2026-08-19T09:00:00.000Z',
};

describe('dueHandoffWarning', () => {
  it('inside the window → a warning naming outgoing/incoming with minutesUntil', () => {
    const w = dueHandoffWarning(RESOLUTION, 30, '2026-08-19T15:45:00.000Z');
    expect(w).toMatchObject({ handoffAt: '2026-08-19T16:00:00.000Z', minutesUntil: 15 });
    expect(w?.outgoing.responderId).toBe('r1');
    expect(w?.incoming.responderId).toBe('r2');
  });

  it('outside the window (too early) → null', () => {
    const w = dueHandoffWarning(RESOLUTION, 30, '2026-08-19T10:00:00.000Z');
    expect(w).toBeNull();
  });

  it('boundary already passed → null (not a negative countdown)', () => {
    const w = dueHandoffWarning(RESOLUTION, 30, '2026-08-19T16:05:00.000Z');
    expect(w).toBeNull();
  });

  it('no current or no next → null', () => {
    const noNext: ScheduleResolution = { ...RESOLUTION, next: null };
    expect(dueHandoffWarning(noNext, 30, '2026-08-19T15:45:00.000Z')).toBeNull();
    const noCurrent: ScheduleResolution = { ...RESOLUTION, current: null };
    expect(dueHandoffWarning(noCurrent, 30, '2026-08-19T15:45:00.000Z')).toBeNull();
  });

  it('non-resolved outcome → null', () => {
    const failed: ScheduleResolution = { ...RESOLUTION, outcome: 'lookup-failed' };
    expect(dueHandoffWarning(failed, 30, '2026-08-19T15:45:00.000Z')).toBeNull();
  });

  it('exactly at the window edge is inclusive', () => {
    const w = dueHandoffWarning(RESOLUTION, 15, '2026-08-19T15:45:00.000Z');
    expect(w).not.toBeNull();
  });
});

describe('handoffIdempotencyKey', () => {
  it('is deterministic for the same triple', () => {
    const k1 = handoffIdempotencyKey('inc-1', 'SCHED1', '2026-08-19T16:00:00.000Z');
    const k2 = handoffIdempotencyKey('inc-1', 'SCHED1', '2026-08-19T16:00:00.000Z');
    expect(k1).toBe(k2);
    expect(k1).toBe('inc-1:SCHED1:2026-08-19T16:00:00.000Z');
  });

  it('differs for a different incident/schedule/instant', () => {
    const base = handoffIdempotencyKey('inc-1', 'SCHED1', '2026-08-19T16:00:00.000Z');
    expect(handoffIdempotencyKey('inc-2', 'SCHED1', '2026-08-19T16:00:00.000Z')).not.toBe(base);
    expect(handoffIdempotencyKey('inc-1', 'SCHED2', '2026-08-19T16:00:00.000Z')).not.toBe(base);
  });
});

describe('projectHandoffRecords / handoffAlreadyRecorded', () => {
  const rec: Omit<HandoffRecord, 'seq'> = {
    scheduleRef: 'SCHED1',
    outgoingResponderId: 'r1',
    outgoingDisplayName: 'Dana',
    incomingResponderId: 'r2',
    incomingDisplayName: 'Ravi',
    handoffAt: '2026-08-19T16:00:00.000Z',
    sourceLookupSeq: 0,
    idempotencyKey: 'inc-1:SCHED1:2026-08-19T16:00:00.000Z',
  };
  const built = handoffOccurredEvent(rec);
  const events: OnCallEvent[] = [{ seq: 5, type: built.type, payload: built.payload }];

  it('folds a handoff event into a HandoffRecord', () => {
    const records = projectHandoffRecords(events);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ seq: 5, ...rec });
  });

  it('empty timeline → no records', () => {
    expect(projectHandoffRecords([])).toEqual([]);
  });

  it('handoffAlreadyRecorded is true for a matching key, false otherwise', () => {
    expect(handoffAlreadyRecorded(events, rec.idempotencyKey)).toBe(true);
    expect(handoffAlreadyRecorded(events, 'inc-9:SCHED9:x')).toBe(false);
  });

  it('a malformed payload is skipped, not thrown', () => {
    const malformed: OnCallEvent[] = [{ seq: 0, type: built.type, payload: { scheduleRef: 'SCHED1' } }];
    expect(projectHandoffRecords(malformed)).toEqual([]);
  });
});
