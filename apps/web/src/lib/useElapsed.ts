import { useEffect, useState } from 'react';

/**
 * Seconds elapsed since `sinceIso`, ticking every second. Returns null until
 * a valid start time is known (the header hides the stat rather than faking it).
 */
export function useElapsed(sinceIso: string | undefined | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  if (!sinceIso) return null;
  const start = new Date(sinceIso).getTime();
  if (Number.isNaN(start)) return null;
  return Math.max(0, Math.floor((now - start) / 1000));
}
