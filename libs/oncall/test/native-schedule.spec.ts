// native-schedule.spec.ts — the reference table for Landfall's own schedule
// engine (specs/20261017-130858-native-oncall, SC-002). Every expected instant
// below was computed by hand from the zone's published offsets, not by asking
// the engine, so a regression in the engine cannot quietly rewrite its own
// expectations.
//
// 2026 transitions used:
//   Europe/London     spring 29 Mar 01:00 GMT -> 02:00 BST, fall 25 Oct 02:00 BST -> 01:00 GMT
//   America/New_York  spring 8 Mar 02:00 EST -> 03:00 EDT,  fall 1 Nov 02:00 EDT -> 01:00 EST
//   Asia/Jerusalem    spring 27 Mar 02:00 IST -> 03:00 IDT, fall 25 Oct 02:00 IDT -> 01:00 IST

import {
  MAX_SEGMENTS,
  isValidTimeZone,
  portCurrentNext,
  shiftsMerged,
  shiftsUnmerged,
  whoIsOnCall,
  type NativeLayer,
  type NativeOverride,
  type NativeSchedule,
} from '../src';

function layer(over: Partial<NativeLayer> & Pick<NativeLayer, 'id'>): NativeLayer {
  return {
    precedence: 1,
    startsAtLocal: '2026-03-02T09:00',
    shift: { kind: 'weekly' },
    handoffTime: '09:00',
    memberUserIds: ['A', 'B', 'C'],
    restrictions: [],
    ...over,
  };
}

function schedule(timeZone: string, layers: NativeLayer[], overrides: NativeOverride[] = []): NativeSchedule {
  return { timeZone, layers, overrides };
}

const who = (s: NativeSchedule, at: string) => whoIsOnCall(s, at).userId;

describe('weekly rotation, Europe/London, across the spring change', () => {
  const s = schedule('Europe/London', [layer({ id: 'L1' })]);

  it.each([
    ['2026-03-02T09:00:00.000Z', 'A'], // Mon 09:00 GMT, the first handoff
    ['2026-03-09T08:59:59.000Z', 'A'],
    ['2026-03-09T09:00:00.000Z', 'B'],
    ['2026-03-16T09:00:00.000Z', 'C'],
    ['2026-03-23T09:00:00.000Z', 'A'],
    // 30 Mar 09:00 BST is 08:00Z: the handoff keeps its local time.
    ['2026-03-30T07:59:59.000Z', 'A'],
    ['2026-03-30T08:00:00.000Z', 'B'],
    ['2026-04-06T08:00:00.000Z', 'C'],
  ])('at %s the on-call is %s', (at, expected) => {
    expect(who(s, at)).toBe(expected);
  });

  it('is nobody before the layer starts', () => {
    expect(who(s, '2026-03-02T08:59:00.000Z')).toBeNull();
    expect(whoIsOnCall(s, '2026-03-01T00:00:00.000Z').source).toBe('gap');
  });

  it('reports current and next with real shift boundaries for the port', () => {
    expect(portCurrentNext(s, '2026-03-25T12:00:00.000Z')).toEqual({
      current: { userId: 'A', startsAt: '2026-03-23T09:00:00.000Z', endsAt: '2026-03-30T08:00:00.000Z' },
      next: { userId: 'B', startsAt: '2026-03-30T08:00:00.000Z', endsAt: '2026-04-06T08:00:00.000Z' },
    });
  });

  it('gives the same port answer on every read inside one shift (no churn)', () => {
    const a = portCurrentNext(s, '2026-03-24T00:00:00.000Z');
    const b = portCurrentNext(s, '2026-03-29T23:00:00.000Z');
    expect(a).toEqual(b);
  });

  it('reports segmentEnd as the next handoff', () => {
    expect(whoIsOnCall(s, '2026-03-25T12:00:00.000Z').segmentEnd).toBe('2026-03-30T08:00:00.000Z');
  });
});

