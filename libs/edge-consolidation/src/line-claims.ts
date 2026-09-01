// line-claims.ts — the `line.*` event family and its PURE fold (Landfall Edge
// T051/T052/T220; `data-model.md` §5).
//
// A LineClaim is EXCLUSIVE OWNERSHIP OF A LINE OF INVESTIGATION: "I am the one
// chasing the CloudFront origin rollback; nobody else needs to." It exists so an
// investigator joining at minute forty can see who owns what instead of
// duplicating forty minutes of somebody else's work (FR-007, US1 AS5).
//
// ⚠️ IT IS NAMED `LineClaim` AND NOT `Claim`, AND THAT IS SETTLED
// (`data-model.md`'s "Naming decision made here"). `libs/vetting/src/types.ts:313`
// already defines `Claim` as an EVIDENTIARY ASSERTION with states
// `staged | admitted | withdrawn`. Both appear in the same post-incident record,
// in the same repo, imported into the same files. They differ in every respect
// that matters: a different subject (a line of WORK, not an assertion), a
// different exclusivity (one holder, not a tally), a different lifecycle
// (releasable and transferable, not sticky-once-admitted) and a different
// consequence. `libs/vetting`'s `Claim` is left untouched, and the word "claim"
// in user-facing copy means THIS one.
//
// ⚠️ IT IS ALSO NOT `projectActivitySummary`'s "doing" STRING
// (`projections.ts:95`). That is the closest existing thing and it is not close
// enough: it is advisory, non-exclusive, unarbitrated and not retained.
//
// ⚠️ WHY THIS FOLD LIVES IN A LIB RATHER THAN IN core-api. It has TWO consumers
// that must not disagree: `LineClaimsService` (which arbitrates, and needs to
// know the current holder to decide a race) and the Edge panel (which renders
// "who owns which line" from the local mirror while possibly offline). A second
// implementation on the panel would be a second answer to "who holds this line",
// and the whole point of arbitration is that there is one. This is the same
// reasoning `projectPresence` is already here for.
//
// AN AGENT CANNOT HOLD A LINE (`data-model.md` §5: "holder: ActorRef (human
// only)"). The fold does not enforce that — the WRITE path does, because that is
// where identity is verified — but it is stated here so a reader of this file
// does not conclude the absence of a check means the absence of a rule.

import type { EdgeTimelineEvent, ParticipantKind } from './types';

/** The event family. One declaration, so core-api's appends and the Edge
 * mirror's fold cannot drift by a string literal. */
export const LINE_EVENT_TYPES = {
  claimed: 'line.claimed',
  released: 'line.released',
  transferred: 'line.transferred',
  /**
   * ⚠️ THE EVENT THIS CODEBASE DID NOT HAVE (Landfall Edge T083;
   * `data-model.md` §2, `contracts/control-plane.md` §9 gap 2).
   *
   * `libs/context-frame/src/brief.ts` recorded the gap honestly: *no event here
   * means "this claim was actively disproven"*, so `FrameBrief.disproved` was
   * always `[]`, and a withdrawn claim — a different fact — was deliberately not
   * smuggled in to fill it. Two things were inert because of that absence:
   * FR-019's `own-line-ruled-out` interrupt trigger, and ALL of FR-023's
   * exclusionary-first ordering, which needs something exclusionary to prefer.
   *
   * ⚠️ RULING OUT A LINE IS NOT RELEASING IT, and the separation is deliberate.
   * "This line is a dead end" is a statement about the INVESTIGATION; "I am no
   * longer working it" is a statement about OWNERSHIP. Auto-releasing on a
   * rule-out would be a SECOND thing that terminates a claim, and this file's
   * header is explicit that a second mechanism able to disagree with the
   * heartbeat lease is a stuck-claim bug and a quorum bug at the same time. The
   * holder is INTERRUPTED (FR-019) and decides what to do; the permanent record
   * keeps the two facts apart.
   */
  ruledOut: 'line.ruled_out',
} as const;

export type LineEventType = (typeof LINE_EVENT_TYPES)[keyof typeof LINE_EVENT_TYPES];

export const LINE_CLAIM_STATES = ['held', 'released', 'transferred'] as const;
export type LineClaimState = (typeof LINE_CLAIM_STATES)[number];

