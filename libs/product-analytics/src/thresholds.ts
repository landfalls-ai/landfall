// thresholds.ts — DEFAULT_THRESHOLDS + environment-variable overrides
// (data-model.md §6, research.md Decision 3). Every number here is a
// deliberate, documented default; env overrides are validated and OUT-OF-RANGE
// values are rejected loudly (thrown), never silently coerced into range —
// a mistyped threshold should fail the run, not quietly change what "sustained
// regression" means.

export interface Thresholds {
  windowDays: number;
  sustainedWindows: number;
  baselineDays: number;
  minWindowEntries: number;
  minBaselineEntries: number;
  minBaselineConversions: number;
  volumeAnomalyFloor: number;
  relativeDropMax: number;
  absoluteDropMin: number;
  minZ: number;
  conversionWindowHours: number;
  reFileCooldownDays: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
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
};

/** Env var name -> Thresholds key + valid range. Range bounds are deliberately
 * generous (they exist to catch typos/unit mistakes, e.g. "70" instead of
 * "0.70", not to second-guess a deliberate operator choice). */
interface EnvSpec {
  key: keyof Thresholds;
  env: string;
  min: number;
  max: number;
}

const ENV_SPECS: readonly EnvSpec[] = [
  { key: 'windowDays', env: 'LF_ANALYTICS_WINDOW_DAYS', min: 1, max: 90 },
  { key: 'sustainedWindows', env: 'LF_ANALYTICS_SUSTAINED_WINDOWS', min: 1, max: 10 },
  { key: 'baselineDays', env: 'LF_ANALYTICS_BASELINE_DAYS', min: 1, max: 365 },
  { key: 'minWindowEntries', env: 'LF_ANALYTICS_MIN_WINDOW_ENTRIES', min: 1, max: 1_000_000 },
  { key: 'minBaselineEntries', env: 'LF_ANALYTICS_MIN_BASELINE_ENTRIES', min: 1, max: 10_000_000 },
  { key: 'minBaselineConversions', env: 'LF_ANALYTICS_MIN_BASELINE_CONVERSIONS', min: 0, max: 10_000_000 },
  { key: 'volumeAnomalyFloor', env: 'LF_ANALYTICS_VOLUME_FLOOR', min: 0, max: 1 },
  { key: 'relativeDropMax', env: 'LF_ANALYTICS_RELATIVE_DROP', min: 0, max: 1 },
  { key: 'absoluteDropMin', env: 'LF_ANALYTICS_ABSOLUTE_DROP', min: 0, max: 1 },
  { key: 'minZ', env: 'LF_ANALYTICS_MIN_Z', min: 0, max: 20 },
  { key: 'conversionWindowHours', env: 'LF_ANALYTICS_CONVERSION_HOURS', min: 1, max: 24 * 90 },
  { key: 'reFileCooldownDays', env: 'LF_ANALYTICS_COOLDOWN_DAYS', min: 0, max: 365 },
];

/**
 * Parses threshold overrides out of an environment record (defaults to
 * `process.env`). Any value present but not a finite number, or out of its
 * documented range, throws immediately — the run should fail loudly rather
 * than silently run with a nonsensical threshold.
 */
export function loadThresholds(env: NodeJS.ProcessEnv = process.env): Thresholds {
  const thresholds: Thresholds = { ...DEFAULT_THRESHOLDS };

  for (const spec of ENV_SPECS) {
    const raw = env[spec.env];
    if (raw === undefined || raw === '') continue;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${spec.env}: expected a finite number, got "${raw}"`);
    }
    if (parsed < spec.min || parsed > spec.max) {
      throw new Error(
        `${spec.env}: ${parsed} is out of range [${spec.min}, ${spec.max}]`,
      );
    }
    thresholds[spec.key] = parsed;
  }

  return thresholds;
}