describe('daily rotation, America/New_York, across the spring change', () => {
  const s = schedule('America/New_York', [
    layer({ id: 'L1', startsAtLocal: '2026-03-06T09:00', shift: { kind: 'daily' }, memberUserIds: ['A', 'B'] }),
  ]);

  it('hands off at 09:00 local each day, so the 7 March shift is 23 hours', () => {
    expect(shiftsUnmerged(s, '2026-03-06T14:00:00.000Z', '2026-03-09T13:00:00.000Z')).toEqual([
      { start: '2026-03-06T14:00:00.000Z', end: '2026-03-07T14:00:00.000Z', userId: 'A', source: 'layer', layerId: 'L1' },
      { start: '2026-03-07T14:00:00.000Z', end: '2026-03-08T13:00:00.000Z', userId: 'B', source: 'layer', layerId: 'L1' },
      { start: '2026-03-08T13:00:00.000Z', end: '2026-03-09T13:00:00.000Z', userId: 'A', source: 'layer', layerId: 'L1' },
    ]);
  });
});

describe('a handoff time that does not exist (spring forward, America/New_York)', () => {
  // 02:30 does not exist on 8 March: luxon pushes it forward by the gap, to
  // 03:30 EDT = 07:30Z. The next day recovers 02:30 EDT = 06:30Z.
  const s = schedule('America/New_York', [
    layer({ id: 'L1', startsAtLocal: '2026-03-06T02:30', shift: { kind: 'daily' }, handoffTime: '02:30', memberUserIds: ['A', 'B'] }),
  ]);

  it('resolves to the next valid local time, and the rotation recovers the day after', () => {
    expect(shiftsUnmerged(s, '2026-03-07T07:30:00.000Z', '2026-03-09T06:30:00.000Z').map((x) => [x.start, x.userId])).toEqual([
      ['2026-03-07T07:30:00.000Z', 'B'],
      ['2026-03-08T07:30:00.000Z', 'A'],
    ]);
    expect(who(s, '2026-03-09T06:30:00.000Z')).toBe('B');
  });
});

describe('an ambiguous handoff time (fall back, Asia/Jerusalem)', () => {
  // 01:30 happens twice on 25 October; the first occurrence (+03:00) is used.
  const s = schedule('Asia/Jerusalem', [
    layer({ id: 'L1', startsAtLocal: '2026-10-23T01:30', shift: { kind: 'daily' }, handoffTime: '01:30', memberUserIds: ['A', 'B'] }),
  ]);

  it('uses the first occurrence, so the 25 October shift is 25 hours', () => {
    expect(shiftsUnmerged(s, '2026-10-22T22:30:00.000Z', '2026-10-26T23:30:00.000Z').map((x) => [x.start, x.end, x.userId])).toEqual([
      ['2026-10-22T22:30:00.000Z', '2026-10-23T22:30:00.000Z', 'A'],
      ['2026-10-23T22:30:00.000Z', '2026-10-24T22:30:00.000Z', 'B'],
      ['2026-10-24T22:30:00.000Z', '2026-10-25T23:30:00.000Z', 'A'],
      ['2026-10-25T23:30:00.000Z', '2026-10-26T23:30:00.000Z', 'B'],
    ]);
  });
});

describe('Asia/Jerusalem spring change (a Friday)', () => {
  const s = schedule('Asia/Jerusalem', [
    layer({ id: 'L1', startsAtLocal: '2026-03-25T09:00', shift: { kind: 'daily' }, memberUserIds: ['A', 'B'] }),
  ]);

  it('keeps 09:00 local: 07:00Z before the change, 06:00Z after', () => {
    expect(who(s, '2026-03-26T06:59:00.000Z')).toBe('A');
    expect(who(s, '2026-03-26T07:00:00.000Z')).toBe('B');
    expect(who(s, '2026-03-27T05:59:00.000Z')).toBe('B');
    expect(who(s, '2026-03-27T06:00:00.000Z')).toBe('A');
  });
});

describe('hours shifts are absolute durations (PagerDuty parity, review #8)', () => {
  const s = schedule('America/New_York', [
    layer({ id: 'L1', startsAtLocal: '2026-03-07T20:00', shift: { kind: 'hours', hours: 12 }, handoffTime: '20:00', memberUserIds: ['A', 'B'] }),
  ]);

  it('adds 12 real hours across the change, so the local handoff moves to 09:00', () => {
    expect(shiftsUnmerged(s, '2026-03-08T01:00:00.000Z', '2026-03-09T01:00:00.000Z').map((x) => [x.start, x.userId])).toEqual([
      ['2026-03-08T01:00:00.000Z', 'A'],
      ['2026-03-08T13:00:00.000Z', 'B'],
    ]);
  });
});

