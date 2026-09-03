// edge-routing.ts — the relevance router's decision and the per-participant
// delivery envelope (Landfall Edge, FR-015–FR-023; task T014,
// `contracts/control-plane.md` §5, `data-model.md` §9).
//
// TWO THINGS LIVE HERE AND THEY ARE NOT THE SAME THING.
//
//   `RoutingDecision` is what the pure router returns. It is NEVER PERSISTED —
//   `data-model.md` §9 is explicit that it is recomputed per (event,
//   participant) by a pure function with `now` injected, so deterministic
//   scenarios double as evals (Principle VII). What IS persisted is its
//   consequence: one `edge.interrupt.delivered` timeline event per spent
//   interrupt, folded per request rather than counted in Redis.
//
//   `IncidentDelivery` is the envelope that reaches ONE participant's socket on
//   the `tenant:<tid>:incident:<iid>:participant:<voterKey>` room. It carries
//   the decision's explanation with it, because a delivery whose rule cannot be
//   named afterwards makes SC-005 unanswerable: "which rule caused the
//   interruptions people rated as not worth it" is the whole tuning loop.
//
// `attribution` IS NON-OPTIONAL, AND THAT IS THE POINT (FR-022). An update that
// reaches an agent without saying who produced it is an update that agent can
// report as its own discovery — the exact failure US3 AS6 names. Optional here
// would mean "usually present", and the one delivery that omitted it would be
// indistinguishable from the agent's own reasoning. It is also why attribution
// is a display name and a kind rather than an id: `libs/vetting/src/appendix.ts`
// and `claims.ts` both record the display-name-never-raw-id rule this codebase
// already holds itself to.
import { z } from 'zod';

import { RETRACTION_DELIVERY_MODES } from './governance';

/**
 * FR-016's three urgencies, plus the suppressed case.
 *
 * ⚠️ THESE ARE NOT `DeltaClass`. `libs/context-frame/src/delta.ts`'s
 * `addressed | substantive | routine` classification and this tiering are
 * DIFFERENT AXES that happen to both have three values, and
 * `contracts/control-plane.md` §9 gap 4 requires the mapping be stated rather
 * than left to that coincidence. Concretely: `classifyEvent` returns
 * `addressed` for every `status.changed` and `severity.changed`, while FR-019
 * makes only an ESCALATION an interruption — so `addressed` maps to `next-turn`
 * by default and is promoted to `interrupt` only by the closed trigger
 * allow-list below. The router composes `classifyEvent`; it never forks it.
 */
export const DELIVERY_TIERS = [
  /** In the participant's local mirror; enters agent context only on a read. */
  'available-on-read',
  /** Presented alongside the participant's next prompt, no interruption. */
  'next-turn',
  /** Interrupts the running turn. Budgeted, closed-list, addressed. */
  'interrupt',
  /** Not delivered to this participant at all — author suppression (FR-017). */
  'suppressed',
] as const;
export type DeliveryTier = (typeof DELIVERY_TIERS)[number];

/**
 * FR-019's interrupt allow-list. CLOSED, and structural for the same reason
 * `PRODUCT_FLOOR.maxAgentOnlyClass` is (`libs/vetting/src/kinds.ts:130-131`):
 * no weight retune, no config value and no tenant setting can promote a fifth
 * class into an interruption.
 *
 * (Five since Main-Context Governance, feature 20260903-101046: `pulled-item-retracted`.)
 *
 * ⚠️ TWO OF THE ORIGINAL FOUR ARE INERT AT SHIP, and the router ships with them
 * EXPLICITLY DISABLED rather than approximated (FR-019, `/speckit.plan`
 * correction 6). `own-line-ruled-out` needs both the `LineClaim` entity (T051)
 * and the `line.ruled_out` event (T083); `libs/context-frame/src/brief.ts:20-24`
 * records that this codebase has no event meaning "this claim was actively
 * disproven", so `FrameBrief.disproved` is always `[]` today. Approximating
 * "the participant's own line" from read history would interrupt people for
 * having read around a topic, which is worse than not firing.
 */
export const INTERRUPT_TRIGGERS = [
  /** A root cause was confirmed. */
  'root-cause-confirmed',
  /** THIS participant's own claimed line was ruled out. Inert until T051+T083. */
  'own-line-ruled-out',
  /** An action this participant's agent may take became prohibited. */
  'action-prohibited',
  /** Incident severity ESCALATED. A de-escalation is not an interruption:
   * the router reads `severity.changed` TRANSITIONS, not the current value. */
  'severity-escalated',
  /** A main-context item THIS participant's agent had PULLED was voted out
   * (Main-Context Governance FR-021). Whether it interrupts or lands next-turn
   * is the organization's `retractionDeliveryMode`; the rule is still a
   * closed-list member — a tenant setting picks between two tiers, it does not
   * add a sixth trigger. */
  'pulled-item-retracted',
] as const;
export type InterruptTrigger = (typeof INTERRUPT_TRIGGERS)[number];

