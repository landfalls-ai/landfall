// relativeTime: specs/20261018-ui-overhaul (T075/T076).
import { exactTime, relativeTime } from './relativeTime';

const now = new Date('2026-10-18T12:00:00.000Z');
const ago = (ms: number): string => new Date(now.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('relativeTime', () => {
  it('says "just now" under a minute and for a time slightly in the future', () => {
    expect(relativeTime(ago(20_000), now)).toBe('just now');
    expect(relativeTime(ago(-5_000), now)).toBe('just now');
  });

  it('counts minutes, hours and days with the right plural', () => {
    expect(relativeTime(ago(MIN), now)).toBe('1 minute ago');
    expect(relativeTime(ago(42 * MIN), now)).toBe('42 minutes ago');
    expect(relativeTime(ago(HOUR), now)).toBe('1 hour ago');
    expect(relativeTime(ago(5 * HOUR), now)).toBe('5 hours ago');
    expect(relativeTime(ago(DAY + HOUR), now)).toBe('yesterday');
    expect(relativeTime(ago(4 * DAY), now)).toBe('4 days ago');
  });

  it('moves to weeks, months and years', () => {
    expect(relativeTime(ago(14 * DAY), now)).toBe('2 weeks ago');
    expect(relativeTime(ago(45 * DAY), now)).toBe('6 weeks ago');
    expect(relativeTime(ago(60 * DAY), now)).toBe('2 months ago');
    expect(relativeTime(ago(400 * DAY), now)).toBe('13 months ago');
    expect(relativeTime(ago(800 * DAY), now)).toBe('2 years ago');
  });

  it('is empty for a missing or unparseable value', () => {
    expect(relativeTime(null, now)).toBe('');
    expect(relativeTime(undefined, now)).toBe('');
    expect(relativeTime('not a date', now)).toBe('');
    expect(exactTime('not a date')).toBe('');
    expect(exactTime(null)).toBe('');
    expect(exactTime('2026-10-18T12:00:00.000Z')).not.toBe('');
  });
});
