// draft-once.spec.ts: the extracted at-most-once draft (specs/20261017-120818-jira-follow-ups,
// senior design review findings 4 and 12).
import { ConflictException } from '@nestjs/common';
import { draftMessageOnce, IN_FLIGHT_GRACE_MS } from './draft-once';

interface Ev { seq: number; type: string; actorType?: 'human' | 'system'; actorId?: string; occurredAt?: string; payload: Record<string, unknown> }

function harness(initial: Ev[] = [], opts: { conflictOnce?: Ev } = {}) {
  const timeline = [...initial];
  let raced = false;
  const push = (dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorType: 'human' | 'system', actorId: string) => {
    // Simulate a concurrent writer that lands its own draft first.
    if (opts.conflictOnce && !raced) {
      raced = true;
      timeline.push(opts.conflictOnce);
      throw new ConflictException('seq taken');
    }
    timeline.push({ seq: dto.expectedSeq, type: dto.type, actorType, actorId, occurredAt: new Date().toISOString(), payload: dto.payload });
    return Promise.resolve({});
  };
  const incidents = {
    getTimeline: jest.fn(async () => timeline),
    appendEvent: jest.fn((_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) => push(dto, 'human', actor)),
    appendSystemEvent: jest.fn((_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) => push(dto, 'system', actor)),
  };
  return { incidents, timeline };
}

const ARGS = { idempotencyKey: 'k:1', channel: '#c', body: 'b', kind: 'x', extra: { followUpId: 'f' } };
const draftAt = (at: string, messageId = 'msg-old'): Ev => ({
  seq: 0,
  type: 'comms.message.drafted',
  occurredAt: at,
  payload: { messageId, version: 'v1', channel: '#c', body: 'b', kind: 'x', idempotencyKey: 'k:1' },
});

describe('draftMessageOnce', () => {
  it('drafts once, with the key and extra fields, as the given actor', async () => {
    const h = harness();
    const r = await draftMessageOnce(h.incidents, 's', 'i', { ...ARGS, actor: { type: 'human', id: 'user-1' } });
    expect(r).toMatchObject({ status: 'drafted', messageId: expect.stringMatching(/^msg-/), version: expect.any(String) });
    expect(h.incidents.appendEvent).toHaveBeenCalledTimes(1);
    expect(h.incidents.appendSystemEvent).not.toHaveBeenCalled();
    expect(h.timeline[0]).toMatchObject({ actorType: 'human', actorId: 'user-1', payload: { idempotencyKey: 'k:1', followUpId: 'f' } });
  });

  it('a system actor appends through appendSystemEvent', async () => {
    const h = harness();
    await draftMessageOnce(h.incidents, 's', 'i', { ...ARGS, actor: { type: 'system', id: 'oncall-service' } });
    expect(h.incidents.appendSystemEvent).toHaveBeenCalledTimes(1);
  });

  it('a racing writer that drafted first wins: the loser reports it and drafts nothing', async () => {
    const winner = draftAt(new Date().toISOString(), 'msg-winner');
    const h = harness([], { conflictOnce: winner });
    const r = await draftMessageOnce(h.incidents, 's', 'i', { ...ARGS, actor: { type: 'human', id: 'u' }, inFlightGraceMs: IN_FLIGHT_GRACE_MS });
    expect(r).toEqual({ status: 'existing', messageId: 'msg-winner', state: 'in-flight' });
    expect(h.timeline.filter((e) => e.type === 'comms.message.drafted')).toHaveLength(1);
  });

  it('without a grace, an unsettled draft is reported as pending (the escalation path)', async () => {
    const h = harness([draftAt('2020-01-01T00:00:00Z')]);
    expect(await draftMessageOnce(h.incidents, 's', 'i', { ...ARGS, actor: { type: 'human', id: 'u' } })).toEqual({ status: 'existing', messageId: 'msg-old', state: 'pending' });
    expect(h.timeline).toHaveLength(1);
  });

  it('a stale unsettled draft is recorded as interrupted, explicitly, and reported failed (review finding 4)', async () => {
    const now = new Date('2026-10-17T12:00:00Z');
    const h = harness([draftAt(new Date(now.getTime() - IN_FLIGHT_GRACE_MS - 1000).toISOString())]);
    const r = await draftMessageOnce(h.incidents, 's', 'i', { ...ARGS, actor: { type: 'human', id: 'user-1' }, now, inFlightGraceMs: IN_FLIGHT_GRACE_MS });
    expect(r).toEqual({ status: 'existing', messageId: 'msg-old', state: 'failed', reason: 'interrupted' });
    expect(h.timeline.at(-1)).toMatchObject({ type: 'comms.message.failed', actorType: 'human', actorId: 'user-1', payload: { messageId: 'msg-old', reason: 'interrupted' } });
  });

  it('reports a sent or failed draft without writing', async () => {
    const sent = harness([draftAt('2020-01-01T00:00:00Z'), { seq: 1, type: 'comms.message.sent', payload: { messageId: 'msg-old', simulated: false, output: '{"key":"OPS-1"}' } }]);
    expect(await draftMessageOnce(sent.incidents, 's', 'i', { ...ARGS, actor: { type: 'human', id: 'u' }, inFlightGraceMs: 1 })).toEqual({
      status: 'existing',
      messageId: 'msg-old',
      state: 'sent',
      simulated: false,
      output: '{"key":"OPS-1"}',
    });
    const failed = harness([draftAt('2020-01-01T00:00:00Z'), { seq: 1, type: 'comms.message.failed', payload: { messageId: 'msg-old', reason: 'Jira HTTP 400' } }]);
    expect(await draftMessageOnce(failed.incidents, 's', 'i', { ...ARGS, actor: { type: 'human', id: 'u' }, inFlightGraceMs: 1 })).toEqual({
      status: 'existing',
      messageId: 'msg-old',
      state: 'failed',
      reason: 'Jira HTTP 400',
    });
    expect(sent.timeline).toHaveLength(2);
    expect(failed.timeline).toHaveLength(2);
  });
});
