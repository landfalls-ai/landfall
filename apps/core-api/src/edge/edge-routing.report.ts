// edge-routing.report.ts — the measurement surface behind SC-004, SC-005 and
// SC-006 (Landfall Edge T211/T212).
//
// ── WHY THIS EXISTS AT ALL ──────────────────────────────────────────────────
//
// Three of this feature's success criteria are stated as numbers and, until
// this file, had nothing that could produce one:
//
//   SC-004 — "no more than 4 interrupting updates per incident."
//   SC-005 — "at least 80% of investigators report the interruptions they
//             received were worth it." A survey answer alone is unactionable:
//             80% of WHAT was not worth it? T094 put the NAMED `ruleId` on the
//             durable spend so that question has an answer, and this file is the
//             rollup that turns a per-interrupt field into "rule X produced 11
//             of the 14 interruptions across 5 people." Without the correlation
//             the FR-020 ceiling cannot be tuned at all — only lowered blindly,
//             which trades a real interruption away with every noisy one.
//   SC-006 — "duplicate investigation reduced by 50% against the pre-Landfall
//             baseline." plan.md flagged this rather than hid it: there is no
//             baseline and there are no design partners. A criterion with no
//             DEFINED measurement is unmeasurable by construction — you cannot
//             capture a baseline for a quantity nobody has defined. So this file
//             defines it, in code, against events that already exist.
//
// ── PURE FOLDS OVER THE DURABLE TIMELINE, NEVER COUNTERS ────────────────────
//
// The same discipline `libs/vetting/src/divergence.ts:24-42` states and
// `EdgeRoutingService.interruptsSpent` already follows: recomputed fresh on
// every call, from events that are already on the record. Replica-safe by
// construction, correct on an instance that has never seen the incident, and —
// the property that matters for a SUCCESS CRITERION specifically — answerable
// months later from the post-incident record, rather than from a metrics system
// nobody kept. A counter would need an owner, an invalidation rule and a story
// for the replica that never saw the spend.
//
// ── ONE CLOCK, AND IT IS THE SERVER'S ───────────────────────────────────────
//
// Appendix A7 is binding that ORDER comes from `seq`, never `occurredAt`, and
// nothing here orders by time. But SC-006 asks for a DURATION ("more than 5
// minutes"), and a duration needs a clock. The only clock every event shares is
// Postgres's: `IncidentEvent.occurredAt` is `@default(now())`, stamped by the
// database at append time. Six laptops' wall clocks are not comparable to each
// other; the control plane's is comparable to itself. Client-supplied times
// (`CapturedActivity.observedAt`, explicitly "ADVISORY ONLY") are never read
// here.
import {
  DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT,
  EDGE_INTERRUPT_DELIVERED,
  type TimelineEvent,
} from '@landfall/contracts';
import {
  LINE_EVENT_TYPES,
  projectLineClaims,
  projectRuledOutLines,
  type RuleOutBasis,
  type EdgeTimelineEvent,
} from '@landfall/edge-consolidation';

// ---------------------------------------------------------------------------
// SC-004 / SC-005 — the interrupt rollup (T212)
// ---------------------------------------------------------------------------

/** What one named rule cost the room. */
export interface InterruptRuleRollup {
  /** `decision.ruleId`, e.g. `route.own-line-ruled-out.v1`. */
  ruleId: string;
  /** Interruptions this rule produced. */
  delivered: number;
  /** How many DISTINCT humans it interrupted. A rule that spent six
   * interruptions on one person and a rule that spent six across six people are
   * different problems, and `delivered` alone cannot tell them apart. */
  participants: number;
  /** `decision.trigger` → count, so a rule that fires for two reasons is not
   * collapsed into one. */
  triggers: Record<string, number>;
  /** The `seq`s that CAUSED the interruptions, capped. This is what makes a
   * survey answer checkable: "which entry interrupted me" has an answer a
   * reader can go and look at, rather than a rule name they must take on
   * trust. */
  causeSeqs: number[];
}

