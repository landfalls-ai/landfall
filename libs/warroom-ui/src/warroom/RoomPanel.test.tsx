// RoomPanel.test.tsx — the panel's pure pieces for feature 20260921-101054
// (FR-027): the `steer.recorded` payload and the append that follows a
// steering message. The component itself is a composition of tested parts
// (RosterStrip, ContextStrip, ChatStream, Composer) over live queries and is
// exercised in the browser, not here.
import type { IncidentEvent } from '../api/incidents';
import { appendSteerAfter, replyTargetFor, steerPayload, tokenSubjectOf } from './RoomPanel';

describe('steerPayload', () => {
  it('carries the focus and, when known, the seq of the message that steered', () => {
    expect(steerPayload('the 13:58 deploy', 12)).toEqual({ focus: 'the 13:58 deploy', sourceSeq: 12 });
    expect(steerPayload('the 13:58 deploy')).toEqual({ focus: 'the 13:58 deploy' });
    expect(steerPayload('x', -1)).toEqual({ focus: 'x' });
  });
});

describe('appendSteerAfter', () => {
  const cached: IncidentEvent[] = [
    { seq: 0, type: 'incident.opened', payload: {} },
    { seq: 1, type: 'chat.message', payload: { text: 'hi' } },
  ];

  it('claims the slot right after the message it follows, without a read', async () => {
    const append = jest.fn(async () => ({}));
    const fetchDelta = jest.fn(async () => []);
    await appendSteerAfter({ sourceSeq: 2, readCached: () => cached, fetchDelta, append }, 'the cache tier');
    expect(append).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledWith(3, { focus: 'the cache tier', sourceSeq: 2 });
    expect(fetchDelta).not.toHaveBeenCalled();
  });

  it('on a seq conflict, refetches the delta from the cached tail and retries once at the new tail', async () => {
    const append = jest
      .fn<Promise<unknown>, [number, Record<string, unknown>]>()
      .mockRejectedValueOnce(new Error('409 expectedSeq conflict'))
      .mockResolvedValueOnce({});
    const fetchDelta = jest.fn(async () => [
      { seq: 2, type: 'chat.message', payload: { text: '@Beacon focus on x' } },
      { seq: 3, type: 'chat.message', payload: { text: 'someone else' } },
    ]);
    await appendSteerAfter({ sourceSeq: 2, readCached: () => cached, fetchDelta, append }, 'x');
    expect(fetchDelta).toHaveBeenCalledWith(1);
    expect(append).toHaveBeenLastCalledWith(4, { focus: 'x', sourceSeq: 2 });
    expect(append).toHaveBeenCalledTimes(2);
  });

  it('surfaces any other refusal as-is, with no retry', async () => {
    const append = jest.fn(async () => {
      throw new Error('403 not a member');
    });
    const fetchDelta = jest.fn(async () => []);
    await expect(appendSteerAfter({ sourceSeq: 2, readCached: () => cached, fetchDelta, append }, 'x')).rejects.toThrow('403');
    expect(fetchDelta).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledTimes(1);
  });
});

describe('replyTargetFor / tokenSubjectOf (existing helpers, pinned)', () => {
  it('builds the reply line from a row', () => {
    const events: IncidentEvent[] = [{ seq: 5, type: 'chat.message', actorType: 'human', payload: { text: 'the cache stampede', displayName: 'Ana' } }];
    expect(replyTargetFor(events, 5)).toMatchObject({ seq: 5, preview: 'the cache stampede' });
    expect(replyTargetFor(events, 6)).toBeNull();
  });
  it('reads the sub from a JWT and null otherwise', () => {
    const payload = Buffer.from(JSON.stringify({ sub: 'u-1' })).toString('base64url');
    expect(tokenSubjectOf(`h.${payload}.s`)).toBe('u-1');
    expect(tokenSubjectOf('nope')).toBeNull();
  });
});
