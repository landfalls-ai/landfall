// useAppendRoomEvent.test.ts — feature 20260921-101054 (FR-016, FR-020): the
// pure append helper. expectedSeq comes from the cache, a 409 refetches and
// retries once, anything else surfaces.
import { appendWithRetry, isSeqConflict, nextExpectedSeq, type AppendDeps } from './useAppendRoomEvent';
import { ApiRequestError, isSeqConflict as apiIsSeqConflict, type IncidentEvent } from '../../api/incidents';

const ev = (seq: number): IncidentEvent => ({ seq, type: 'chat.message', payload: {} });

describe('nextExpectedSeq', () => {
  it('is one past the highest cached seq, 0 when nothing is cached', () => {
    expect(nextExpectedSeq(undefined)).toBe(0);
    expect(nextExpectedSeq([])).toBe(0);
    expect(nextExpectedSeq([ev(3), ev(7), ev(5)])).toBe(8);
    expect(nextExpectedSeq([{ type: 'x', payload: {} }])).toBe(0);
  });
});

// 2026-09-21 review (non-blocking): this module used to reimplement
// `isSeqConflict` with its own broader `/409|conflict|seq/i` regex, so a
// wholly unrelated validation error that merely MENTIONS "seq" (a schema
// error, say) misread as a retryable conflict. It now re-exports
// `api/incidents.ts`'s real check.
describe('isSeqConflict (re-exported from api/incidents.ts)', () => {
  it('is the exact same function api/incidents.ts exports', () => {
    expect(isSeqConflict).toBe(apiIsSeqConflict);
  });

  it('recognises a real 409 (by status, or by the server\'s exact wording) and nothing broader', () => {
    expect(isSeqConflict(new ApiRequestError('stale', 409))).toBe(true);
    expect(isSeqConflict(new ApiRequestError('stale', 403))).toBe(false);
    expect(isSeqConflict(new Error('Request failed (409)'))).toBe(true);
    expect(isSeqConflict(new Error('expectedSeq stale'))).toBe(true);
    expect(isSeqConflict(new Error('Forbidden'))).toBe(false);
    expect(isSeqConflict('nope')).toBe(false);
    // The old broad regex used to true-positive on either of these; a real
    // unrelated error must not be misread as a retryable seq conflict.
    expect(isSeqConflict(new Error('unexpected end of JSON sequence'))).toBe(false);
    expect(isSeqConflict(new Error('conflict: two members edited the same field'))).toBe(false);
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
        return { seq: expectedSeq, type, payload };
      },
      ...over,
    };
  }

  it('appends at the cached tail without any read', async () => {
    const d = deps();
    await appendWithRetry(d, 'chat.reaction', { targetSeq: 1, kind: 'on_it' });
    expect(d.calls).toEqual([['chat.reaction', 2, { targetSeq: 1, kind: 'on_it' }]]);
  });

  // feature 20260921-190000: the sharer's own adoption transition reads the
  // appended event's seq straight off this resolution — a regression here
  // would silently break "don't offer me my own share back."
  it('resolves with the appended event, not void', async () => {
    const d = deps();
    const result = await appendWithRetry(d, 'chat.reaction', { targetSeq: 1, kind: 'on_it' });
    expect(result).toEqual({ seq: 2, type: 'chat.reaction', payload: { targetSeq: 1, kind: 'on_it' } });
  });
  it('resolves with the event from the RETRY attempt, not the failed first one', async () => {
    let n = 0;
    const d = deps({
      append: async (type, expectedSeq, payload) => {
        d.calls.push([type, expectedSeq, payload]);
        if (n++ === 0) throw new Error('Request failed (409)');
        return { seq: expectedSeq, type, payload };
      },
    });
    const result = await appendWithRetry(d, 'chat.reaction', { targetSeq: 1, kind: 'pin' });
    expect(result).toEqual({ seq: 4, type: 'chat.reaction', payload: { targetSeq: 1, kind: 'pin' } });
  });

  it('refetches and retries once on a seq conflict', async () => {
    let n = 0;
    const d = deps({
      append: async (type, expectedSeq, payload) => {
        d.calls.push([type, expectedSeq, payload]);
        if (n++ === 0) throw new Error('Request failed (409)');
        return { seq: expectedSeq, type, payload };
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
