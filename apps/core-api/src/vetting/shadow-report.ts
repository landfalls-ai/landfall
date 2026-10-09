// shadow-report.ts — the report half of admission shadow mode (#253).
//
// Shadow mode's whole product is a MEASUREMENT: "if we turned the gate on, what
// would investigators have lost?" That measurement only exists if the would-be
// exclusions are written down somewhere queryable, so this is the one place the
// shape of that record is decided — the two agent context-assembly boundaries
// and the edge timeline filter all emit the identical line, and a Logs Insights
// query over one release of dogfooding therefore returns a single population
// rather than three that have to be reconciled.
//
// WHAT IS DELIBERATELY NOT IN THE RECORD: the claim's statement text, the
// author's identity, and any corroborator's identity. A would-be exclusion is a
// friction data point; incident content and participant behaviour do not belong
// in an operational log that fans out to CloudWatch (039). The `seq` is enough
// to go and read the claim in the room, by someone who is entitled to.
import { Logger } from '@nestjs/common';
import type { ShadowExclusion } from './context-filter';

/** Where the exclusion would have happened. One value per enforcement point.
 * #1102: 'diagnosis-opening' is a fourth boundary — the diagnosis agent's
 * OPENING narrative derivation (opening-context.ts), distinct from
 * 'diagnosis' (the mid-run read_room_activity boundary) even though both
 * live in diagnosis.service.ts's shared `admittedTimeline`, so a Logs
 * Insights query can still tell which turn of which run an exclusion applied to. */
export type ShadowBoundary = 'diagnosis' | 'diagnosis-opening' | 'chat-reaction' | 'edge-timeline';

export interface ShadowReportContext {
  slug: string;
  incidentId: string;
  boundary: ShadowBoundary;
  /** The kind of principal whose context this is — never a raw actor id. */
  viewerKind?: string;
}

/** The structured line. One object, one JSON.stringify, stable key set. */
export interface ShadowReportRecord extends ShadowReportContext {
  event: 'admission.shadow.would-exclude';
  count: number;
  seqs: number[];
  byClass: Record<string, number>;
  missing: Record<string, number>;
}

/** Build the record without emitting it — the shape the tests assert against. */
export function shadowReportRecord(ctx: ShadowReportContext, exclusions: ShadowExclusion[]): ShadowReportRecord {
  const byClass: Record<string, number> = {};
  const missing: Record<string, number> = {};
  for (const x of exclusions) {
    byClass[x.claimClass] = (byClass[x.claimClass] ?? 0) + 1;
    // Which BAR would have held it — the actionable half. `corroborators` is a
    // count in the source object, so it is normalized to a presence tally here;
    // "how many claims were short of corroboration" is the question the rollout
    // needs answered, not "how short was each one".
    const m = x.missing ?? {};
    if (m.corroborators) missing['corroborators'] = (missing['corroborators'] ?? 0) + 1;
    if (m.memberCorroborator) missing['memberCorroborator'] = (missing['memberCorroborator'] ?? 0) + 1;
    if (m.humanInChain) missing['humanInChain'] = (missing['humanInChain'] ?? 0) + 1;
    if (m.verification) missing['verification'] = (missing['verification'] ?? 0) + 1;
    if (m.contradiction?.length) missing['contradiction'] = (missing['contradiction'] ?? 0) + 1;
    if (m.toolErrorTaint) missing['toolErrorTaint'] = (missing['toolErrorTaint'] ?? 0) + 1;
  }
  return {
    event: 'admission.shadow.would-exclude',
    ...ctx,
    count: exclusions.length,
    seqs: exclusions.map((x) => x.seq),
    byClass,
    missing,
  };
}

/**
 * Emit the shadow report, if there is anything to report.
 *
 * A run with nothing to exclude logs NOTHING. That is not laziness about the
 * denominator — it is that shadow mode runs on every single agent turn, and a
 * "0 would-be exclusions" line on each of them would cost more log volume than
 * the 039 budget allows while carrying no information the non-empty lines don't.
 */
export function logShadowExclusions(logger: Logger, ctx: ShadowReportContext, exclusions: ShadowExclusion[]): void {
  if (exclusions.length === 0) return;
  logger.log(JSON.stringify(shadowReportRecord(ctx, exclusions)));
}
