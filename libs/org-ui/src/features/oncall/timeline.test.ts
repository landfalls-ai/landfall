// timeline.test.ts — the pure geometry behind the schedule timeline.
import {
  NAME_FITS_PCT,
  PERSON_COLORS,
  addDays,
  assignPersonColors,
  barGeometry,
  barLabel,
  barState,
  buildWindow,
  formatPopoverTime,
  initials,
  monthSpans,
  nowPct,
  overridePrefill,
  personColor,
  popoverInfo,
  weekStartKey,
} from './timeline';

const seg = (start: string, end: string, extra: Record<string, unknown> = {}) => ({
  start,
  end,
  userId: 'u1',
  displayName: 'Ann Lee',
  source: 'layer' as const,
  ...extra,
});

describe('day columns', () => {
  it('finds the Monday week start by the local date in the zone', () => {
    // Sunday 2026-10-18 23:30 UTC is already Monday 19th in Tokyo, still Sunday in London
    const ms = Date.parse('2026-10-18T23:30:00Z');
    expect(weekStartKey(ms, 'UTC')).toBe('2026-10-12');
    expect(weekStartKey(ms, 'Asia/Tokyo')).toBe('2026-10-19');
    expect(addDays('2026-10-30', 3)).toBe('2026-11-02');
  });

  it('labels days and months by local date and spans the months', () => {
    const win = buildWindow('2026-10-28', 7, 'UTC');
    expect(win.days.map((d) => d.label)).toEqual(['Wednesday 28', 'Thursday 29', 'Friday 30', 'Saturday 31', 'Sunday 1', 'Monday 2', 'Tuesday 3']);
    const months = monthSpans(win);
    expect(months.map((m) => m.label)).toEqual(['October', 'November']);
    expect(months[0].widthPct).toBeCloseTo((4 / 7) * 100);
    expect(months[0].widthPct + months[1].widthPct).toBeCloseTo(100);
    expect(buildWindow('2026-10-12', 14, 'UTC').days[0].label).toBe('Mon 12');
  });

  it('a daylight-saving day is 23 or 25 real hours, and columns are sized by it', () => {
    // Europe/London springs forward on 2026-03-29 and falls back on 2026-10-25
    const spring = buildWindow('2026-03-23', 7, 'Europe/London');
    const day = spring.days.find((d) => d.key === '2026-03-29')!;
    expect((day.endMs - day.startMs) / 3600000).toBe(23);
    const fall = buildWindow('2026-10-19', 7, 'Europe/London');
    const long = fall.days.find((d) => d.key === '2026-10-25')!;
    expect((long.endMs - long.startMs) / 3600000).toBe(25);
    // days are contiguous and still labelled by local date
    expect(fall.days.map((d) => d.label.split(' ')[1])).toEqual(['19', '20', '21', '22', '23', '24', '25']);
    for (let i = 1; i < fall.days.length; i += 1) expect(fall.days[i].startMs).toBe(fall.days[i - 1].endMs);
    expect(fall.endMs - fall.startMs).toBe(7 * 24 * 3600000 + 3600000);
  });
});

describe('bar geometry', () => {
  const win = buildWindow('2026-10-12', 7, 'UTC');
  it('a 09:00 to 17:00 shift is a third of one day column', () => {
    const g = barGeometry(seg('2026-10-13T09:00:00Z', '2026-10-13T17:00:00Z'), win.startMs, win.endMs)!;
    expect(g.widthPct).toBeCloseTo(100 / 7 / 3);
    expect(g.leftPct).toBeCloseTo(((24 + 9) / (7 * 24)) * 100);
  });

  it('a week-long shift spans the whole window', () => {
    const g = barGeometry(seg('2026-10-12T00:00:00Z', '2026-10-19T00:00:00Z'), win.startMs, win.endMs)!;
    expect(g).toMatchObject({ leftPct: 0, widthPct: 100, clippedStart: false, clippedEnd: false });
  });

  it('clamps to the window and reports the clipping; outside is null', () => {
    const g = barGeometry(seg('2026-10-10T00:00:00Z', '2026-10-14T00:00:00Z'), win.startMs, win.endMs)!;
    expect(g.leftPct).toBe(0);
    expect(g.widthPct).toBeCloseTo((2 / 7) * 100);
    expect(g.clippedStart).toBe(true);
    const h = barGeometry(seg('2026-10-18T00:00:00Z', '2026-10-25T00:00:00Z'), win.startMs, win.endMs)!;
    expect(h.clippedEnd).toBe(true);
    expect(barGeometry(seg('2026-10-01T00:00:00Z', '2026-10-12T00:00:00Z'), win.startMs, win.endMs)).toBeNull();
    expect(barGeometry(seg('2026-10-19T00:00:00Z', '2026-10-20T00:00:00Z'), win.startMs, win.endMs)).toBeNull();
  });

  it('the now line sits by real time, and is absent outside the window', () => {
    expect(nowPct(Date.parse('2026-10-15T12:00:00Z'), win.startMs, win.endMs)).toBeCloseTo(((3.5 * 24) / (7 * 24)) * 100);
    expect(nowPct(Date.parse('2026-10-20T12:00:00Z'), win.startMs, win.endMs)).toBeNull();
  });

  it('past, current and future', () => {
    const now = Date.parse('2026-10-15T12:00:00Z');
    expect(barState(seg('2026-10-14T00:00:00Z', '2026-10-15T00:00:00Z'), now)).toBe('past');
    expect(barState(seg('2026-10-15T00:00:00Z', '2026-10-16T00:00:00Z'), now)).toBe('current');
    expect(barState(seg('2026-10-16T00:00:00Z', '2026-10-17T00:00:00Z'), now)).toBe('future');
  });
});

