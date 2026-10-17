import {
  FALLBACK_ZONES,
  formatInZone,
  isValidZone,
  supportedZones,
  utcIsoToZonedLocal,
  zonedLocalToUtcIso,
} from './zones';

describe('zonedLocalToUtcIso', () => {
  it('converts summer time in London (UTC+1)', () => {
    expect(zonedLocalToUtcIso('2026-10-20T09:00', 'Europe/London')).toBe('2026-10-20T08:00:00.000Z');
  });
  it('converts winter time in New York (UTC-5)', () => {
    expect(zonedLocalToUtcIso('2026-01-15T09:00', 'America/New_York')).toBe('2026-01-15T14:00:00.000Z');
  });
  it('converts a zone ahead of UTC across midnight', () => {
    expect(zonedLocalToUtcIso('2026-06-01T01:00', 'Asia/Tokyo')).toBe('2026-05-31T16:00:00.000Z');
  });
  it('moves a time that does not exist (spring forward) to the next valid local time', () => {
    // London clocks go from 01:00 to 02:00 on 2026-03-29, so 01:30 does not exist.
    expect(zonedLocalToUtcIso('2026-03-29T01:30', 'Europe/London')).toBe('2026-03-29T01:30:00.000Z');
  });
  it('takes the first occurrence of an ambiguous time (fall back)', () => {
    // 01:30 happens twice in London on 2026-10-25: 00:30Z (summer) then 01:30Z (winter).
    expect(zonedLocalToUtcIso('2026-10-25T01:30', 'Europe/London')).toBe('2026-10-25T00:30:00.000Z');
  });
  it('refuses what is not a date or a zone', () => {
    expect(zonedLocalToUtcIso('2026-02-31T09:00', 'UTC')).toBeNull();
    expect(zonedLocalToUtcIso('tomorrow', 'UTC')).toBeNull();
    expect(zonedLocalToUtcIso('2026-02-10T09:00', 'Not/AZone')).toBeNull();
  });
});

describe('utcIsoToZonedLocal', () => {
  it('reads an instant on the zone wall clock', () => {
    expect(utcIsoToZonedLocal('2026-10-20T08:00:00.000Z', 'Europe/London')).toBe('2026-10-20T09:00');
    expect(utcIsoToZonedLocal('2026-05-31T16:00:00.000Z', 'Asia/Tokyo')).toBe('2026-06-01T01:00');
  });
  it('round-trips with zonedLocalToUtcIso', () => {
    const iso = zonedLocalToUtcIso('2026-12-24T18:45', 'Australia/Sydney') as string;
    expect(utcIsoToZonedLocal(iso, 'Australia/Sydney')).toBe('2026-12-24T18:45');
  });
  it('returns null for rubbish', () => {
    expect(utcIsoToZonedLocal('nope', 'UTC')).toBeNull();
  });
});

describe('formatInZone and zone lists', () => {
  it('formats on the zone wall clock', () => {
    expect(formatInZone('2026-10-20T08:00:00.000Z', 'Europe/London')).toContain('09:00');
    expect(formatInZone('2026-10-20T08:00:00.000Z', 'Asia/Tokyo')).toContain('17:00');
  });
  it('lists zones, always including UTC', () => {
    const zones = supportedZones();
    expect(zones).toContain('UTC');
    expect(zones).toContain('Europe/London');
    expect(FALLBACK_ZONES.every((z) => isValidZone(z))).toBe(true);
  });
});
