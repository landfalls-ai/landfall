// useAppendRoomEvent.test.ts — feature 20260921-101054 (FR-016, FR-020): the
// pure append helper. expectedSeq comes from the cache, a 409 refetches and
// retries once, anything else surfaces.
import { appendWithRetry, isSeqConflict, nextExpectedSeq, type AppendDeps } from './useAppendRoomEvent';
import type { IncidentEvent } from '../../api/incidents';

const ev = (seq: number): IncidentEvent => ({ seq, type: 'chat.message', payload: {} });

describe('nextExpectedSeq', () => {
  it('is one past the highest cached seq, 0 when nothing is cached', () => {
    expect(nextExpectedSeq(undefined)).toBe(0);
    expect(nextExpectedSeq([])).toBe(0);
    expect(nextExpectedSeq([ev(3), ev(7), ev(5)])).toBe(8);
    expect(nextExpectedSeq([{ type: 'x', payload: {} }])).toBe(0);
  });
});

describe('isSeqConflict', () => {
  it('recognises the server wording and nothing else', () => {
    expect(isSeqConflict(new Error('Request failed (409)'))).toBe(true);
    expect(isSeqConflict(new Error('expectedSeq conflict'))).toBe(true);
    expect(isSeqConflict(new Error('Forbidden'))).toBe(false);
    expect(isSeqConflict('nope')).toBe(false);
  });
});

describe('appendWithRetry', () => {
  function deps(over: Partial<AppendDeps> = {}): AppendDeps & { calls: Array<[string, number, Record<string, unknown>]> } {
    const calls: Array<[string, number, Record<string, unknown>]> = [];
    return {
      calls,
      readCached: () => [ev(0), ev(1)],
      refetch: async () => [ev(0), ev(1), ev(2), ev(3)],
      append: async (type, expectedSeq, payload) => {
        calls.push([type, expectedSeq, payload]);
      },
      ...over,
    };
  }

  it('appends at the cached tail without any read', async () => {
    const d = deps();
    await appendWithRetry(d, 'chat.reaction', { targetSeq: 1, kind: 'on_it' });
    expect(d.calls).toEqual([['chat.reaction', 2, { targetSeq: 1, kind: 'on_it' }]]);
  });

  it('refetches and retries once on a seq conflict', async () => {
    let n = 0;
    const d = deps({
      append: async (type, expectedSeq, payload) => {
        d.calls.push([type, expectedSeq, payload]);
        if (n++ === 0) throw new Error('Request failed (409)');
      },
    });
    await appendWithRetry(d, 'chat.reaction', { targetSeq: 1, kind: 'pin' });
    expect(d.calls.map((c) => c[1])).toEqual([2, 4]);
  });

  it('does not retry a non-conflict failure, and a second conflict surfaces', async () => {
    const forbidden = deps({
      append: async () => {
        throw new Error('Forbidden');
      },
    });
    await expect(appendWithRetry(forbidden, 'chat.reaction', {})).rejects.toThrow('Forbidden');
    const stuck = deps({
      append: async () => {
        throw new Error('Request failed (409)');
      },
    });
    await expect(appendWithRetry(stuck, 'chat.reaction', {})).rejects.toThrow('409');
  });
});