describe('Europe/London fall back, weekly', () => {
  const s = schedule('Europe/London', [layer({ id: 'L1', startsAtLocal: '2026-10-19T09:00', memberUserIds: ['A', 'B'] })]);

  it('keeps the Monday 09:00 handoff: 08:00Z in BST, 09:00Z in GMT', () => {
    expect(who(s, '2026-10-19T08:00:00.000Z')).toBe('A');
    expect(who(s, '2026-10-26T08:59:00.000Z')).toBe('A');
    expect(who(s, '2026-10-26T09:00:00.000Z')).toBe('B');
  });
});

describe('restrictions', () => {
  // Weekdays 09:00-17:00 London (higher precedence) over a 24/7 layer.
  const s = schedule('Europe/London', [
    layer({ id: 'BIZ', precedence: 2, memberUserIds: ['X'], restrictions: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '09:00', to: '17:00' }] }),
    layer({ id: 'ALL', precedence: 1, memberUserIds: ['Y'] }),
  ]);

  it('a weekday inside the window is the restricted layer', () => {
    expect(who(s, '2026-03-04T10:00:00.000Z')).toBe('X'); // Wed 10:00 GMT
  });

  it('a Saturday falls through to the layer below', () => {
    expect(who(s, '2026-03-07T12:00:00.000Z')).toBe('Y');
  });

  it('a weekday evening falls through too, and the boundary is at 17:00 local', () => {
    expect(who(s, '2026-03-04T16:59:00.000Z')).toBe('X');
    expect(who(s, '2026-03-04T17:00:00.000Z')).toBe('Y');
  });

  it('with no layer below, outside the window is a visible gap', () => {
    const only = schedule('Europe/London', [s.layers[0]]);
    expect(whoIsOnCall(only, '2026-03-07T12:00:00.000Z')).toMatchObject({ userId: null, source: 'gap' });
    const segs = shiftsMerged(only, '2026-03-06T00:00:00.000Z', '2026-03-07T00:00:00.000Z');
    expect(segs.map((x) => [x.start, x.end, x.source])).toEqual([
      ['2026-03-06T00:00:00.000Z', '2026-03-06T09:00:00.000Z', 'gap'],
      ['2026-03-06T09:00:00.000Z', '2026-03-06T17:00:00.000Z', 'layer'],
      ['2026-03-06T17:00:00.000Z', '2026-03-07T00:00:00.000Z', 'gap'],
    ]);
  });

  it('a window that wraps midnight belongs to the weekday its from falls on', () => {
    const night = schedule('America/New_York', [
      layer({ id: 'N', startsAtLocal: '2026-02-02T09:00', memberUserIds: ['N'], restrictions: [{ days: ['fri'], from: '22:00', to: '06:00' }] }),
    ]);
    // Fri 6 Feb 2026 22:00 EST = Sat 03:00Z; Sat 06:00 EST = 11:00Z.
    expect(who(night, '2026-02-07T02:59:00.000Z')).toBeNull();
    expect(who(night, '2026-02-07T03:00:00.000Z')).toBe('N');
    expect(who(night, '2026-02-07T10:59:00.000Z')).toBe('N');
    expect(who(night, '2026-02-07T11:00:00.000Z')).toBeNull();
    // Saturday night is not covered: Saturday is not in its days.
    expect(who(night, '2026-02-08T04:00:00.000Z')).toBeNull();
    // Friday early morning is not covered: that would be Thursday's window.
    expect(who(night, '2026-02-06T10:00:00.000Z')).toBeNull();
  });
});

