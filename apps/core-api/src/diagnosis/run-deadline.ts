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
//
// 112-diagnosis-run-scope-fix (R1): rejecting the race was NEVER enough on
// its own. `Promise.race` abandons the LOSING promise — it never cancels it
// — so the underlying `runInvestigation()` call kept running in the Node
// event loop with no listener attached, its `narrate()`/`query()` callbacks
// still firing, real provider calls still going out, real timeline events
// still landing on the incident, for as long as the engine's own loop kept
// going (observed live on incident 019fffb7-4c34-…: 13+ minutes and
// counting after `agent.run.gaveup` was already logged, stopped only by
// restarting the host process). The optional `controller` parameter closes
// that gap: at the exact moment the deadline timer fires, it is aborted
// alongside the rejection, and the caller threads `controller.signal` into
// `runInvestigation`'s own `cancelSignal` option — a capability
// `@strands-agents/sdk`'s `Agent` already ships (`agent.js`'s own
// documented `invoke(prompt, { cancelSignal })`), not a new mechanism
// invented here.

export class DiagnosisTimeoutError extends Error {
  constructor(ms: number) {
    super(`diagnosis run exceeded ${ms}ms without concluding`);
    this.name = 'DiagnosisTimeoutError';
  }
}

export async function withDeadline<T>(p: Promise<T>, ms: number, controller?: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Fire real cancellation FIRST, then reject — so a caller awaiting the
      // rejection can rely on the abort having already been requested by the
      // time control returns to them (matters if they log/inspect
      // `controller.signal.aborted` right after catching the timeout).
      controller?.abort();
      reject(new DiagnosisTimeoutError(ms));
    }, ms);
  });
  try {
    return await Promise.race([p, deadline]);
  } finally {
    clearTimeout(timer!);
  }
}