/** One participant's side of the same rollup — SC-004's audit. */
export interface InterruptParticipantRollup {
  humanActorId: string;
  delivered: number;
  /** `ruleId` → count for THIS person. The unit a survey response is attached
   * to: the question SC-005 asks is asked of a person, so the answer has to be
   * correlatable against what that person specifically received. */
  byRuleId: Record<string, number>;
  /** True when this participant received more than the ceiling. Should be
   * impossible — `routeEvent` refuses past it and the spend is what proves the
   * refusal — so it is reported rather than assumed absent: SC-004 is a claim
   * about what happened, and a claim nothing checks is a hope. */
  overCeiling: boolean;
}

export interface InterruptRollup {
  /** Total `edge.interrupt.delivered` on this incident. */
  delivered: number;
  /** The ceiling these were measured against (FR-020). */
  ceiling: number;
  /** Most-interrupting rule first, then `ruleId` for a stable order. */
  byRule: InterruptRuleRollup[];
  /** Most-interrupted participant first, then id. */
  byParticipant: InterruptParticipantRollup[];
  /** SC-004's verdict: nobody exceeded the ceiling. */
  withinCeiling: boolean;
}

/** Cap on `causeSeqs` — this is a pointer into the timeline, not a copy of it. */
const MAX_CAUSE_SEQS = 50;

/**
 * Fold every `edge.interrupt.delivered` into the SC-004/SC-005 rollup.
 *
 * ⚠️ AN EVENT MISSING `ruleId` IS COUNTED UNDER `'unknown'`, NOT DROPPED. The
 * field has been required since T094, so an event without one is either older
 * than that or was written by something that bypassed the schema — and both are
 * findings. Dropping it would make the total quietly disagree with
 * `interruptsSpent`'s own fold, which counts every one of them: two answers to
 * "how many times was this person interrupted" is precisely the thing SC-004
 * cannot afford.
 */
export function rollUpInterrupts(
  timeline: readonly TimelineEvent[],
  ceiling: number = DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT,
): InterruptRollup {
  const byRule = new Map<
    string,
    { delivered: number; humans: Set<string>; triggers: Record<string, number>; causeSeqs: number[] }
  >();
  const byHuman = new Map<string, { delivered: number; byRuleId: Record<string, number> }>();
  let delivered = 0;

  for (const event of timeline) {
    if (event.type !== EDGE_INTERRUPT_DELIVERED) continue;
    const p = (event.payload ?? {}) as Record<string, unknown>;
    const humanActorId = typeof p.humanActorId === 'string' ? p.humanActorId : '';
    if (!humanActorId) continue;
    const ruleId = typeof p.ruleId === 'string' && p.ruleId ? p.ruleId : 'unknown';
    const trigger = typeof p.trigger === 'string' && p.trigger ? p.trigger : 'unknown';
    const causeSeq = typeof p.causeSeq === 'number' ? p.causeSeq : -1;
    delivered += 1;

    const rule = byRule.get(ruleId) ?? {
      delivered: 0,
      humans: new Set<string>(),
      triggers: {},
      causeSeqs: [],
    };
    rule.delivered += 1;
    rule.humans.add(humanActorId);
    rule.triggers[trigger] = (rule.triggers[trigger] ?? 0) + 1;
    if (causeSeq >= 0 && rule.causeSeqs.length < MAX_CAUSE_SEQS) rule.causeSeqs.push(causeSeq);
    byRule.set(ruleId, rule);

    const human = byHuman.get(humanActorId) ?? { delivered: 0, byRuleId: {} };
    human.delivered += 1;
    human.byRuleId[ruleId] = (human.byRuleId[ruleId] ?? 0) + 1;
    byHuman.set(humanActorId, human);
  }

  const rules: InterruptRuleRollup[] = [...byRule.entries()]
    .map(([ruleId, r]) => ({
      ruleId,
      delivered: r.delivered,
      participants: r.humans.size,
      triggers: r.triggers,
      causeSeqs: r.causeSeqs,
    }))
    .sort((a, b) => b.delivered - a.delivered || a.ruleId.localeCompare(b.ruleId));

  const participants: InterruptParticipantRollup[] = [...byHuman.entries()]
    .map(([humanActorId, h]) => ({
      humanActorId,
      delivered: h.delivered,
      byRuleId: h.byRuleId,
      overCeiling: h.delivered > ceiling,
    }))
    .sort((a, b) => b.delivered - a.delivered || a.humanActorId.localeCompare(b.humanActorId));

  return {
    delivered,
    ceiling,
    byRule: rules,
    byParticipant: participants,
    withinCeiling: participants.every((p) => !p.overCeiling),
  };
}