/** Why a non-interrupting delivery landed where it did. Explanation, not
 * decision — the same role `deriveLevel()` plays at `admission.ts:224`. */
export const DELIVERY_TRIGGERS = [
  ...INTERRUPT_TRIGGERS,
  /** The participant authored it (FR-017). Always evaluated FIRST and
   * unconditionally, before anything else can promote it. */
  'own-event',
  /** Eligible to interrupt but the participant's FR-020 budget is spent, so it
   * DEMOTED to `next-turn`. It is never dropped — `decideAdmission`'s own
   * invariant 4: "staged is never silently lost". */
  'budget-exhausted',
  /** Matched no rule; the default resting tier. */
  'routine',
  /** Exclusionary information (ruled out / already owned / resolved), which
   * FR-023 prefers over speculative information when both are eligible. */
  'exclusionary',
  /** Directly addressed to this participant by the classifier. */
  'addressed',
] as const;
export type DeliveryTrigger = (typeof DELIVERY_TRIGGERS)[number];

/**
 * Attribution. Display name and kind, never a raw actor id — see the file
 * header. `actorKind` carries FR-050's human/agent distinction at ENTRY
 * granularity, which is the additive field `libs/scribe/src/types.ts` gains too.
 */
export const ATTRIBUTION_KINDS = ['member', 'guest', 'agent', 'system'] as const;
export type AttributionKind = (typeof ATTRIBUTION_KINDS)[number];

export const AttributionSchema = z
  .object({
    displayName: z.string().min(1).max(200),
    actorKind: z.enum(ATTRIBUTION_KINDS),
    /** The harness or agent label, when the producer was an agent — so a reader
     * can tell "Dana's Claude Code session" from "Dana". */
    agentLabel: z.string().max(200).optional(),
  })
  .strict();
export type Attribution = z.infer<typeof AttributionSchema>;

/**
 * What the pure router decided for one (event, participant) pair.
 *
 * NOT PERSISTED. Recomputed on demand; see the file header.
 *
 * `rank` IS EXPLANATION-ONLY. It orders items WITHIN a tier and decides
 * nothing — exactly the role `deriveLevel()` plays at
 * `libs/vetting/src/admission.ts:224` ("EXPLANATION ONLY. It never decides
 * anything above."). If a future reader is tempted to threshold on it, the
 * decision they want is `tier`.
 */
export const RoutingDecisionSchema = z
  .object({
    tier: z.enum(DELIVERY_TIERS),
    trigger: z.enum(DELIVERY_TRIGGERS),
    /**
     * The named rule that fired. REQUIRED, and required for a measurement
     * reason rather than a tidiness one: SC-005 asks participants whether an
     * interruption was worth it, and without the rule id there is nothing to
     * correlate the answer against and the FR-020 ceiling cannot be tuned at
     * all (`data-model.md` §9, Principle VII's flagged measurement gap).
     */
    ruleId: z.string().min(1).max(64),
    /** Human-readable contributions to the decision, for the panel's "why did
     * this interrupt me?" affordance. Explanation only, like `rank`. */
    contributions: z.array(z.string().max(200)).max(10),
    rank: z.number(),
  })
  .strict();
export type RoutingDecision = z.infer<typeof RoutingDecisionSchema>;

/**
 * `incident.delivery` — the server→one-participant envelope
 * (`contracts/control-plane.md` §5).
 *
 * The existing `incident.event` room broadcast stays intact and unchanged, so
 * `apps/web` needs no change at all; this is an additive sibling channel on a
 * narrower room key derived server-side from `voterKey(actor)`.
 *
 * ⚠️ A CLIENT-SIDE FILTER OVER THE BROADCAST IS NOT AN ACCEPTABLE SUBSTITUTE.
 * The interrupt budget must be spent once, server-side, or six laptops become
 * six budgets and a restart silently resets one — the Edge Case at spec.md:219.
 *
 * `entry` is the already-filtered timeline event: quarantine-then-admission has
 * ALREADY been applied by the time it reaches this envelope (§4.1 / T033), and
 * per-viewer classification with it. Anything constructing this envelope from a
 * raw `TimelineEvent` has skipped the filter.
 */
