// Eval harness model (feature 002, US4 — T033).
//
// A scenario doubles as a deterministic eval: after a run, a set of
// `EvalExpectation`s assert the expected facts (correct entity from the trigger,
// root-cause signals present in the fault window, recovery observed) and report
// a deterministic pass/fail with a clear `detail` on failure (FR-018, FR-019,
// SC-009).
//
// Expectations read telemetry back through a `SignalsReader` — an abstraction
// over the read-only signal layer. In the CI eval spec this is backed by the
// product's `SignalsService.invoke(...)`, so a regression in trigger
// normalization, an adapter, or the signal model surfaces as a failing
// expectation. `@landfall/simulation` deliberately does NOT depend on the app; the
// spec adapts `SignalsService` to this interface.

import type { RawResult } from '@landfall/signals';
import type { PhaseWindow, ScenarioPhaseName, TriggerFireResult } from '../model';
import type { CloudFront5xxRefs } from '../scenarios';

/**
 * The minimal read surface an eval asserts against: invoke a provider read
 * operation and get the RAW provider envelope back (`RawResult`). The eval spec
 * implements this by delegating to the tenant-scoped `SignalsService.invoke`.
 */
export interface SignalsReader {
  invoke(
    source: string,
    operation: string,
    params: Record<string, unknown>,
  ): Promise<RawResult>;
}

/**
 * Everything an expectation asserts against. `refs` + `windows` come from the
 * scenario run; `incident` is the war room the fault-phase trigger created.
 * Expectations read `ctx.refs`/`ctx.windows` (never closed-over values) so the
 * same golden expectations can be pointed at a deliberately-broken context to
 * prove they catch regressions (the negative eval, T032).
 */
export interface EvalContext {
  signals: SignalsReader;
  refs: CloudFront5xxRefs;
  windows: Record<ScenarioPhaseName, PhaseWindow>;
  incident?: TriggerFireResult;
}

/** The pass/fail outcome of one expectation; `detail` explains a failure. */
export interface EvalOutcome {
  ok: boolean;
  detail?: string;
}

/** One asserted fact about a scenario run. */
export interface EvalExpectation {
  description: string;
  assert(ctx: EvalContext): Promise<EvalOutcome>;
}

/** The recorded result of evaluating one expectation. */
export interface EvalResult {
  description: string;
  ok: boolean;
  detail?: string;
}

/** The aggregate report of a full eval run. */
export interface EvalReport {
  passed: number;
  failed: number;
  results: EvalResult[];
}

/**
 * Run every expectation against `ctx` and aggregate the outcomes. Never throws:
 * an expectation that throws is recorded as a failure with the error as its
 * `detail`, so one broken assertion cannot mask the others.
 */
export async function runEvals(
  expectations: EvalExpectation[],
  ctx: EvalContext,
): Promise<EvalReport> {
  const results: EvalResult[] = [];
  for (const expectation of expectations) {
    let outcome: EvalOutcome;
    try {
      outcome = await expectation.assert(ctx);
    } catch (err) {
      outcome = {
        ok: false,
        detail: `assertion threw: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    results.push({
      description: expectation.description,
      ok: outcome.ok,
      detail: outcome.detail,
    });
  }
  const passed = results.filter((r) => r.ok).length;
  return { passed, failed: results.length - passed, results };
}
