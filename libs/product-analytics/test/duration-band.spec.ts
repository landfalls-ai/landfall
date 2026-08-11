// duration-band.spec.ts — feature 102, research R8.
import { durationBand, isEndedStatus } from '../src/duration-band';

const OPEN = '2026-08-11T10:00:00.000Z';
const after = (ms: number) => new Date(Date.parse(OPEN) + ms).toISOString();

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('durationBand', () => {
  it.each([
    [0, 'under_15m'],
    [14 * MINUTE, 'under_15m'],
    [15 * MINUTE, 'under_1h'], // boundary is inclusive of the NEXT band
    [59 * MINUTE, 'under_1h'],
    [HOUR, 'under_4h'],
    [3 * HOUR, 'under_4h'],
    [4 * HOUR, 'under_1d'],
    [23 * HOUR, 'under_1d'],
    [24 * HOUR, 'over_1d'],
    [30 * 24 * HOUR, 'over_1d'],
  ])('%i ms after opening is %s', (ms, expected) => {
    expect(durationBand(OPEN, after(ms as number))).toBe(expected);
  });

  it('accepts Date objects as well as strings', () => {
    expect(durationBand(new Date(OPEN), new Date(Date.parse(OPEN) + 2 * HOUR))).toBe('under_4h');
  });

  // This runs on an analytics path that must never break a request (FR-006), so
  // nonsense input has to produce a value rather than an exception.
  it('does not throw on a close time before the open time', () => {
    expect(durationBand(OPEN, after(-HOUR))).toBe('under_15m');
  });

  it('does not throw on an unparseable timestamp', () => {
    expect(durationBand('not-a-date', OPEN)).toBe('under_15m');
  });
});

describe('isEndedStatus', () => {
  it.each(['resolved', 'closed', 'mitigated', 'recovered', 'done', 'archived'])(
    '%s means the incident is over',
    (s) => {
      expect(isEndedStatus(s)).toBe(true);
    },
  );

  it('is case-insensitive', () => {
    expect(isEndedStatus('Resolved')).toBe(true);
    expect(isEndedStatus('CLOSED')).toBe(true);
  });

  it.each(['open', 'investigating', 'monitoring', 'acknowledged', ''])(
    '%s does not mean the incident is over',
    (s) => {
      expect(isEndedStatus(s)).toBe(false);
    },
  );

  it('handles a non-string payload value without throwing', () => {
    expect(isEndedStatus(undefined)).toBe(false);
    expect(isEndedStatus(null)).toBe(false);
    expect(isEndedStatus(42)).toBe(false);
    expect(isEndedStatus({ status: 'resolved' })).toBe(false);
  });
});
