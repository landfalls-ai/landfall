// run-deadline.ts — #1035: bound a diagnosis run's wall-clock duration.
//
// Unlike diagnosis.service.ts's own `withTimeout` (org-memory reads, which
// degrade to an empty fallback — a lookup that never happens is
// indistinguishable from "nothing on record", by design), a diagnosis run
// that never converges must be forced to stop LOUDLY: withDeadline rejects
// rather than resolving to a fallback, so the timeout flows into the same
// catch block a genuine engine error already does and produces an honest
// `agent.run.gaveup` — instead of leaving the incident showing
// "investigating" with no hypothesis indefinitely (observed live: the engine
// can keep repeating the same handful of queries without ever calling
// hypothesis(), and nothing bounded how long that was allowed to continue).

export class DiagnosisTimeoutError extends Error {
  constructor(ms: number) {
    super(`diagnosis run exceeded ${ms}ms without concluding`);
    this.name = 'DiagnosisTimeoutError';
  }
}

export async function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DiagnosisTimeoutError(ms)), ms);
  });
  try {
    return await Promise.race([p, deadline]);
  } finally {
    clearTimeout(timer!);
  }
}
