// windows.ts — the default multi-window burn-rate pairing (feature 032 research.md:
// the standard Google SRE workbook fast/slow pairing, named explicitly in issue #107).
import type { BurnWindow } from './types';

const HOUR_MS = 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

/** One day in ms — used to derive the full rolling-`windowDays` lookback. */
export const DAY_MS = 24 * HOUR_MS;

/** Fast window: catches a sharp spike quickly (1h long-window / 5m short-window). */
export const FAST_WINDOW: BurnWindow = {
  label: 'fast',
  longMs: 1 * HOUR_MS,
  shortMs: 5 * MIN_MS,
};

/** Slow window: catches a sustained mild elevation (6h long-window / 30m short-window). */
export const SLOW_WINDOW: BurnWindow = {
  label: 'slow',
  longMs: 6 * HOUR_MS,
  shortMs: 30 * MIN_MS,
};

/** The default window pairing every SLO is evaluated against. */
export const DEFAULT_WINDOWS: BurnWindow[] = [FAST_WINDOW, SLOW_WINDOW];