// ---------------------------------------------------------------------------
// SC-006 — duplicate investigation (T211)
// ---------------------------------------------------------------------------

/**
 * SC-006's threshold, in milliseconds. Straight from the criterion's own words:
 * *"pursuing an already-ruled-out line for **more than 5 minutes**."* Named here
 * so the number appears exactly once.
 */
export const DUPLICATE_PURSUIT_THRESHOLD_MS = 5 * 60 * 1000;

/** What the timeline is allowed to count as somebody actively working. */
const ACTIVITY_TYPES: ReadonlySet<string> = new Set<string>([
  'edge.capture.summarized',
  'edge.finding',
]);

/**
 * Why an episode could not be scored.
 *
 * ⚠️ THE `ambiguous-attribution` CASE IS THE HONEST HALF OF THIS MEASUREMENT
 * AND IS THE REASON IT IS TRUSTWORTHY. A capture carries no `lineKey` — it
 * carries a summary and `entityHints` — so nothing on the record says which line
 * a given captured step belonged to. When the investigator holds exactly ONE
 * line and that line has been ruled out, the attribution is not a guess: every
 * step they take is on the only line they own. When they hold two, it IS a
 * guess, and a guess reported as a measurement is worse than an absence — it
 * would let SC-006 be "improved" by nothing more than people claiming more
 * lines. So those episodes are reported as unscored, with the reason, and they
 * are excluded from the count.
 */
export type EpisodeUnscoredReason = 'ambiguous-attribution' | 'no-activity-after-rule-out';

/** One investigator's pursuit of one ruled-out line. */
export interface DuplicatePursuitEpisode {
  humanActorId: string;
  displayName: string;
  claimId: string;
  /** ms from the LATER of (the rule-out, their claim) to their last activity
   * while still holding the line. `0` when unscored. */
  pursuedMs: number;
  /** Activity events attributable to this pursuit. */
  activityCount: number;
  /** True when `pursuedMs` exceeds {@link DUPLICATE_PURSUIT_THRESHOLD_MS}. */
  overThreshold: boolean;
  /** Present when this episode was NOT scored — see {@link EpisodeUnscoredReason}. */
  unscored?: EpisodeUnscoredReason;
}

/** One ruled-out line, and who kept working it afterwards. */
export interface DuplicatePursuitLine {
  lineKey: string;
  ruledOutSeq: number;
  ruledOutAt?: string;
  ruledOutBy: string;
  basis: RuleOutBasis;
  episodes: DuplicatePursuitEpisode[];
  /** SC-006's unit: TWO OR MORE investigators each over the threshold on the
   * same ruled-out line. One person finishing a thought is not duplicate
   * investigation, and counting it as such would inflate every baseline this
   * criterion is measured against. */
  duplicated: boolean;
}

export interface DuplicateInvestigationReport {
  thresholdMs: number;
  /** Every line the room ruled out, in `seq` order, whether or not anybody kept
   * working it. Reported in full because the DENOMINATOR is what makes a "50%
   * reduction" meaningful: 2 duplicated lines out of 3 and 2 out of 40 are not
   * the same result. */
  lines: DuplicatePursuitLine[];
  /** Lines with `duplicated: true`. The SC-006 numerator. */
  duplicatedLines: number;
  /** Lines ruled out at all. The SC-006 denominator. */
  ruledOutLines: number;
  /** Episodes that could not be scored, across every line. Surfaced rather than
   * silently dropped: a report where most episodes are unscored is a report
   * whose headline number should not be quoted. */
  unscoredEpisodes: number;
}

