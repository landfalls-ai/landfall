// eventsPolling.test.ts — the timeline poll's pure guarantees: the delta merge
// matches useLiveRoom's push semantics (dedupe by seq, sorted, reference-stable
// on no-op), and the cadence backs off while the socket is live. Pure module,
// no API client import (jest.config.ts's own constraint).
import {
  EVENTS_POLL_CONNECTED_MS,
  EVENTS_POLL_FALLBACK_MS,
  eventsRefetchInterval,
  lastSeqOf,
  mergeEvents,
} from './eventsPolling';

const ev = (seq: number) => ({ seq, type: 'chat.message', payload: {} });

describe('eventsRefetchInterval', () => {
  it('polls at the 1s fallback while the socket is down', () => {
    expect(eventsRefetchInterval(false)).toBe(EVENTS_POLL_FALLBACK_MS);
    expect(EVENTS_POLL_FALLBACK_MS).toBe(1000);
  });

  it('backs off to the reconciliation sweep while the socket is connected', () => {
    expect(eventsRefetchInterval(true)).toBe(EVENTS_POLL_CONNECTED_MS);
    expect(EVENTS_POLL_CONNECTED_MS).toBeGreaterThanOrEqual(10_000);
  });
});

describe('mergeEvents', () => {
  it('appends new events in seq order', () => {
    const merged = mergeEvents([ev(1), ev(2)], [ev(4), ev(3)]);
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('dedupes by seq — an event the socket already pushed is not doubled', () => {
    const merged = mergeEvents([ev(1), ev(2), ev(3)], [ev(2), ev(3), ev(4)]);
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('returns the SAME array reference when nothing is new (no re-render)', () => {
    const prev = [ev(1), ev(2)];
    expect(mergeEvents(prev, [])).toBe(prev);
    expect(mergeEvents(prev, [ev(1), ev(2)])).toBe(prev);
  });

  it('keeps events without a numeric seq rather than silently dropping them', () => {
    const noSeq = { type: 'chat.message', payload: {} };
    const merged = mergeEvents([ev(1)], [noSeq, ev(2)]);
    expect(merged).toHaveLength(3);
  });
});

describe('lastSeqOf', () => {
  it('is the highest numeric seq in the cache', () => {
    expect(lastSeqOf([ev(3), ev(7), ev(5)])).toBe(7);
  });

  it('is -1 for an empty/undefined cache or one with no numeric seqs, so the caller does a FULL fetch', () => {
    expect(lastSeqOf(undefined)).toBe(-1);
    expect(lastSeqOf([])).toBe(-1);
    expect(lastSeqOf([{ type: 'chat.message', payload: {} }])).toBe(-1);
  });
});
