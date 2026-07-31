// windows.spec.ts — W1/W2/BASELINE match data-model.md §7 exactly; BASELINE
// overlaps neither window; windows are stable within the same UTC day
// (SC-007 determinism).
import { computeWindows } from '../src/windows';
import { DEFAULT_THRESHOLDS } from '../src/thresholds';

describe('computeWindows', () => {
  const now = new Date('2026-07-31T14:22:03.123Z'); // mid-day, on purpose

  it('matches the data-model.md §7 example ranges', () => {
    const { W1, W2, BASELINE } = computeWindows(now, DEFAULT_THRESHOLDS);
    expect(W1.startUtc.slice(0, 10)).toBe('2026-07-24');
    expect(W1.endUtc.slice(0, 10)).toBe('2026-07-30');
    expect(W2.startUtc.slice(0, 10)).toBe('2026-07-17');
    expect(W2.endUtc.slice(0, 10)).toBe('2026-07-23');
    expect(BASELINE.startUtc.slice(0, 10)).toBe('2026-06-19');
    expect(BASELINE.endUtc.slice(0, 10)).toBe('2026-07-16');
  });

  it('never includes the current (partial) UTC day', () => {
    const { W1 } = computeWindows(now, DEFAULT_THRESHOLDS);
    expect(new Date(W1.endUtc).getTime()).toBeLessThan(
      Date.UTC(2026, 6, 31, 0, 0, 0, 0),
    );
  });

  it('BASELINE overlaps neither W1 nor W2', () => {
    const { W1, W2, BASELINE } = computeWindows(now, DEFAULT_THRESHOLDS);
    const baselineEnd = new Date(BASELINE.endUtc).getTime();
    const w2Start = new Date(W2.startUtc).getTime();
    const w1Start = new Date(W1.startUtc).getTime();
    expect(baselineEnd).toBeLessThan(w2Start);
    expect(new Date(W2.endUtc).getTime()).toBeLessThan(w1Start);
  });

  it('is stable when `now` moves within the same UTC day (SC-007)', () => {
    const morning = computeWindows(new Date('2026-07-31T00:00:01.000Z'), DEFAULT_THRESHOLDS);
    const night = computeWindows(new Date('2026-07-31T23:59:59.000Z'), DEFAULT_THRESHOLDS);
    expect(morning).toEqual(night);
  });

  it('shifts by exactly one day when `now` crosses a UTC day boundary', () => {
    const day1 = computeWindows(new Date('2026-07-31T12:00:00.000Z'), DEFAULT_THRESHOLDS);
    const day2 = computeWindows(new Date('2026-08-01T12:00:00.000Z'), DEFAULT_THRESHOLDS);
    expect(day2.W1.startUtc.slice(0, 10)).toBe('2026-07-25');
    expect(day1.W1.startUtc.slice(0, 10)).toBe('2026-07-24');
  });

  it('respects custom windowDays/baselineDays', () => {
    const { W1, W2, BASELINE } = computeWindows(now, { windowDays: 5, baselineDays: 20 });
    expect(W1.startUtc.slice(0, 10)).toBe('2026-07-26');
    expect(W1.endUtc.slice(0, 10)).toBe('2026-07-30');
    expect(W2.startUtc.slice(0, 10)).toBe('2026-07-21');
    expect(W2.endUtc.slice(0, 10)).toBe('2026-07-25');
    expect(BASELINE.startUtc.slice(0, 10)).toBe('2026-07-01');
    expect(BASELINE.endUtc.slice(0, 10)).toBe('2026-07-20');
  });
});
