// windows.ts — computeWindows(now) → W1 / W2 / BASELINE (data-model.md §7,
// research.md Decision 3). UTC, COMPLETE days only: the current partial day is
// never included, so re-running on the same UTC day yields byte-identical
// windows (SC-007, determinism) regardless of what time of day the job runs.
import type { Thresholds } from './thresholds';

export interface MeasurementWindow {
  label: 'W1' | 'W2' | 'BASELINE';
  /** Inclusive start-of-day, UTC, ISO-8601. */
  startUtc: string;
  /** Inclusive end-of-day (23:59:59.999), UTC, ISO-8601. */
  endUtc: string;
}

/** Midnight UTC of the given date, `daysAgo` days before it. */
function utcMidnight(now: Date, daysAgo: number): Date {
  const d = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d;
}

function endOfDay(dayStart: Date): Date {
  return new Date(dayStart.getTime() + 24 * 60 * 60 * 1000 - 1);
}

/**
 * `T` = today 00:00 UTC (derived from `now`, whatever time of day `now` is).
 *
 * | Window     | Range        |
 * |------------|--------------|
 * | `W1`       | `[T-7, T-1]` |
 * | `W2`       | `[T-14, T-8]`|
 * | `BASELINE` | `[T-42, T-15]`|
 *
 * `BASELINE` never overlaps either window (research.md Decision 3) — a
 * sustained regression cannot contaminate the baseline it's measured against.
 */
export function computeWindows(
  now: Date,
  thresholds: Pick<Thresholds, 'windowDays' | 'baselineDays'> = {
    windowDays: 7,
    baselineDays: 28,
  },
): { W1: MeasurementWindow; W2: MeasurementWindow; BASELINE: MeasurementWindow } {
  const { windowDays, baselineDays } = thresholds;

  const w1Start = utcMidnight(now, windowDays);
  const w1End = endOfDay(utcMidnight(now, 1));

  const w2Start = utcMidnight(now, windowDays * 2);
  const w2End = endOfDay(utcMidnight(now, windowDays + 1));

  const baselineStart = utcMidnight(now, windowDays * 2 + baselineDays);
  const baselineEnd = endOfDay(utcMidnight(now, windowDays * 2 + 1));

  return {
    W1: { label: 'W1', startUtc: w1Start.toISOString(), endUtc: w1End.toISOString() },
    W2: { label: 'W2', startUtc: w2Start.toISOString(), endUtc: w2End.toISOString() },
    BASELINE: {
      label: 'BASELINE',
      startUtc: baselineStart.toISOString(),
      endUtc: baselineEnd.toISOString(),
    },
  };
}