describe('precedence', () => {
  it('the higher precedence decides, whatever the input order', () => {
    const low = layer({ id: 'LOW', precedence: 1, memberUserIds: ['L'] });
    const high = layer({ id: 'HIGH', precedence: 5, memberUserIds: ['H'] });
    expect(who(schedule('UTC', [low, high]), '2026-03-04T10:00:00.000Z')).toBe('H');
    expect(who(schedule('UTC', [high, low]), '2026-03-04T10:00:00.000Z')).toBe('H');
  });

  it('an empty higher layer contributes nobody and the next one down covers', () => {
    const empty = layer({ id: 'EMPTY', precedence: 5, memberUserIds: [] });
    const low = layer({ id: 'LOW', precedence: 1, memberUserIds: ['L'] });
    expect(who(schedule('UTC', [empty, low]), '2026-03-04T10:00:00.000Z')).toBe('L');
    expect(whoIsOnCall(schedule('UTC', [empty]), '2026-03-04T10:00:00.000Z').source).toBe('gap');
  });
});

describe('overrides', () => {
  const base = layer({ id: 'L1', startsAtLocal: '2026-03-02T09:00', memberUserIds: ['A'] });
  const o1: NativeOverride = { id: 'o1', userId: 'S', startsAt: '2026-03-05T18:00:00.000Z', endsAt: '2026-03-06T09:00:00.000Z', createdAt: '2026-03-01T00:00:00.000Z' };
  const o2: NativeOverride = { id: 'o2', userId: 'T', startsAt: '2026-03-06T00:00:00.000Z', endsAt: '2026-03-06T12:00:00.000Z', createdAt: '2026-03-02T00:00:00.000Z' };
  const s = schedule('UTC', [base], [o1, o2]);

  it('an override wins over every layer inside its window', () => {
    expect(whoIsOnCall(s, '2026-03-05T20:00:00.000Z')).toMatchObject({ userId: 'S', source: 'override', overrideId: 'o1' });
  });

  it('the newest-created override wins where two overlap', () => {
    expect(who(s, '2026-03-06T01:00:00.000Z')).toBe('T');
    expect(who(schedule('UTC', [base], [o2, o1]), '2026-03-06T01:00:00.000Z')).toBe('T');
  });

  it('the layer applies again once the override ends, and removing it restores the layer', () => {
    expect(who(s, '2026-03-06T12:00:00.000Z')).toBe('A');
    expect(who(schedule('UTC', [base]), '2026-03-05T20:00:00.000Z')).toBe('A');
  });

  it('lists the override as its own segment', () => {
    expect(shiftsMerged(s, '2026-03-05T12:00:00.000Z', '2026-03-06T18:00:00.000Z').map((x) => [x.start, x.userId, x.source])).toEqual([
      ['2026-03-05T12:00:00.000Z', 'A', 'layer'],
      ['2026-03-05T18:00:00.000Z', 'S', 'override'],
      ['2026-03-06T00:00:00.000Z', 'T', 'override'],
      ['2026-03-06T12:00:00.000Z', 'A', 'layer'],
    ]);
  });
});

describe('start and end bounds', () => {
  it('a layer contributes nothing before its start or after its end', () => {
    const s = schedule('UTC', [layer({ id: 'L1', startsAtLocal: '2026-03-02T09:00', endsAtLocal: '2026-03-09T09:00', memberUserIds: ['A'] })]);
    expect(who(s, '2026-03-02T08:00:00.000Z')).toBeNull();
    expect(who(s, '2026-03-05T08:00:00.000Z')).toBe('A');
    expect(who(s, '2026-03-09T09:00:00.000Z')).toBeNull();
  });

  it('a start before the first handoff is a lead-in by the first member, who hands off at the handoff', () => {
    const s = schedule('UTC', [layer({ id: 'L1', startsAtLocal: '2026-03-02T08:00', shift: { kind: 'daily' }, memberUserIds: ['A', 'B'] })]);
    expect(who(s, '2026-03-02T08:30:00.000Z')).toBe('A');
    expect(who(s, '2026-03-02T09:00:00.000Z')).toBe('B');
    expect(who(s, '2026-03-03T09:00:00.000Z')).toBe('A');
  });
});

