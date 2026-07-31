// thresholds.spec.ts — defaults match data-model.md §6 exactly; env overrides
// parse; out-of-range/garbage values are rejected loudly, never coerced.
import { DEFAULT_THRESHOLDS, loadThresholds } from '../src/thresholds';

describe('DEFAULT_THRESHOLDS', () => {
  it('matches data-model.md §6 exactly', () => {
    expect(DEFAULT_THRESHOLDS).toEqual({
      windowDays: 7,
      sustainedWindows: 2,
      baselineDays: 28,
      minWindowEntries: 200,
      minBaselineEntries: 800,
      minBaselineConversions: 20,
      volumeAnomalyFloor: 0.5,
      relativeDropMax: 0.7,
      absoluteDropMin: 0.05,
      minZ: 2.33,
      conversionWindowHours: 72,
      reFileCooldownDays: 14,
    });
  });
});

describe('loadThresholds — env overrides', () => {
  it('returns the defaults when no env vars are set', () => {
    expect(loadThresholds({})).toEqual(DEFAULT_THRESHOLDS);
  });

  it('parses a valid override', () => {
    const t = loadThresholds({ LF_ANALYTICS_MIN_WINDOW_ENTRIES: '50' });
    expect(t.minWindowEntries).toBe(50);
    // Everything else is untouched.
    expect(t.minBaselineEntries).toBe(DEFAULT_THRESHOLDS.minBaselineEntries);
  });

  it('parses every documented override key', () => {
    const t = loadThresholds({
      LF_ANALYTICS_WINDOW_DAYS: '5',
      LF_ANALYTICS_SUSTAINED_WINDOWS: '3',
      LF_ANALYTICS_BASELINE_DAYS: '30',
      LF_ANALYTICS_MIN_WINDOW_ENTRIES: '100',
      LF_ANALYTICS_MIN_BASELINE_ENTRIES: '400',
      LF_ANALYTICS_MIN_BASELINE_CONVERSIONS: '10',
      LF_ANALYTICS_VOLUME_FLOOR: '0.4',
      LF_ANALYTICS_RELATIVE_DROP: '0.6',
      LF_ANALYTICS_ABSOLUTE_DROP: '0.03',
      LF_ANALYTICS_MIN_Z: '1.96',
      LF_ANALYTICS_CONVERSION_HOURS: '48',
      LF_ANALYTICS_COOLDOWN_DAYS: '7',
    });
    expect(t).toEqual({
      windowDays: 5,
      sustainedWindows: 3,
      baselineDays: 30,
      minWindowEntries: 100,
      minBaselineEntries: 400,
      minBaselineConversions: 10,
      volumeAnomalyFloor: 0.4,
      relativeDropMax: 0.6,
      absoluteDropMin: 0.03,
      minZ: 1.96,
      conversionWindowHours: 48,
      reFileCooldownDays: 7,
    });
  });

  it('ignores an empty-string override (falls back to default)', () => {
    expect(loadThresholds({ LF_ANALYTICS_MIN_WINDOW_ENTRIES: '' })).toEqual(DEFAULT_THRESHOLDS);
  });

  it('throws loudly on a non-numeric override', () => {
    expect(() => loadThresholds({ LF_ANALYTICS_MIN_Z: 'not-a-number' })).toThrow(/finite number/);
  });

  it('throws loudly on an out-of-range override rather than silently coercing it', () => {
    // e.g. "70" typed instead of "0.70" for a fraction-valued threshold.
    expect(() => loadThresholds({ LF_ANALYTICS_RELATIVE_DROP: '70' })).toThrow(/out of range/);
  });
});
