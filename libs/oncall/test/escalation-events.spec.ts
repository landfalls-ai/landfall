// escalation-events.spec.ts (task #469, story #210) — the payload shape and
// family membership of `oncall.escalation.exhausted`, the event that makes the
// end of an escalation chain a durable fact rather than an inference from the
// absence of a further `oncall.escalation.paged`.
//
// Kept beside `ack-events.spec.ts` rather than folded into it: that file covers
// story #209's event, this one covers #210's, and the two stories ship
// independently.
import {
  ONCALL_EVENT_TYPES,
  attemptedEscalationLevels,
  escalationExhaustedEvent,
  escalationRefusedEvent,
  isOnCallEvent,
} from '../src';
import type { EscalationChainSource, OnCallEvent, OnCallEventType } from '../src';

describe('escalationExhaustedEvent', () => {
  it('builds the documented payload, and nothing else', () => {
    const e = escalationExhaustedEvent(
      3,
      [1, 2, 3],
      'pagerduty-policy',
      'PXYZ123',
      '2026-08-10T09:00:00.000Z',
    );

    expect(e.type).toBe('oncall.escalation.exhausted');
    // toEqual, not toMatchObject: an extra field here would be one nothing
    // downstream knows how to read, and these five are the whole contract.
    expect(e.payload).toEqual({
      resolutionSeq: 3,
      levelsTried: [1, 2, 3],
      chainSource: 'pagerduty-policy',
      policyRef: 'PXYZ123',
      at: '2026-08-10T09:00:00.000Z',
    });
  });

  it('omits policyRef entirely when there is no policy behind the chain', () => {
    // An org-fallback chain has no PagerDuty policy. Writing `policyRef: ''`
    // would put a falsy-but-present field on the timeline that reads as "there
    // was a policy and we lost the reference" — the opposite of the truth.
    const e = escalationExhaustedEvent(1, [1], 'org-fallback', undefined, 't0');

    expect(e.payload).not.toHaveProperty('policyRef');
    expect(e.payload).toEqual({
      resolutionSeq: 1,
      levelsTried: [1],
      chainSource: 'org-fallback',
      at: 't0',
    });
  });

  it('omits policyRef for an empty-string reference too', () => {
    // `buildEscalationChain` returns `policyRef: ''` for every non-policy chain,
    // so the empty string is the value this builder will actually be handed in
    // practice — it must land on the same shape as `undefined`, not a third one.
    const e = escalationExhaustedEvent(1, [1], 'org-fallback', '', 't0');
    expect(e.payload).not.toHaveProperty('policyRef');
  });

  it.each<EscalationChainSource>(['pagerduty-policy', 'org-fallback', 'none'])(
    'records %s using the same vocabulary oncall.escalation.paged already persists',
    (chainSource) => {
      // The point of recording chainSource is that a human can tell WHY someone
      // was reached. Two spellings of the same three concepts across two events
      // in one timeline would defeat exactly that.
      const e = escalationExhaustedEvent(1, [1], chainSource, undefined, 't0');
      expect(e.payload.chainSource).toBe(chainSource);
    },
  );

  it('carries the levels tried as a list, not a count', () => {
    // "levels 1 and 3" and "2 levels" are different facts on a timeline where
    // levels were paged out of order, and the list is the one a human needs.
    const e = escalationExhaustedEvent(2, [1, 3], 'pagerduty-policy', 'P1', 't0');
    expect(e.payload.levelsTried).toEqual([1, 3]);
  });

  it('accepts the output of attemptedEscalationLevels verbatim', () => {
    // The fold is this builder's real caller, so the two must agree on shape
    // without an adapter in between.
    const timeline: OnCallEvent[] = [
      { type: ONCALL_EVENT_TYPES.escalationPaged, payload: { level: 2 } },
      { type: ONCALL_EVENT_TYPES.escalationPaged, payload: { level: 1 } },
    ];
    const levels = attemptedEscalationLevels(timeline);

    const e = escalationExhaustedEvent(1, levels, 'pagerduty-policy', 'P1', 't0');
    expect(e.payload.levelsTried).toEqual([1, 2]);
  });

  it('carries the paging round, so an exhaustion cannot be read against a later page', () => {
    // Same reasoning as the ack event: a re-page opens a new round, and round 1
    // running out says nothing about round 2.
    const first = escalationExhaustedEvent(1, [1], 'org-fallback', undefined, 't0');
    const second = escalationExhaustedEvent(2, [1], 'org-fallback', undefined, 't1');

    expect(first.payload.resolutionSeq).toBe(1);
    expect(second.payload.resolutionSeq).toBe(2);
  });

  it('round-trips through the family guard', () => {
    const built = escalationExhaustedEvent(1, [1], 'none', undefined, 't0');
    expect(isOnCallEvent(built.type)).toBe(true);
  });
});

describe('escalationRefusedEvent (feature 056/story #211, 2026-08-19)', () => {
  it('builds the documented payload, and nothing else', () => {
    const e = escalationRefusedEvent(4, 'no-approval', '2026-08-19T12:00:00.000Z');
    expect(e.type).toBe('oncall.escalation.refused');
    expect(e.payload).toEqual({
      resolutionSeq: 4,
      reason: 'no-approval',
      at: '2026-08-19T12:00:00.000Z',
    });
  });

  it.each(['no-approval', 'approval-revoked', 'approval-version-mismatch'] as const)(
    'always carries a NAMED reason: %s',
    (reason) => {
      const e = escalationRefusedEvent(1, reason, 't0');
      expect(e.payload.reason).toBe(reason);
    },
  );

  it('is a distinct type from exhaustion — a refusal is never mistaken for "chain ran out"', () => {
    expect(ONCALL_EVENT_TYPES.escalationRefused).not.toBe(ONCALL_EVENT_TYPES.escalationExhausted);
  });

  it('round-trips through the family guard', () => {
    const built = escalationRefusedEvent(1, 'no-approval', 't0');
    expect(isOnCallEvent(built.type)).toBe(true);
  });
});

describe('isOnCallEvent, with the exhaustion type added', () => {
  it('still recognizes every type this lib already owned', () => {
    // The regression this pins: extending the guard's equality chain is exactly
    // the kind of edit that drops a branch. Every value in the map must pass.
    const every: OnCallEventType[] = Object.values(ONCALL_EVENT_TYPES);
    expect(every).toContain('oncall.escalation.exhausted');
    for (const type of every) {
      expect(isOnCallEvent(type)).toBe(true);
    }
  });

  it('does not claim a neighbouring family or a near-miss', () => {
    expect(isOnCallEvent('comms.message.drafted')).toBe(false);
    // The guard is string equality; a typo would pass a prefix/substring check.
    expect(isOnCallEvent('oncall.escalation.exhaust')).toBe(false);
    expect(isOnCallEvent('oncall.escalation')).toBe(false);
    // The sibling escalation event is a DIFFERENT type — "the chain advanced"
    // and "the chain ended" must never collapse into one.
    expect(ONCALL_EVENT_TYPES.escalationExhausted).not.toBe(
      ONCALL_EVENT_TYPES.escalationPaged,
    );
  });
});