describe('labels and colours', () => {
  it('initials', () => {
    expect(initials('Ann Lee')).toBe('AL');
    expect(initials('  ann  ')).toBe('AN');
    expect(initials('jhonny+daniel-test2')).toBe('JT');
    expect(initials('jhonny')).toBe('JH');
    expect(initials('Mary Jane Watson')).toBe('MW');
    expect(initials(null)).toBe('');
    expect(barLabel('Nobody', 5, true)).toBe('');
    expect(barLabel('Nobody', 20, true)).toBe('Nobody');
  });

  it('shows the name when wide, initials when narrow, nothing when tiny', () => {
    expect(barLabel('Ann Lee', NAME_FITS_PCT)).toBe('Ann Lee');
    expect(barLabel('Ann Lee', 5)).toBe('AL');
    expect(barLabel('Ann Lee', 1)).toBe('');
    expect(barLabel(null, 50)).toBe('');
  });

  it('one stable colour per person, from the fixed palette', () => {
    expect(personColor('u-ann')).toBe(personColor('u-ann'));
    expect(PERSON_COLORS).toContain(personColor('u-bo'));
    const colours = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(personColor));
    expect(colours.size).toBeGreaterThan(2);
  });
});

describe('colour assignment per view', () => {
  it('gives distinct palette slots in order of first appearance, then falls back to the hash', () => {
    const keys = Array.from({ length: 10 }, (_, i) => `u${i}`);
    const m = assignPersonColors(['u0', 'u1', 'u0', ...keys.slice(2)]);
    expect([...m.values()].slice(0, 8)).toEqual([...PERSON_COLORS]);
    expect(new Set([...m.values()].slice(0, 8)).size).toBe(8);
    expect(m.get('u8')).toBe(personColor('u8'));
    expect(assignPersonColors(['b', 'a']).get('b')).toBe(PERSON_COLORS[0]);
  });
  it('carries a short day label with the month', () => {
    expect(buildWindow('2026-10-12', 7, 'UTC').days[0].shortLabel).toBe('Mon 12 Oct');
  });
});

describe('popover text', () => {
  const now = Date.parse('2026-10-15T08:00:00Z');
  it('formats on the schedule wall clock, with Today for today', () => {
    expect(formatPopoverTime('2026-10-15T10:00:00Z', 'UTC', now)).toBe('Today, 15 October, 10:00');
    expect(formatPopoverTime('2026-10-17T10:00:00Z', 'UTC', now)).toBe('Saturday, 17 October, 10:00');
    expect(formatPopoverTime('2026-10-17T10:00:00Z', 'Asia/Tokyo', now)).toBe('Saturday, 17 October, 19:00');
  });

  it('adds your time only when the zones differ', () => {
    const s = seg('2026-10-17T10:00:00Z', '2026-10-17T18:00:00Z');
    expect(popoverInfo(s, 'UTC', 'UTC', now).yourFrom).toBeUndefined();
    expect(popoverInfo(s, 'UTC', 'Asia/Tokyo', now)).toMatchObject({ who: 'Ann Lee', from: 'Saturday, 17 October, 10:00', yourFrom: 'Saturday, 17 October, 19:00' });
    expect(popoverInfo(seg(s.start, s.end, { source: 'gap', userId: null, displayName: null }), 'UTC', 'UTC', now).who).toBe('Nobody on call');
  });
});

describe('override prefill', () => {
  const now = Date.parse('2026-10-15T08:00:00Z');
  it('prefills the window in the schedule zone', () => {
    expect(overridePrefill(seg('2026-10-16T09:00:00Z', '2026-10-16T17:00:00Z'), 'Asia/Tokyo', now)).toEqual({ start: '2026-10-16T18:00', end: '2026-10-17T02:00' });
  });
  it('starts a running shift at now and offers nothing for the past', () => {
    expect(overridePrefill(seg('2026-10-15T00:00:00Z', '2026-10-15T17:00:00Z'), 'UTC', now)).toEqual({ start: '2026-10-15T08:00', end: '2026-10-15T17:00' });
    expect(overridePrefill(seg('2026-10-14T00:00:00Z', '2026-10-15T00:00:00Z'), 'UTC', now)).toBeNull();
  });
  it('cuts a window to the 31 day limit', () => {
    const p = overridePrefill(seg('2026-10-16T00:00:00Z', '2026-12-16T00:00:00Z'), 'UTC', now)!;
    expect(p).toEqual({ start: '2026-10-16T00:00', end: '2026-11-16T00:00' });
  });
});
