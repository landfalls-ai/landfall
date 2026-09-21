import { BRUSH_MIN_MS, BRUSH_MIN_PX, clampRange, keyboardStep, meetsBrushRule, orderRange, overrideKeyFor, rangeChipLabel } from './brush';

const axis = { x0Ms: 1_000_000, x1Ms: 2_000_000 };

describe('brush helpers (widget brush zoom, R1/R14)', () => {
  it('orderRange puts the endpoints in order either way', () => {
    expect(orderRange(5, 9)).toEqual({ fromMs: 5, toMs: 9 });
    expect(orderRange(9, 5)).toEqual({ fromMs: 5, toMs: 9 });
    expect(orderRange(7, 7)).toEqual({ fromMs: 7, toMs: 7 });
  });

  it('clampRange bounds from to the axis start and to to the axis end', () => {
    expect(clampRange({ fromMs: 500_000, toMs: 2_500_000 }, axis, 9_000_000)).toEqual({ fromMs: 1_000_000, toMs: 2_000_000 });
  });
  it('clampRange never lets to pass now', () => {
    expect(clampRange({ fromMs: 1_200_000, toMs: 1_900_000 }, axis, 1_500_000)).toEqual({ fromMs: 1_200_000, toMs: 1_500_000 });
  });
  it('clampRange never inverts: a range starting after now collapses onto now (PR #2263 review)', () => {
    // axis end ahead of the browser clock + a drag at the live edge
    expect(clampRange({ fromMs: 1_600_000, toMs: 1_900_000 }, axis, 1_500_000)).toEqual({ fromMs: 1_500_000, toMs: 1_500_000 });
    // and the collapsed span fails the brush rule rather than reaching the server
    expect(meetsBrushRule(50, 0)).toBe(false);
  });
  it('clampRange leaves an in-bounds range alone', () => {
    expect(clampRange({ fromMs: 1_200_000, toMs: 1_800_000 }, axis, 9_000_000)).toEqual({ fromMs: 1_200_000, toMs: 1_800_000 });
  });

  it('meetsBrushRule: at least 6px and at least 30s, sign ignored', () => {
    expect(BRUSH_MIN_PX).toBe(6);
    expect(BRUSH_MIN_MS).toBe(30_000);
    expect(meetsBrushRule(6, 30_000)).toBe(true);
    expect(meetsBrushRule(-6, -30_000)).toBe(true);
    expect(meetsBrushRule(5.9, 30_000)).toBe(false);
    expect(meetsBrushRule(6, 29_999)).toBe(false);
    expect(meetsBrushRule(100, 1000)).toBe(false);
    expect(meetsBrushRule(2, 3_600_000)).toBe(false);
  });

  describe('keyboardStep', () => {
    const ticks = [1_100_000, 1_400_000, 1_700_000];
    it('from null: first tick forward, last tick backward', () => {
      expect(keyboardStep(ticks, null, 1, axis)).toBe(1_100_000);
      expect(keyboardStep(ticks, null, -1, axis)).toBe(1_700_000);
    });
    it('moves to the next / previous tick', () => {
      expect(keyboardStep(ticks, 1_100_000, 1, axis)).toBe(1_400_000);
      expect(keyboardStep(ticks, 1_500_000, 1, axis)).toBe(1_700_000);
      expect(keyboardStep(ticks, 1_400_000, -1, axis)).toBe(1_100_000);
      expect(keyboardStep(ticks, 1_500_000, -1, axis)).toBe(1_400_000);
    });
    it('stays put at the ends', () => {
      expect(keyboardStep(ticks, 1_700_000, 1, axis)).toBe(1_700_000);
      expect(keyboardStep(ticks, 1_100_000, -1, axis)).toBe(1_100_000);
    });
    it('clamps ticks outside the axis', () => {
      expect(keyboardStep([500_000, 2_500_000], null, 1, axis)).toBe(1_000_000);
      expect(keyboardStep([500_000, 2_500_000], 1_500_000, 1, axis)).toBe(2_000_000);
    });
    it('without ticks steps to the axis edge', () => {
      expect(keyboardStep([], 1_500_000, 1, axis)).toBe(2_000_000);
      expect(keyboardStep([], null, -1, axis)).toBe(1_000_000);
    });
  });

  describe('rangeChipLabel (local time)', () => {
    const pad = (n: number): string => String(n).padStart(2, '0');
    const clock = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const dated = (d: Date): string => `${MONTHS[d.getMonth()]} ${d.getDate()} ${clock(d)}`;

    it('same day as now: HH:MM → HH:MM without a date', () => {
      // Local midday keeps both ends on today's local date in any timezone.
      const now = new Date(2026, 8, 21, 12, 0, 0);
      const from = new Date(2026, 8, 21, 11, 2, 0);
      const to = new Date(2026, 8, 21, 11, 19, 0);
      expect(rangeChipLabel(from.toISOString(), to.toISOString(), now.getTime())).toBe(`${clock(from)} → ${clock(to)}`);
      expect(rangeChipLabel(from.toISOString(), to.toISOString(), now.getTime())).toMatch(/^\d\d:\d\d → \d\d:\d\d$/);
    });
    it('crossing a day: both sides carry the local date', () => {
      const now = new Date(2026, 8, 21, 12, 0, 0);
      const from = new Date(2026, 8, 20, 14, 2, 0);
      const to = new Date(2026, 8, 21, 9, 10, 0);
      expect(rangeChipLabel(from.toISOString(), to.toISOString(), now.getTime())).toBe(`${dated(from)} → ${dated(to)}`);
      expect(rangeChipLabel(from.toISOString(), to.toISOString(), now.getTime())).toBe(`Sep 20 ${clock(from)} → Sep 21 ${clock(to)}`);
    });
    it('a range entirely on another day is dated too', () => {
      const now = new Date(2026, 8, 21, 12, 0, 0);
      const from = new Date(2026, 8, 19, 1, 0, 0);
      const to = new Date(2026, 8, 19, 2, 0, 0);
      expect(rangeChipLabel(from.toISOString(), to.toISOString(), now.getTime())).toBe(`${dated(from)} → ${dated(to)}`);
    });
  });

  it('overrideKeyFor is from..to, the custom-window key shape', () => {
    expect(overrideKeyFor({ from: '2026-09-21T10:00:00.000Z', to: '2026-09-21T10:15:00.000Z' })).toBe('2026-09-21T10:00:00.000Z..2026-09-21T10:15:00.000Z');
  });
});