/**
 * Why a claim ended.
 *
 * ⚠️ THE TWO VALUES ARE NOT COSMETIC. A claim auto-releases when the claimant's
 * presence heartbeat lease expires (FR-029, Clarifications 2026-08-31
 * follow-up) — the SAME liveness signal FR-030's quorum denominator consumes,
 * never a claim-specific TTL — and the post-incident record's `ownership`
 * section has to be able to tell "they handed it over" from "their laptop
 * slept". Without this field those are the same event.
 */
export const RELEASE_REASONS = ['voluntary', 'lease-expired'] as const;
export type ReleaseReason = (typeof RELEASE_REASONS)[number];

/** One line claim, as every reader sees it. */
export interface LineClaimEntry {
  claimId: string;
  lineKey: string;
  label: string;
  holder: { humanActorId: string; displayName: string; kind: ParticipantKind };
  claimedAtSeq: number;
  state: LineClaimState;
  releasedAtSeq?: number;
  releaseReason?: ReleaseReason;
  transferredTo?: { humanActorId: string; displayName: string };
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value ? value : fallback;
}

/**
 * Fold the timeline into every line claim it contains, in claim order.
 *
 * ⚠️ ORDERED AND RESOLVED BY `seq`, NEVER BY `occurredAt` (Appendix A7). Two
 * events in the same second — a release and a re-claim of the same line, which
 * is exactly what a fast hand-off looks like — resolve by sequence. Wall clocks
 * on six laptops and one control plane do not agree, and `projectPresence`'s own
 * `ts()` helper is deliberately NOT reused here for that reason: presence is
 * about recency and can tolerate skew, ownership is about order and cannot.
 *
 * A `line.released` or `line.transferred` for a claim this fold has not seen is
 * IGNORED rather than synthesized. The alternative — inventing a `held` claim so
 * the release has something to apply to — would put a claim on the record that
 * nobody ever made.
 */
export function projectLineClaims(events: readonly EdgeTimelineEvent[]): LineClaimEntry[] {
  const byId = new Map<string, LineClaimEntry>();

  const ordered = [...events]
    .filter((e) => e.type === LINE_EVENT_TYPES.claimed || e.type === LINE_EVENT_TYPES.released || e.type === LINE_EVENT_TYPES.transferred)
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

  for (const event of ordered) {
    const p = event.payload ?? {};
    const claimId = str(p.claimId);
    if (!claimId) continue;
    const seq = typeof event.seq === 'number' ? event.seq : -1;

    if (event.type === LINE_EVENT_TYPES.claimed) {
      const lineKey = str(p.lineKey);
      if (!lineKey) continue;
      // Latest-wins on a repeated id would be wrong here: a `claimId` is minted
      // per claim, so a second `line.claimed` with the same id is a replay, and
      // a replay must not reopen a claim that has since been released.
      if (byId.has(claimId)) continue;
      byId.set(claimId, {
        claimId,
        lineKey,
        label: str(p.label, lineKey),
        holder: {
          humanActorId: str(p.humanActorId),
          displayName: str(p.displayName, 'Participant'),
          kind: (p.kind as ParticipantKind | undefined) ?? 'member',
        },
        claimedAtSeq: seq,
        state: 'held',
      });
      continue;
    }

    const claim = byId.get(claimId);
    if (!claim) continue;
    // A terminal claim stays terminal. A duplicate release — a lease that
    // expires twice, or an expiry racing a voluntary release (T220's
    // re-entrancy requirement) — must not rewrite the reason of the release
    // that actually happened.
    if (claim.state !== 'held') continue;

    if (event.type === LINE_EVENT_TYPES.released) {
      claim.state = 'released';
      claim.releasedAtSeq = seq;
      claim.releaseReason = p.reason === 'lease-expired' ? 'lease-expired' : 'voluntary';
    } else {
      claim.state = 'transferred';
      claim.releasedAtSeq = seq;
      claim.transferredTo = {
        humanActorId: str(p.toHumanActorId),
        displayName: str(p.toDisplayName, 'Participant'),
      };
    }
  }

  return [...byId.values()].sort((a, b) => a.claimedAtSeq - b.claimedAtSeq);
}

