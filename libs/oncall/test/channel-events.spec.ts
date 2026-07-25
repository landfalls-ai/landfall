// channel-events.spec.ts (T020, US2) — channel event payload shape + mirror
// projection gate.
import {
  channelBoundEvent,
  channelMirroredEvent,
  projectChannelMirror,
  isOnCallEvent,
  ONCALL_EVENT_TYPES,
} from '../src';
import type { OnCallEvent } from '../src';

describe('channel event builders', () => {
  it('channelBoundEvent payload shape', () => {
    const e = channelBoundEvent('C0INC123', true, '2026-07-26T00:00:00.000Z');
    expect(e.type).toBe(ONCALL_EVENT_TYPES.channelBound);
    expect(e.payload).toMatchObject({ channelRef: 'C0INC123', created: true });
  });

  it('channelMirroredEvent carries the egress mode', () => {
    const e = channelMirroredEvent('C0INC123', 'h7f3', '169', 'simulated', '2026-07-26T00:00:01.000Z');
    expect(e.type).toBe(ONCALL_EVENT_TYPES.channelMirrored);
    expect(e.payload).toMatchObject({ channelRef: 'C0INC123', statusHash: 'h7f3', pinnedMessageRef: '169', egressMode: 'simulated' });
  });

  it('isOnCallEvent identifies the family', () => {
    expect(isOnCallEvent('oncall.resolved')).toBe(true);
    expect(isOnCallEvent('oncall.channel.bound')).toBe(true);
    expect(isOnCallEvent('comms.message.drafted')).toBe(false);
  });
});

describe('projectChannelMirror', () => {
  const bound = channelBoundEvent('C0INC123', true, 't0');
  const mirrored = channelMirroredEvent('C0INC123', 'h7f3', '169', 'simulated', 't1');
  const evts: OnCallEvent[] = [
    { seq: 0, type: bound.type, payload: bound.payload },
    { seq: 1, type: mirrored.type, payload: mirrored.payload },
  ];

  it('folds bound + mirrored into ChannelMirrorState', () => {
    const s = projectChannelMirror(evts, true);
    expect(s).toBeDefined();
    expect(s!.channelRef).toBe('C0INC123');
    expect(s!.created).toBe(true);
    expect(s!.lastStatusHash).toBe('h7f3');
    expect(s!.pinnedMessageRef).toBe('169');
    expect(s!.frozen).toBe(false);
  });

  it('frozen once the incident is not OPEN (FR-010)', () => {
    const s = projectChannelMirror(evts, false);
    expect(s!.frozen).toBe(true);
  });

  it('no binding yet → undefined', () => {
    expect(projectChannelMirror([], true)).toBeUndefined();
  });
});