export const IncidentDeliverySchema = z
  .object({
    /** The control plane's `seq` for the entry. THE ordering authority (A7) —
     * local timestamps are advisory and two contradicting updates in the same
     * second resolve by this, never by wall clock. */
    seq: z.number().int(),
    tier: z.enum(DELIVERY_TIERS),
    trigger: z.enum(DELIVERY_TRIGGERS),
    ruleId: z.string().min(1).max(64),
    /** FR-022. NON-OPTIONAL — see the file header. */
    attribution: AttributionSchema,
    /** The filtered, classified timeline entry. Left as a passthrough object:
     * the timeline event's own shape is `TimelineEvent`'s business, and
     * restating it here would be a second declaration of it. */
    entry: z.record(z.unknown()),
    /** Main-Context Governance FR-021: present iff `trigger` is
     * `pulled-item-retracted`. Tells the agent WHAT was retracted and WHY (the
     * removal trail: flagger, voters with reasons), so it can stop relying on
     * it. Display names only, like `attribution`. */
    retraction: z
      .object({
        kind: z.enum(['finding', 'proposal']),
        statement: z.string().max(4000),
        removal: z.record(z.unknown()),
      })
      .strict()
      .optional(),
  })
  .strict();
export type IncidentDelivery = z.infer<typeof IncidentDeliverySchema>;

/**
 * FR-020's interrupt policy.
 *
 * `clampToCeiling` is applied INSIDE the decision function, not at the config
 * boundary — `libs/vetting/src/kinds.ts:9-11` states the reason: "a caller that
 * skips validation, or a value that reached the database by any other route,
 * still cannot weaken the gate." A per-incident override may lower the budget
 * or raise it up to the hard cap; it can never cross it.
 */
export const DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT = 4;
export const HARD_MAX_INTERRUPTS_PER_PARTICIPANT = 10;

/** Clamp any candidate ceiling into `[0, HARD_MAX]`. Total: a NaN, a negative
 * or a value that arrived from a database row still yields a legal ceiling. */
export function clampToCeiling(
  candidate: number | undefined,
  hardMax: number = HARD_MAX_INTERRUPTS_PER_PARTICIPANT,
): number {
  if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
    return DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT;
  }
  return Math.max(0, Math.min(Math.floor(candidate), hardMax));
}

/**
 * `edge.interrupt.delivered` — FR-020's budget accounting (Landfall Edge T087;
 * `data-model.md` §2/§9, `contracts/control-plane.md` §5).
 *
 * ⚠️ A DURABLE TIMELINE EVENT, FOLDED PER REQUEST — NEVER A REDIS COUNTER AND
 * NEVER A SESSION OBJECT. `libs/vetting/src/divergence.ts:24-42` states the
 * discipline this copies: *"recomputed fresh, on every call, purely from the
 * durable timeline — trivially replica-safe, correct even if a request lands on
 * a brand-new instance mid-session."* A counter needs an owner, an invalidation
 * rule and a story for the replica that never saw the spend; six laptops and one
 * restart turn it into six budgets, which is the exact Edge Case at spec.md:219.
 *
 * It also makes SC-004 auditable from the post-incident record for free: "was
 * anybody interrupted more than four times" is a fold, not a metrics query
 * against a system nobody kept.
 */
export const EDGE_INTERRUPT_DELIVERED = 'edge.interrupt.delivered';

export const InterruptDeliveredPayloadSchema = z
  .object({
    /** WHO it was spent on. The pair, not just the human: a person running two
     * harnesses has two agent sessions, and an interrupt delivered into one is
     * not an interruption of the other. */
    humanActorId: z.string().min(1),
    agentInstanceId: z.string(),
    trigger: z.enum(INTERRUPT_TRIGGERS),
    /** T094 — the NAMED rule, on the durable record and not only in a log line.
     * SC-005 correlates a participant's "was that worth it?" against this. */
    ruleId: z.string().min(1).max(64),
    /** The `seq` of the event that caused the interruption. Makes the spend
     * traceable back to what it was spent ON, which is what turns a count into
     * something a post-incident reader can argue with. */
    causeSeq: z.number().int(),
    at: z.string().min(1),
  })
  .strict();
export type InterruptDeliveredPayload = z.infer<typeof InterruptDeliveredPayloadSchema>;

export const InterruptPolicySchema = z
  .object({
    maxInterruptsPerParticipant: z
      .number()
      .int()
      .min(0)
      .max(HARD_MAX_INTERRUPTS_PER_PARTICIPANT),
    /** Main-Context Governance FR-021. Optional on the wire so every existing
     * policy row and fixture still parses; `defaultInterruptPolicy()` fills the
     * default and `mergeInterruptPolicy` never lets an unknown value through. */
    retractionMode: z.enum(RETRACTION_DELIVERY_MODES).optional(),
  })
  .strict();
export type InterruptPolicy = z.infer<typeof InterruptPolicySchema>;
