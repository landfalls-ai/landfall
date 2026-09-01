// edge-decisions.ts — Proposal / Agent Signal / Human Vote / LineClaim request
// and response shapes (Landfall Edge, FR-024–FR-031; task T013,
// `data-model.md` §5–§8, `contracts/control-plane.md` §6).
//
// WHY THESE LIVE IN `libs/contracts` AND NOT IN THE SERVICE. Three processes
// read the same shapes — `apps/core-api` (the writer of record), the Edge daemon
// (which enqueues votes and claims onto its outbound spool), and the panel
// renderer (which shows an open proposal and its live tally). A DTO declared in
// any one of them is a DTO the other two transcribe, and a transcription drifts
// silently. plan.md's Structure Decision names this as one of the three concrete
// things keeping `apps/edge` inside the monorepo buys.
//
// FIVE PROPERTIES ARE STRUCTURAL HERE, NOT CONVENTIONS DOWNSTREAM:
//
//   1. NO REQUEST CARRIES AN ACTOR. Not `humanActorId`, not `agentInstanceId`,
//      not `kind`. `.strict()` means a body that names one is a 400 rather than
//      a body whose identity claim is quietly ignored. Identity is always the
//      verified session subject (`req.user.sub`) plus the server-issued instance
//      id checked against a real join grant — `participant-actor.service.ts`
//      is the one place that is enforced, and #249 is what happens when a
//      surface lets a caller assert it instead.
//   2. A HUMAN VOTE AND AN AGENT SIGNAL ARE DIFFERENT TYPES. FR-024 requires it
//      and FR-050 requires them structurally separable in the export. They are
//      not one schema with a `kind` discriminator, because a discriminator is a
//      field and a field can be set.
//   3. AN AGENT SIGNAL CANNOT EXPRESS A VOTE. It has `confidence` and
//      `examinedArtifacts` — evidence — and no path to the tally at all
//      (FR-025's exclusion is enforced by never passing agent positions into
//      `tallyPositions`, not by a flag on this schema).
//   4. `castVia` IS ON THE RECORD, NOT THE REQUEST. Which channel a vote arrived
//      through is something the server knows and a client could lie about; the
//      chat bridge's duplicate-vote guard (FR-053) depends on it being true.
//   5. A VERDICT CARRIES ITS DENOMINATOR. `proposal.decided` is materialized
//      with the snapshot that produced it (feature 034's `outcomeSnapshot`
//      precedent) so `buildPostmortem` stays a pure fold over events — without
//      it, a record generated later cannot reproduce a verdict whose
//      denominator moved while the vote was open.
import { z } from 'zod';

import { IdempotencyKeySchema } from './edge-capture';

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

/** ASCII control characters and DEL — see `edge-capture.ts`. */
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/** Bounded, single-line prose written by a human or an agent. */
function boundedProse(max: number, what: string) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((v) => !CONTROL_CHAR_RE.test(v), {
      message: `${what} must be a single line with no control characters`,
    });
}

export const PROPOSAL_STATEMENT_MAX = 400;
export const VOTE_REASON_MAX = 400;
export const LINE_LABEL_MAX = 120;

/**
 * A support/oppose position. Shared by human votes and agent signals so the
 * post-incident record can put them side by side — which is the ONLY thing they
 * share, and the reason they are otherwise two types.
 */
export const DECISION_POSITIONS = ['support', 'oppose'] as const;
export type DecisionPosition = (typeof DECISION_POSITIONS)[number];

/**
 * `lineKey` — the normalized subject of a line of investigation, and the thing
 * FR-029's arbitration is exclusive ON. A bare identifier for the same reason
 * `entityHints` is: a line key reaches other people's screens and other
 * people's agent context, and it must be able to carry a subject and nothing
 * else. The human-readable text goes in `label`.
 */
