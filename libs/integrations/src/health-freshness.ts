// health-freshness.ts — pure staleness classification for a configured integration's
// last health check (feature 019d). Credentials (esp. Azure client secrets / GCP SA
// keys) expire, so a once-green integration can silently rot; the dashboard surfaces
// how recently each was verified and flags stale ones for re-check. Pure/jest-testable.

/** 24h default before a passing health check is considered stale and worth re-running. */
export const DEFAULT_STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export type Freshness = 'never' | 'fresh' | 'stale';

export interface FreshnessResult {
  /** 'never' = not health-checked yet; 'fresh' = within the window; 'stale' = overdue. */
  freshness: Freshness;
  /** Age of the last check in ms (null when never checked). */
  ageMs: number | null;
}

/**
 * Classify how fresh the last successful check is. `lastCheckedAt` is an ISO string
 * (or null). `nowMs` is injectable for deterministic tests. A missing/invalid
 * timestamp → 'never'; a future timestamp is treated as age 0 (fresh).
 */
export function healthFreshness(
  lastCheckedAt: string | null | undefined,
  nowMs: number,
  staleAfterMs: number = DEFAULT_STALE_AFTER_MS,
): FreshnessResult {
  if (!lastCheckedAt) return { freshness: 'never', ageMs: null };
  const t = Date.parse(lastCheckedAt);
  if (Number.isNaN(t)) return { freshness: 'never', ageMs: null };
  const ageMs = Math.max(0, nowMs - t);
  return { freshness: ageMs > staleAfterMs ? 'stale' : 'fresh', ageMs };
}
