// escalation-outstanding.spec.ts (feature 056, research.md R3) — the pure
// timeout-elapsed predicate the sweep composes per-responder.

import { isOutstandingPastTimeout } from '../src';

const T0 = new Date('2026-08-19T12:00:00.000Z');
const sentAt = (minsBeforeNow: number) =>
  new Date(T0.getTime() - minsBeforeNow * 60_000).toISOString();

describe('isOutstandingPastTimeout', () => {
  it('is outstanding when not-joined and the timeout has elapsed', () => {
    expect(isOutstandingPastTimeout('not-joined', sentAt(10), 5, T0)).toBe(true);
  });

  it('is NOT outstanding before the timeout elapses', () => {
    expect(isOutstandingPastTimeout('not-joined', sentAt(2), 5, T0)).toBe(false);
  });

  it('is NOT outstanding once acknowledged, regardless of elapsed time', () => {
    expect(isOutstandingPastTimeout('acknowledged', sentAt(999), 5, T0)).toBe(false);
  });

  it('is NOT outstanding once joined (present or left), regardless of elapsed time', () => {
    expect(isOutstandingPastTimeout('joined-present', sentAt(999), 5, T0)).toBe(false);
    expect(isOutstandingPastTimeout('joined-left', sentAt(999), 5, T0)).toBe(false);
  });

  it('boundary: exactly at the timeout counts as outstanding (>=, not >)', () => {
    expect(isOutstandingPastTimeout('not-joined', sentAt(5), 5, T0)).toBe(true);
  });

  it('boundary: one second before the timeout does not count', () => {
    const almostFive = new Date(T0.getTime() - (5 * 60_000 - 1000)).toISOString();
    expect(isOutstandingPastTimeout('not-joined', almostFive, 5, T0)).toBe(false);
  });

  it('is pure: identical inputs -> identical output, no hidden clock read', () => {
    const a = isOutstandingPastTimeout('not-joined', sentAt(10), 5, T0);
    const b = isOutstandingPastTimeout('not-joined', sentAt(10), 5, T0);
    expect(a).toBe(b);
  });

  it('treats a malformed timestamp as never outstanding rather than throwing', () => {
    expect(isOutstandingPastTimeout('not-joined', 'not-a-real-date', 5, T0)).toBe(false);
  });

  it('FR-007a regression: a page with no send timestamp is never outstanding (draft != sent)', () => {
    // The sweep must source `sentAt` from a comms.message.SENT event, never a
    // drafted-but-unsent one. This spec can't assert the sweep's own wiring,
    // but it CAN assert the function never treats "no sentAt available" as
    // "outstanding" via a garbage/empty string.
    expect(isOutstandingPastTimeout('not-joined', '', 5, T0)).toBe(false);
  });
});