/**
 * The lines currently HELD, keyed by `lineKey`.
 *
 * This is FR-029's arbitration primitive: a claim attempt succeeds only if this
 * map has no entry for the line. Returning the whole entry rather than a boolean
 * is what lets the loser be told WHO holds it — "both parties are informed" is
 * half of the requirement, and a boolean cannot carry it.
 */
export function heldLines(events: readonly EdgeTimelineEvent[]): Map<string, LineClaimEntry> {
  const held = new Map<string, LineClaimEntry>();
  for (const claim of projectLineClaims(events)) {
    if (claim.state === 'held') held.set(claim.lineKey, claim);
  }
  return held;
}

/** Every line a given human currently holds. T220's input: on one lease-expiry
 * transition, release exactly these. */
export function linesHeldBy(
  events: readonly EdgeTimelineEvent[],
  humanActorId: string,
): LineClaimEntry[] {
  return projectLineClaims(events).filter(
    (c) => c.state === 'held' && c.holder.humanActorId === humanActorId,
  );
}

// ---------------------------------------------------------------------------
// line.ruled_out — T083
// ---------------------------------------------------------------------------

/**
 * How a line came to be ruled out.
 *
 * `human` is the explicit "this is a dead end" action a person takes on a line
 * they can see (T083). `proposal-rejected` is the derived emitter Phase 6's T102
 * adds, from a `proposal.decided` whose verdict was `rejected`. They are kept
 * apart for the same reason `RELEASE_REASONS` are: the post-incident record has
 * to be able to say whether a person concluded it or a vote did.
 */
export const RULE_OUT_BASES = ['human', 'proposal-rejected'] as const;
export type RuleOutBasis = (typeof RULE_OUT_BASES)[number];

/** One line the room has actively disproven. */
export interface RuledOutLine {
  seq: number;
  lineKey: string;
  /** The claim this rule-out was recorded against, when it was recorded against
   * one. A `proposal-rejected` rule-out may name a line nobody ever claimed. */
  claimId?: string;
  /** What was ruled out, in words a reader can check — NOT the bare `lineKey`. */
  statement: string;
  /** DISPLAY NAME, never a raw actor id (`libs/vetting/src/appendix.ts`'s rule,
   * and the reason the name is stamped onto the payload at write time). */
  by: string;
  basis: RuleOutBasis;
  ruledOutAt?: string;
}

/**
 * Fold the timeline into every line it has ruled out, ordered by `seq`.
 *
 * FIRST-WINS on a repeated `lineKey`, unlike the latest-wins folds elsewhere in
 * this file. Being ruled out is not a state a line moves in and out of: the
 * moment it was disproven is the fact worth keeping, and a second rule-out of
 * the same line — a replay, or two people concluding the same thing — must not
 * rewrite when the room learned it.
 */
export function projectRuledOutLines(events: readonly EdgeTimelineEvent[]): RuledOutLine[] {
  const byLine = new Map<string, RuledOutLine>();

  const ordered = [...events]
    .filter((e) => e.type === LINE_EVENT_TYPES.ruledOut)
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

  for (const event of ordered) {
    const p = event.payload ?? {};
    const lineKey = str(p.lineKey);
    if (!lineKey || byLine.has(lineKey)) continue;
    const claimId = str(p.claimId);
    const basis: RuleOutBasis = p.basis === 'proposal-rejected' ? 'proposal-rejected' : 'human';
    byLine.set(lineKey, {
      seq: typeof event.seq === 'number' ? event.seq : -1,
      lineKey,
      ...(claimId ? { claimId } : {}),
      statement: str(p.statement, lineKey),
      by: str(p.displayName, 'Participant'),
      basis,
      ...(str(p.at) ? { ruledOutAt: str(p.at) } : {}),
    });
  }

  return [...byLine.values()].sort((a, b) => a.seq - b.seq);
}

/** The set of `lineKey`s the room has ruled out. FR-019's `own-line-ruled-out`
 * trigger intersects this with what a participant HOLDS; FR-023 reads it to
 * know an entry is exclusionary rather than speculative. */
export function ruledOutLineKeys(events: readonly EdgeTimelineEvent[]): Set<string> {
  return new Set(projectRuledOutLines(events).map((r) => r.lineKey));
}
