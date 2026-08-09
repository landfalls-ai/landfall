// ack-events.spec.ts (task #439, story #209, `specs/055-page-acknowledgement/`
// tasks.md T002) — the payload shape and family membership of the one new event
// type this story adds.
//
// Kept in its own file rather than appended to `channel-events.spec.ts` because
// T006 (task #443) adds the round-scoping and join-state precedence tests for the
// same feature, and those belong beside the pure functions they cover
// (`resolveAckState`, `joinStates`) which do not exist yet.
import { ONCALL_EVENT_TYPES, acknowledgedEvent, isOnCallEvent } from '../src';
import type { AckChannel, OnCallEventType } from '../src';

describe('acknowledgedEvent', () => {
  it('builds the payload data-model.md specifies, and nothing else', () => {
    const e = acknowledgedEvent('ana', 3, 'slack', '2026-08-08T09:00:00.000Z');

    expect(e.type).toBe('oncall.page.acknowledged');
    // toEqual, not toMatchObject: an extra field here would be a field nothing
    // downstream knows how to read, and the four below are the whole contract.
    expect(e.payload).toEqual({
      responderId: 'ana',
      resolutionSeq: 3,
      channel: 'slack',
      at: '2026-08-08T09:00:00.000Z',
    });
  });

  it.each<AckChannel>(['slack', 'room'])(
    'records %s as the originating surface without changing the event type',
    (channel) => {
      // FR-009/FR-010: both surfaces produce the SAME event type, so the
      // idempotency check further up cannot be fooled into treating an ack from
      // the other surface as a different, un-answered thing.
      const e = acknowledgedEvent('ana', 1, channel, 't0');
      expect(e.type).toBe(ONCALL_EVENT_TYPES.pageAcknowledged);
      expect(e.payload).toMatchObject({ channel });
    },
  );

  it('carries the paging round, so a stale ack cannot answer a later page', () => {
    // The round is the difference between "ana answered" and "ana answered THIS
    // page" (research.md R4). Two rounds, two distinguishable events.
    const first = acknowledgedEvent('ana', 1, 'room', 't0');
    const second = acknowledgedEvent('ana', 2, 'room', 't1');

    expect(first.payload.resolutionSeq).toBe(1);
    expect(second.payload.resolutionSeq).toBe(2);
  });

  it('round-trips through the family guard', () => {
    const built = acknowledgedEvent('ana', 1, 'slack', 't0');
    expect(isOnCallEvent(built.type)).toBe(true);
  });
});

describe('isOnCallEvent, with the new type added', () => {
  it('still recognizes every type this lib already owned', () => {
    // The regression this pins: extending the guard's equality chain is exactly
    // the kind of edit that drops a branch. Every value in the map must pass.
    const every: OnCallEventType[] = Object.values(ONCALL_EVENT_TYPES);
    expect(every).toContain('oncall.page.acknowledged');
    for (const type of every) {
      expect(isOnCallEvent(type)).toBe(true);
    }
  });

  it('does not claim a neighbouring family', () => {
    expect(isOnCallEvent('comms.message.drafted')).toBe(false);
    // Near-misses, since the guard is string equality and a typo would pass a
    // prefix/substring check.
    expect(isOnCallEvent('oncall.page.acknowledge')).toBe(false);
    expect(isOnCallEvent('oncall.page')).toBe(false);
  });
});
