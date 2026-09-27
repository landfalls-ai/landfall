// with-timeout.ts — bound a best-effort lookup and degrade to a fallback.
//
// Used where a slow or failing enrichment (org memory, the architecture map)
// must look identical to "nothing on record" rather than block or fail the
// caller.

/**
 * Resolves with `p`'s value, or with `fallback` if `p` rejects or has not
 * settled within `ms`. The timer is cleared once `p` settles, so a fast
 * lookup leaves nothing pending. The underlying work is not cancelled.
 */
export async function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
