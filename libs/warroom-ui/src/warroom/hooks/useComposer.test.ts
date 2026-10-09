// useComposer.test.ts — the composer's pure guarantees (feature
// 20260921-101054, FR-018/FR-020): expectedSeq comes from the cache, the
// optimistic echo is inserted/reconciled/dropped by seq, and the payload
// carries only the optional fields that were actually set.
import type { IncidentEvent } from '../../api/incidents';
import {
  buildChatPayload,
  confirmedRow,
  dropPending,
  isSendable,
  nextExpectedSeq,
  pendingRow,
  reconcile,
  withPending,
} from './useComposer';

const ev = (seq: number, extra: Partial<IncidentEvent> = {}): IncidentEvent => ({
  seq,
  type: 'chat.message',
  payload: { text: `m${seq}` },
  ...extra,
});

describe('nextExpectedSeq', () => {
  it('is 0 for an empty or missing cache', () => {
    expect(nextExpectedSeq(undefined)).toBe(0);
    expect(nextExpectedSeq([])).toBe(0);
  });
  it('is max settled seq + 1, ignoring pending echoes', () => {
    expect(nextExpectedSeq([ev(3), ev(7), ev(5)])).toBe(8);
    expect(nextExpectedSeq([ev(3), ev(4, { pending: true })])).toBe(4);
  });
});

describe('withPending / reconcile / dropPending', () => {
  it('inserts the echo in seq order and marks it pending', () => {
    const echo = pendingRow(3, { text: 'hi' }, '2026-09-21T10:00:00.000Z');
    const out = withPending([ev(1), ev(2)], echo);
    expect(out.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(out[2]).toMatchObject({ pending: true, type: 'chat.message', actorType: 'human', payload: { text: 'hi' } });
  });

  it('replaces the echo with the real row at the same seq', () => {
    const echo = pendingRow(3, { text: 'hi' });
    const cache = withPending([ev(1), ev(2)], echo);
    const real = ev(3, { actorType: 'human', actorId: 'u1', payload: { text: 'hi', displayName: 'Ana' } });
    const out = reconcile(cache, real);
    expect(out.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(out[2].pending).toBeUndefined();
    expect(out[2].payload).toEqual({ text: 'hi', displayName: 'Ana' });
    expect(out.filter((e) => e.pending)).toHaveLength(0);
  });

  it('is a no-op replace when a push already landed the real row', () => {
    const cache = [ev(1), ev(2), ev(3, { payload: { text: 'hi', displayName: 'Ana' } })];
    const out = reconcile(cache, ev(3, { payload: { text: 'hi', displayName: 'Ana' } }));
    expect(out.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(out.filter((e) => e.seq === 3)).toHaveLength(1);
  });

  it('drops only the pending echo at the failed seq', () => {
    const cache = withPending([ev(1), ev(2)], pendingRow(3, { text: 'x' }));
    expect(dropPending(cache, 3).map((e) => e.seq)).toEqual([1, 2]);
    expect(dropPending(cache, 2).map((e) => e.seq)).toEqual([1, 2, 3]);
  });
});

describe('confirmedRow', () => {
  it('prefers the server row and fills gaps from the echo', () => {
    const echo = pendingRow(4, { text: 'a' }, '2026-09-21T10:00:00.000Z');
    const row = confirmedRow({ seq: 4, actorId: 'u1', payload: { text: 'a', displayName: 'Ana' } }, echo);
    expect(row).toEqual({
      seq: 4,
      type: 'chat.message',
      actorType: 'human',
      actorId: 'u1',
      payload: { text: 'a', displayName: 'Ana' },
      occurredAt: '2026-09-21T10:00:00.000Z',
    });
    expect('pending' in row).toBe(false);
  });
});

describe('buildChatPayload / isSendable', () => {
  it('a plain string is `{ text }` only', () => {
    expect(buildChatPayload('hello')).toEqual({ text: 'hello' });
    expect(buildChatPayload({ text: 'hello', attachments: [], mentions: [] })).toEqual({ text: 'hello' });
  });
  it('carries inReplyToSeq, attachments and mentions when set', () => {
    const p = buildChatPayload({
      text: 'see this',
      inReplyToSeq: 12,
      attachments: [{ artifactId: 'a1', name: 'paste.txt', contentType: 'text/plain' }],
      mentions: [{ kind: 'beacon', id: 'beacon', name: 'Beacon' }],
    });
    expect(p.inReplyToSeq).toBe(12);
    expect(p.attachments).toHaveLength(1);
    expect(p.mentions?.[0]).toEqual({ kind: 'beacon', id: 'beacon', name: 'Beacon' });
  });
  it('an attachment makes an empty text sendable; blank text alone is not', () => {
    expect(isSendable('   ')).toBe(false);
    expect(isSendable({ text: '', attachments: [{ artifactId: 'a', name: 'n', contentType: 'text/plain' }] })).toBe(true);
    expect(isSendable('hi')).toBe(true);
  });
});
