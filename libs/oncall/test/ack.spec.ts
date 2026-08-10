// ack.spec.ts (T004, feature 055) — the round-scoped ack decision (FR-004/FR-005,
// SC-002/SC-004). Pure function, no infrastructure.
import { resolveAckState } from '../src';
import type { AckEventRef } from '../src';

const ack = (responderId: string, resolutionSeq: number): AckEventRef => ({ responderId, resolutionSeq });

describe('resolveAckState (FR-004 / FR-005)', () => {
  it('an exact (responderId, resolutionSeq) match → already acknowledged (FR-004)', () => {
    expect(resolveAckState([ack('PUSER1', 2)], 'PUSER1', 2)).toBe(true);
  });

  it('no events at all → not acknowledged', () => {
    expect(resolveAckState([], 'PUSER1', 1)).toBe(false);
  });

  it("an OLDER round's ack does not satisfy the current round (FR-005 / SC-004)", () => {
    // Dana answered page 1; the incident re-paged (round 2). Round 2 is unanswered,
    // and must stay that way so escalation still fires.
    expect(resolveAckState([ack('PUSER1', 1)], 'PUSER1', 2)).toBe(false);
  });

  it("a LATER round's ack does not retroactively satisfy an earlier round", () => {
    expect(resolveAckState([ack('PUSER1', 3)], 'PUSER1', 2)).toBe(false);
  });

  it('another responder acking the same round does not acknowledge for me', () => {
    expect(resolveAckState([ack('PUSER2', 2)], 'PUSER1', 2)).toBe(false);
  });

  it('finds the match among many events, in any order, across rounds and responders', () => {
    const events = [ack('PUSER2', 3), ack('PUSER1', 1), ack('PUSER3', 2), ack('PUSER1', 2)];
    expect(resolveAckState(events, 'PUSER1', 2)).toBe(true);
    expect(resolveAckState(events, 'PUSER2', 2)).toBe(false);
    expect(resolveAckState(events, 'PUSER3', 2)).toBe(true);
  });

  it('is idempotent-safe: a duplicate ack on the timeline still reads as acknowledged once', () => {
    // Both paths (Slack link + room button) racing produce two events at worst;
    // the decision is a boolean, so it cannot double-count (FR-009 / FR-010).
    expect(resolveAckState([ack('PUSER1', 2), ack('PUSER1', 2)], 'PUSER1', 2)).toBe(true);
  });

  it('matches responder ids strictly — never case- or whitespace-insensitively', () => {
    // Both sides come from the same roster projection, so a normalizing compare
    // could only conflate distinct responders; a false positive would silently
    // discard a real acknowledgement.
    expect(resolveAckState([ack('puser1', 2)], 'PUSER1', 2)).toBe(false);
    expect(resolveAckState([ack(' PUSER1', 2)], 'PUSER1', 2)).toBe(false);
  });

  it('does not treat a string round as equal to the numeric round', () => {
    expect(resolveAckState([{ responderId: 'PUSER1', resolutionSeq: '2' } as unknown as AckEventRef], 'PUSER1', 2)).toBe(
      false,
    );
  });

  it('tolerates a missing/holey event list rather than throwing', () => {
    expect(resolveAckState(undefined as unknown as AckEventRef[], 'PUSER1', 1)).toBe(false);
    expect(resolveAckState([null as unknown as AckEventRef, ack('PUSER1', 1)], 'PUSER1', 1)).toBe(true);
  });

  it('performs no I/O — the decision is a pure function of its arguments', () => {
    const events = [ack('PUSER1', 2)];
    const snapshot = JSON.stringify(events);
    expect(resolveAckState(events, 'PUSER1', 2)).toBe(true);
    expect(resolveAckState(events, 'PUSER1', 2)).toBe(true);
    expect(JSON.stringify(events)).toBe(snapshot); // inputs untouched
  });
});