export const lineKeyPattern = /^[a-z0-9][a-z0-9._:/-]{0,127}$/;
export const LineKeySchema = z.string().regex(lineKeyPattern, {
  message:
    'lineKey must be a lowercase bare identifier: no whitespace, no shell metacharacters',
});

// ---------------------------------------------------------------------------
// Proposal (data-model.md §6)
// ---------------------------------------------------------------------------

/**
 * `POST …/edge/proposals` — open a proposal.
 *
 * `subject` is the implicated resource, carried as a bare identifier so the
 * router (T085) can match a proposal against a participant's `LineClaim`
 * without parsing prose. `statement` is what the room reads.
 */
export const OpenProposalSchema = z
  .object({
    statement: boundedProse(PROPOSAL_STATEMENT_MAX, 'proposal statement'),
    subject: LineKeySchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();
export type OpenProposal = z.infer<typeof OpenProposalSchema>;

/** `DELETE …/edge/proposals/:id` — withdraw. Authorized to the proposal's
 * AUTHOR, which is the only exit from `pending` other than a majority
 * (FR-030, Clarifications 2026-08-31 follow-up: nothing else forces a verdict). */
export const WithdrawProposalSchema = z
  .object({ idempotencyKey: IdempotencyKeySchema })
  .strict();
export type WithdrawProposal = z.infer<typeof WithdrawProposalSchema>;

export const PROPOSAL_STATES = [
  'open',
  'accepted',
  'rejected',
  'withdrawn',
] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

/**
 * The three-valued verdict `decideProposal` returns (T113). `pending` is a
 * RESTING state, not a stalled one: five joined humans and two votes stays
 * `pending` indefinitely, by decision.
 */
export const PROPOSAL_VERDICTS = ['accepted', 'rejected', 'pending'] as const;
export type ProposalVerdict = (typeof PROPOSAL_VERDICTS)[number];

/**
 * The denominator snapshot carried on `proposal.decided`.
 *
 * Required by Principle IV, not optional. FR-030's denominator moves during the
 * vote — a proposal can flip accepted→pending because somebody joined or their
 * heartbeat lease expired, with no vote cast — so the verdict is only
 * reproducible if the denominator that produced it is materialized with it.
 * `voterKeys` are `voterKey(actor)` outputs (`human:<id>` / `agent:<id>`), never
 * raw subjects assembled here.
 */
export const DenominatorSnapshotSchema = z
  .object({
    joinedHumanCount: z.number().int().min(0),
    required: z.number().int().min(0),
    humanFor: z.number().int().min(0),
    humanAgainst: z.number().int().min(0),
    voterKeys: z.array(z.string().min(1)).max(500),
  })
  .strict();
export type DenominatorSnapshot = z.infer<typeof DenominatorSnapshotSchema>;

/** `GET …/edge/proposals` — one row of the projection. */
export const ProposalViewSchema = z
  .object({
    proposalId: z.string().uuid(),
    statement: z.string(),
    subject: LineKeySchema,
    /** Display name + kind, never a raw actor id — the codebase's own
     * display-name-never-raw-id rule (`libs/vetting/src/appendix.ts`). */
    openedBy: z.object({ displayName: z.string(), kind: z.string() }).strict(),
    openedAtSeq: z.number().int(),
    state: z.enum(PROPOSAL_STATES),
    /** The live tally, so the panel can render an open proposal as open with
     * its current standing rather than as stalled. */
    tally: DenominatorSnapshotSchema,
    decidedAtSeq: z.number().int().optional(),
  })
  .strict();
export type ProposalView = z.infer<typeof ProposalViewSchema>;

// ---------------------------------------------------------------------------
// Agent Signal (data-model.md §7) — evidence, structurally excluded from quorum
// ---------------------------------------------------------------------------

/**
 * `POST …/edge/proposals/:id/signal`.
 *
 * NOT a `Corroboration`: that type is `{claimSeq, position, actor, reason?, at}`
 * with no confidence and no examined-artifacts fields, and `positionEvent`
 * emits the SAME event type for humans and agents discriminated only by
 * `actor.kind`. FR-024 requires separate record types; this is one of them.
 *
 * `confidence` is `[0,1]`, the same scale `libs/vetting`'s `PathConfidence` and
 * `libs/contracts`' agent finding payload already use — a third scale in one
 * repo is a third thing to convert.
 */
export const AgentSignalSchema = z
  .object({
    position: z.enum(DECISION_POSITIONS),
    confidence: z.number().min(0).max(1),
    /**
     * What the agent actually looked at. Bare identifiers (a resource name, a
     * log group, a commit sha), capped — this is provenance a human can check,
     * not a place to paste evidence.
     */
    examinedArtifacts: z.array(LineKeySchema).max(20),
    reason: boundedProse(VOTE_REASON_MAX, 'signal reason').optional(),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();
export type AgentSignal = z.infer<typeof AgentSignalSchema>;

// ---------------------------------------------------------------------------
// Human Vote (data-model.md §8) — the only thing that changes incident state
// ---------------------------------------------------------------------------

/**
 * Which channel a vote arrived through. On the RECORD, never on the request:
 * the server knows which surface it served, and FR-053's one-live-vote-per-human
 * rule across channels only holds if this cannot be asserted by a caller.
 */
export const VOTE_CHANNELS = ['panel', 'web', 'chat-bridge'] as const;
export type VoteChannel = (typeof VOTE_CHANNELS)[number];

/**
 * `POST …/edge/proposals/:id/vote`.
 *
 * FR-026 is enforced on the server by `ParticipantActorService
 * .assertHumanDecision()`, reused verbatim — a client-supplied `kind` must never
 * be trusted, and this schema deliberately has nowhere to put one.
 *
 * FR-028 (replace, not accumulate) falls out of `tallyPositions`'s latest-wins
 * map keyed on `voterKey`, so a second vote is a legitimate request, not a
 * duplicate to reject: `idempotencyKey` guards a RETRY of one vote, and a
 * genuinely changed mind carries a new key.
 */
export const HumanVoteSchema = z
  .object({
    position: z.enum(DECISION_POSITIONS),
    reason: boundedProse(VOTE_REASON_MAX, 'vote reason').optional(),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();
export type HumanVote = z.infer<typeof HumanVoteSchema>;

/** What a vote write returns. The verdict comes back through the mirror like
 * every other state change; this says only what happened to THIS vote —
 * including the withdraw race (spec.md:224): a vote arriving on a
 * just-withdrawn proposal is accepted into the append-only log, does not change
 * a terminal state, and the voter is told so. */
export const VoteOutcomeSchema = z
  .object({
    accepted: z.boolean(),
    /** The proposal's state as of this write. `withdrawn`/`accepted`/`rejected`
     * here means the vote landed on an already-terminal proposal. */
    proposalState: z.enum(PROPOSAL_STATES),
    /** Present when this write replaced the voter's own earlier position. */
    replacedPosition: z.enum(DECISION_POSITIONS).optional(),
    seq: z.number().int(),
  })
  .strict();
export type VoteOutcome = z.infer<typeof VoteOutcomeSchema>;

// ---------------------------------------------------------------------------
// LineClaim (data-model.md §5) — NOT `libs/vetting`'s `Claim`
// ---------------------------------------------------------------------------

/**
 * `POST …/edge/lines` — claim a line of investigation.
 *
 * Named `LineClaim`, not `Claim`, and the rename is load-bearing:
 * `libs/vetting/src/types.ts:313` already defines `Claim` as an evidentiary
 * assertion with states `staged | admitted | withdrawn`. Both would appear in
 * the same post-incident record, in the same repo, imported into the same
 * files. This is exclusive ownership of a line of work; that is an assertion
 * awaiting corroboration.
 */
export const ClaimLineSchema = z
  .object({
    lineKey: LineKeySchema,
    label: boundedProse(LINE_LABEL_MAX, 'line label'),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();
export type ClaimLine = z.infer<typeof ClaimLineSchema>;

/** `POST …/edge/lines/:id/transfer` — FR-039's explicit-confirmation handoff.
 * `toHumanActorId` is the ONE place an Edge request names another human, and it
 * names a RECIPIENT, never the actor: the server still resolves the caller from
 * the session and verifies the recipient is a participant in this incident. */
export const TransferLineSchema = z
  .object({
    toHumanActorId: z.string().uuid(),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();
export type TransferLine = z.infer<typeof TransferLineSchema>;

export const ReleaseLineSchema = z
  .object({ idempotencyKey: IdempotencyKeySchema })
  .strict();
export type ReleaseLine = z.infer<typeof ReleaseLineSchema>;

export const RULE_OUT_STATEMENT_MAX = 400;

/**
 * `POST …/edge/lines/:claimId/ruled-out` — the explicit human "this line is a
 * dead end" action (Landfall Edge T083; FR-019/FR-023, `data-model.md` §2).
 *
 * ⚠️ `statement` IS REQUIRED AND IS NOT THE `lineKey`. `FrameBrief.disproved`
 * exists so a teammate can stop re-deriving something the room already settled;
 * "cloudfront-origin-rollback: ruled out" with no reason is an assertion nobody
 * can check, and the next investigator re-derives it anyway.
 *
 * There is deliberately nowhere here to name an actor, AND NOWHERE TO NAME THE
 * LINE: the caller names a CLAIM it can see and the server reads the line off
 * it. A body that could carry its own `lineKey` could rule out a line the caller
 * never looked at.
 */
export const RuleOutLineSchema = z
  .object({
    statement: boundedProse(RULE_OUT_STATEMENT_MAX, 'rule-out statement'),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();
export type RuleOutLine = z.infer<typeof RuleOutLineSchema>;

export const LINE_CLAIM_STATES = ['held', 'released', 'transferred'] as const;
export type LineClaimState = (typeof LINE_CLAIM_STATES)[number];

/**
 * Why a claim was released.
 *
 * The two values are NOT cosmetic. A claim auto-releases when the claimant's
 * presence heartbeat lease expires (FR-029, Clarifications 2026-08-31
 * follow-up) — the same liveness signal FR-030's denominator consumes, never a
 * claim-specific TTL — and the post-incident record's `ownership` section has
 * to be able to tell "they handed it over" from "their laptop slept".
 */
export const RELEASE_REASONS = ['voluntary', 'lease-expired'] as const;
export type ReleaseReason = (typeof RELEASE_REASONS)[number];

/** The outcome of a claim attempt. FR-029: exactly one succeeds on a concurrent
 * race and BOTH parties are informed, so losing is a normal outcome carrying
 * the winner's identity, not an error. */
export const ClaimOutcomeSchema = z
  .object({
    outcome: z.enum(['claimed', 'lost']),
    lineKey: LineKeySchema,
    /** Present on `lost`: who holds it, by display name. */
    heldBy: z.object({ displayName: z.string(), kind: z.string() }).strict().optional(),
    claimId: z.string().uuid().optional(),
    seq: z.number().int(),
  })
  .strict();
export type ClaimOutcome = z.infer<typeof ClaimOutcomeSchema>;

/** One row of the line-claim projection, as the panel and the record read it. */
export const LineClaimViewSchema = z
  .object({
    claimId: z.string().uuid(),
    lineKey: LineKeySchema,
    label: z.string(),
    holder: z.object({ displayName: z.string(), kind: z.string() }).strict(),
    claimedAtSeq: z.number().int(),
    state: z.enum(LINE_CLAIM_STATES),
    releasedAtSeq: z.number().int().optional(),
    releaseReason: z.enum(RELEASE_REASONS).optional(),
    transferredTo: z.object({ displayName: z.string() }).strict().optional(),
  })
  .strict();
export type LineClaimView = z.infer<typeof LineClaimViewSchema>;