describe('members who left (FR-006)', () => {
  it('a member who is no longer active leaves a gap in their shifts', () => {
    const s = schedule('UTC', [layer({ id: 'L1', shift: { kind: 'daily' }, memberUserIds: ['A', 'B'] })]);
    const isActive = (u: string) => u !== 'B';
    expect(whoIsOnCall(s, '2026-03-02T10:00:00.000Z', { isActive }).userId).toBe('A');
    expect(whoIsOnCall(s, '2026-03-03T10:00:00.000Z', { isActive })).toMatchObject({ userId: null, source: 'gap' });
  });
});

describe('merged and unmerged listings', () => {
  const one = schedule('UTC', [layer({ id: 'L1', memberUserIds: ['A'] })]);

  it('unmerged splits a one-person rotation at every handoff (port parity)', () => {
    const segs = shiftsUnmerged(one, '2026-03-02T09:00:00.000Z', '2026-03-23T09:00:00.000Z');
    expect(segs).toHaveLength(3);
    expect(segs.every((x) => x.userId === 'A')).toBe(true);
    expect(portCurrentNext(one, '2026-03-04T00:00:00.000Z')).toEqual({
      current: { userId: 'A', startsAt: '2026-03-02T09:00:00.000Z', endsAt: '2026-03-09T09:00:00.000Z' },
      next: { userId: 'A', startsAt: '2026-03-09T09:00:00.000Z', endsAt: '2026-03-16T09:00:00.000Z' },
    });
  });

  it('merged is one row for the same person', () => {
    expect(shiftsMerged(one, '2026-03-02T09:00:00.000Z', '2026-03-23T09:00:00.000Z')).toEqual([
      { start: '2026-03-02T09:00:00.000Z', end: '2026-03-23T09:00:00.000Z', userId: 'A', source: 'layer', layerId: 'L1' },
    ]);
  });

  it('in a gap the port reports no current and the first covered shift as next', () => {
    const later = schedule('UTC', [layer({ id: 'L1', startsAtLocal: '2026-03-10T09:00', memberUserIds: ['A'] })]);
    expect(portCurrentNext(later, '2026-03-08T00:00:00.000Z')).toEqual({
      current: null,
      next: { userId: 'A', startsAt: '2026-03-10T09:00:00.000Z', endsAt: '2026-03-17T09:00:00.000Z' },
    });
  });

  it('a gap right after the current shift gives next = null', () => {
    const ending = schedule('UTC', [layer({ id: 'L1', endsAtLocal: '2026-03-09T09:00', memberUserIds: ['A', 'B'] })]);
    expect(portCurrentNext(ending, '2026-03-04T00:00:00.000Z').next).toBeNull();
  });
});

describe('bounds and validation', () => {
  const s = schedule('UTC', [layer({ id: 'L1', shift: { kind: 'hours', hours: 1 }, handoffTime: '00:00', startsAtLocal: '2026-01-01T00:00', memberUserIds: ['A', 'B'] })]);

  it('refuses a window longer than 90 days', () => {
    expect(() => shiftsMerged(s, '2026-01-01T00:00:00.000Z', '2026-04-02T00:00:00.000Z')).toThrow(/90 days/);
  });

  it(`stops at ${MAX_SEGMENTS} segments`, () => {
    const segs = shiftsUnmerged(s, '2026-01-01T00:00:00.000Z', '2026-03-31T00:00:00.000Z');
    expect(segs).toHaveLength(MAX_SEGMENTS);
  });

  it('refuses an invalid zone', () => {
    expect(isValidTimeZone('Europe/London')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(() => whoIsOnCall(schedule('Mars/Olympus', []), '2026-01-01T00:00:00.000Z')).toThrow(/time zone/);
  });

  it('a 90-day merged list of a weekly four-person rotation is fast', () => {
    const big = schedule('Europe/London', [
      layer({ id: 'L1', memberUserIds: ['A', 'B', 'C', 'D'], restrictions: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '09:00', to: '17:00' }], precedence: 3 }),
      layer({ id: 'L2', memberUserIds: ['E', 'F'], shift: { kind: 'daily' }, precedence: 2 }),
      layer({ id: 'L3', memberUserIds: ['G'], precedence: 1 }),
    ]);
    const t0 = Date.now();
    shiftsMerged(big, '2026-03-01T00:00:00.000Z', '2026-05-30T00:00:00.000Z');
    expect(Date.now() - t0).toBeLessThan(500);
  });
});
