import { useEffect, useState } from 'react';

/**
 * Seconds elapsed since `sinceIso`, ticking every second. Returns null until
 * a valid start time is known (the header hides the stat rather than faking it).
 *
 * When `untilIso` is given (the incident ended — see `incidentEnd.ts`), the
 * value freezes at `until - since` and the interval is not scheduled at all:
 * a resolved incident's counter shows how long it WAS open, not how long ago
 * it happened.
 */
export function useElapsed(
  sinceIso: string | undefined | null,
  untilIso?: string | null,
): number | null {
  const until = untilIso ? new Date(untilIso).getTime() : NaN;
  const frozen = !Number.isNaN(until);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (frozen) return undefined;
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, [frozen]);
  if (!sinceIso) return null;
  const start = new Date(sinceIso).getTime();
  if (Number.isNaN(start)) return null;
  return Math.max(0, Math.floor(((frozen ? until : now) - start) / 1000));
}