function occurredMs(event: { occurredAt?: string }): number | undefined {
  if (!event.occurredAt) return undefined;
  const ms = Date.parse(event.occurredAt);
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * Fold the timeline into SC-006's measurement.
 *
 * THE DEFINITION, STATED ONCE AND IMPLEMENTED HERE:
 *
 *   A participant is *pursuing a ruled-out line* when all four hold —
 *     1. the room ruled the line out (`line.ruled_out`);
 *     2. they hold a `LineClaim` on that line which is STILL `held` at the
 *        rule-out, or which they claimed afterwards;
 *     3. it is the ONLY line they hold, so their activity is attributable to it
 *        without guessing (see {@link EpisodeUnscoredReason});
 *     4. they produce capture/finding activity AFTER the rule-out, and the span
 *        from the rule-out to their last such activity exceeds five minutes.
 *
 *   *Duplicate investigation* on a line is TWO OR MORE participants doing that,
 *   independently, on the same line.
 *
 * ⚠️ CONDITION 4 IS WHY `capture` IS IN THE INPUT AND NOT JUST THE CLAIM EVENTS.
 * An unreleased claim is not evidence of work: claims auto-release on lease
 * expiry (T220), and until that fires, a claim held by somebody whose laptop is
 * asleep looks exactly like a claim held by somebody typing. Scoring on the
 * claim alone would count sleeping laptops as duplicate investigation, and would
 * make SC-006 improvable by tightening a lease timeout — a number with nothing
 * to do with whether two people wasted an hour on the same dead end.
 */
export function measureDuplicateInvestigation(
  timeline: readonly TimelineEvent[],
  thresholdMs: number = DUPLICATE_PURSUIT_THRESHOLD_MS,
): DuplicateInvestigationReport {
  const events = timeline as unknown as EdgeTimelineEvent[];
  const ruledOut = projectRuledOutLines(events);
  const claims = projectLineClaims(events);

  /** `seq` → wall time, from the one clock (see this file's header). */
  const timeBySeq = new Map<number, number>();
  for (const e of timeline) {
    const ms = occurredMs(e);
    if (typeof e.seq === 'number' && ms !== undefined) timeBySeq.set(e.seq, ms);
  }

  const lines: DuplicatePursuitLine[] = [];
  let unscoredEpisodes = 0;

  for (const line of ruledOut) {
    const ruledOutMs = timeBySeq.get(line.seq);
    const episodes: DuplicatePursuitEpisode[] = [];

    for (const claim of claims) {
      if (claim.lineKey !== line.lineKey) continue;
      // Ended before the room ruled it out — they were not pursuing anything
      // afterwards, and this is the common, healthy case.
      const endedAtSeq = claim.releasedAtSeq ?? Number.MAX_SAFE_INTEGER;
      if (endedAtSeq <= line.seq) continue;

      const holder = claim.holder.humanActorId;
      // Everything THIS person did after the rule-out, while the claim stood.
      const activity = timeline.filter((e) => {
        if (!ACTIVITY_TYPES.has(e.type ?? '')) return false;
        const seq = e.seq ?? -1;
        if (seq <= line.seq || seq >= endedAtSeq) return false;
        const p = (e.payload ?? {}) as Record<string, unknown>;
        return p.humanActorId === holder || e.actorId === holder;
      });

      // Condition 3 — attribution. Evaluated at the moment of the LAST activity
      // considered, which is the moment the score is derived from.
      const alsoHeld = claims.filter(
        (c) =>
          c.holder.humanActorId === holder &&
          c.lineKey !== line.lineKey &&
          c.claimedAtSeq <= line.seq &&
          (c.releasedAtSeq ?? Number.MAX_SAFE_INTEGER) > line.seq,
      );

      const base: Omit<DuplicatePursuitEpisode, 'unscored'> = {
        humanActorId: holder,
        displayName: claim.holder.displayName,
        claimId: claim.claimId,
        pursuedMs: 0,
        activityCount: activity.length,
        overThreshold: false,
      };

      if (alsoHeld.length > 0) {
        episodes.push({ ...base, unscored: 'ambiguous-attribution' });
        unscoredEpisodes += 1;
        continue;
      }
      if (activity.length === 0) {
        episodes.push({ ...base, unscored: 'no-activity-after-rule-out' });
        unscoredEpisodes += 1;
        continue;
      }

      const claimedMs = timeBySeq.get(claim.claimedAtSeq);
      const startMs = Math.max(ruledOutMs ?? 0, claimedMs ?? 0);
      const lastMs = activity.reduce((max, e) => Math.max(max, occurredMs(e) ?? 0), 0);
      // Without both ends on the one clock there is no duration, and inventing
      // one from `observedAt` would be reading six laptops' wall clocks as if
      // they agreed.
      if (!startMs || !lastMs || lastMs <= startMs) {
        episodes.push({ ...base, unscored: 'no-activity-after-rule-out' });
        unscoredEpisodes += 1;
        continue;
      }

      const pursuedMs = lastMs - startMs;
      episodes.push({ ...base, pursuedMs, overThreshold: pursuedMs > thresholdMs });
    }

    const over = new Set(
      episodes.filter((e) => e.overThreshold).map((e) => e.humanActorId),
    );
    lines.push({
      lineKey: line.lineKey,
      ruledOutSeq: line.seq,
      ...(line.ruledOutAt ? { ruledOutAt: line.ruledOutAt } : {}),
      ruledOutBy: line.by,
      basis: line.basis,
      episodes,
      duplicated: over.size >= 2,
    });
  }

  return {
    thresholdMs,
    lines,
    duplicatedLines: lines.filter((l) => l.duplicated).length,
    ruledOutLines: lines.length,
    unscoredEpisodes,
  };
}

/**
 * Everything this feature is measured by, for one incident.
 *
 * ⚠️ THE PRE-LANDFALL BASELINE IS NOT IN HERE, AND CANNOT BE. SC-006 is a
 * RELATIVE criterion — "reduced by 50% against the pre-Landfall baseline" — and
 * the pre-Landfall period has, by definition, no Landfall timeline to fold. What
 * this report produces is the POST side of that comparison, on a defined and
 * reproducible measure. The PRE side has to be captured from the pilot
 * organisation's own incident history (their ticket/chat record), using the same
 * definition {@link measureDuplicateInvestigation} implements, BEFORE the first
 * pilot incident runs on Landfall — after that, there is no un-Landfall'd
 * incident left to measure. That is recorded in spec.md under SC-006 and is a
 * scheduling obligation, not a coding one: no amount of code here can recover a
 * baseline nobody took.
 */
export interface EdgeRoutingReport {
  incidentId: string;
  /** When this report was computed. It is a fold over a live timeline, so it is
   * a statement about a moment, not a permanent fact — for a closed incident it
   * is stable, for an open one it is not. */
  computedAt: string;
  /** SC-004 + SC-005 (T212). */
  interrupts: InterruptRollup;
  /** SC-006's post-Landfall side (T211). */
  duplicateInvestigation: DuplicateInvestigationReport;
}

/** True when a fold saw `line.*` events at all — used to distinguish "no
 * duplicate investigation" from "this incident never used lines", which are
 * very different results to quote in a pilot report. */
export function hasLineActivity(timeline: readonly TimelineEvent[]): boolean {
  const lineTypes: ReadonlySet<string> = new Set<string>(Object.values(LINE_EVENT_TYPES));
  return timeline.some((e) => lineTypes.has(e.type ?? ''));
}
