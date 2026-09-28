// attention.ts — the PER-PARTICIPANT attention projection (feature 029/034,
// story #203 / task #250). Pure, total, clockless and deterministic: given a
// timeline and one participant, it answers "what in this room is waiting on
// *you*?" in three parts, and nothing else.
//
//   (a) votesAwaited      — staged claims awaiting this participant's position
//   (b) flaggedOwnContext — items they authored or cited that were later
//                           flagged or quarantined
//   (c) expiringClaims    — claims of theirs (authored or positioned on) nearing
//                           the freshness/decay deadline
//
// WHY IT DERIVES RATHER THAN RE-FOLDS. Every fact here comes out of the two
// shipped projections — `projectVetting` (029, the way OUT of shared context)
// and `projectClaims` (034, the way IN). This module owns no quorum rule, no
// admission rule and no decay rule of its own. That is deliberate: 034's brief
// named "promotion and quarantine drifting apart into two implementations" as
// its top risk, and a notification layer quietly recomputing "does this still
// need a vote?" would be a third. Distinctness is `voterKey`, the same primitive
// `quorum.ts` counts with — so an edge agent's attention is its own, and never
// collapses onto its owning human's.
//
// WHAT IT DELIBERATELY DOES NOT CARRY. (b) reports an item's SEQ, state and
// flag reason — never the item's content. Features 029/034 hide flagged and
// quarantined material from agent context, and #198/#247 closed the edge read
// path that leaked it; an attention feed that echoed the text back would
// re-open exactly that hole for the one reader most likely to act on it. (a)
// and (c) DO carry the claim statement for a HUMAN reader, because you cannot
// take a position on a claim you cannot read — this is the same deliberate
// vetting surface `GET …/claims` already is, and it is member-gated for the
// same reason. Statements remain UNTRUSTED DATA: display-only, never an
// instruction, exactly as they are everywhere else.
//
// AN AGENT READER IS NARROWED (2026-09-29). The admission gate keeps a staged
// claim out of every other agent's get_brief, get_updates and search until the
// room admits it, and this projection used to hand that same statement to any
// agent that asked what it owed a vote on: the bridge prepends vote requests to
// the agent's next tool result, so the gate leaked through its own voting
// channel. For a participant of kind `agent`, (a) and (c) now carry a claim
// only when the agent may already read it under `agentMayReadClaim` (the one
// rule the brief applies too: admitted, or staged by the agent's own human or
// by this agent) and it has not been quarantined. Every other claim still
// awaiting a position is reported as a COUNT with one plain sentence
// (`waitingForPeople`), never with its statement, author or seq. Human readers
// get exactly what they got before. A claim the agent's own person staged is
// readable but never asked about: the agent votes for that person, and the
// claim needs a vote from someone else.
//
// SCOPE, STATED RATHER THAN ASSUMED. A 029 item flagged by someone else, which
// this participant neither posted nor cited, is NOT reported — the ticket's
// (a)/(b) split covers claims awaiting a position and one's own context, not
// every open vote in the room. That is a real gap for a "vote on anything"
// prompt and is left visible here rather than silently filled.

import { agentMayReadClaim } from './claim-visibility';
import { projectClaims, type ProjectClaimsOptions } from './claims';
import { DEFAULT_POLICY, type QuarantinePolicy } from './policy';
import { projectVetting } from './vetting';
import {
  isAgentActor,
  voterKey,
  type ActorRef,
  type Claim,
  type ClaimClass,
  type ContextItemKind,
  type ParticipantKind,
  type Shortfall,
  type VettingEvent,
  type VettingState,
} from './types';

/** Fraction of the freshness window after which a claim counts as "nearing" its
 * deadline. 0.75 leaves a quarter of the window to actually do something about
 * it — the point of the signal is to arrive before the demotion, not with it. */
export const DEFAULT_NEARING_RATIO = 0.75;

/** A staged claim waiting on this participant's corroborate/contest. */
export interface AwaitedVote {
  claimSeq: number;
  class: ClaimClass;
  /** The assertion — untrusted data, display-only (see the module header). */
  statement: string;
  /** A display name, never a raw id (FR-024). */
  authoredBy: string;
  authorIsAgent: boolean;
  at: string;
  /** What the claim is still short of, straight from its own admission outcome. */
  shortfall?: Shortfall;
  /** Distinct participants who have already taken a position (author excluded). */
  positionsSoFar: number;
  /** Past the freshness window already. */
  stale: boolean;
  /** ms until the freshness deadline; absent when the policy has no decay.
   * Negative once the deadline has passed. */
  expiresInMs?: number;
}

/** How this participant is attached to a flagged/quarantined item. */
export type AttentionRelation = 'authored' | 'cited' | 'authored-and-cited';

/** An item this participant authored or cited that the room has since flagged. */
export interface FlaggedOwnItem {
  targetSeq: number;
  targetKind: ContextItemKind;
  /** `flagged` or `quarantined` — a restored item is a settled outcome and is
   * not reported as awaiting anything. */
  state: VettingState;
  relation: AttentionRelation;
  /** Seqs of THIS participant's claims that cite the item. Empty when the
   * relation is `authored` alone. */
  citedByClaimSeqs: number[];
  /** The flag reason carrying the current state — vetting metadata, NOT the
   * flagged item's own content. */
  reason: string;
  concur: number;
  dissent: number;
  at: string;
}

/** Why an expiring claim is this participant's concern. */
export type ExpiringRelation = 'authored' | 'corroborated' | 'contested';

/** A claim of this participant's running out of freshness. */
export interface ExpiringClaim {
  claimSeq: number;
  class: ClaimClass;
  statement: string;
  /** `staged` claims are about to lose their chance at admission; `admitted`
   * ones are about to be demoted out of shared context. */
  state: Claim['state'];
  relation: ExpiringRelation;
  evidenceAgeMs: number;
  /** ms until the deadline — `<= 0` once past it. */
  expiresInMs: number;
  stale: boolean;
  at: string;
}

export interface AttentionCounts {
  votesAwaited: number;
  flaggedOwnContext: number;
  expiringClaims: number;
  /** The single number a "votes needed (n)" badge renders. */
  total: number;
}

/**
 * Staged claims an AGENT reader is not allowed to read yet, reported as a
 * number and nothing else. They are still waiting on the room; they are just
 * not this agent's to see until a person vouches for them.
 */
export interface WaitingForPeople {
  count: number;
  /** One plain sentence a consumer can show as-is. Carries no statement,
   * name or seq. */
  text: string;
}

export interface AttentionProjection {
  /** Who this was computed for — a display name + kind, never a raw id. */
  participant: { displayName: string; kind: ParticipantKind | undefined };
  votesAwaited: AwaitedVote[];
  flaggedOwnContext: FlaggedOwnItem[];
  expiringClaims: ExpiringClaim[];
  counts: AttentionCounts;
  /** When false the room is closed, vetting is frozen, and every list is empty. */
  incidentOpen: boolean;
  /** AGENT readers only, and only when non-zero: staged claims from other
   * participants awaiting a position that this agent may not read. Not part
   * of `counts`: there is nothing here the agent can act on. Absent for every
   * human reader, whose projection is unchanged. */
  waitingForPeople?: WaitingForPeople;
}

export interface ProjectAttentionOptions {
  /** 029 quarantine policy, for the flagged/quarantined half. */
  policy?: QuarantinePolicy;
  /** 034 admission options, passed straight through to `projectClaims` — the
   * caller's real gate/policy, so attention can never disagree with the gate. */
  admission?: ProjectClaimsOptions;
  /** The injected clock. Absent ⇒ nothing is ever nearing or stale, and
   * `expiringClaims` is empty. Never read from the wall clock here. */
  now?: string;
  /** Override for {@link DEFAULT_NEARING_RATIO}. Out-of-range values fall back
   * to the default rather than disabling the signal. */
  nearingRatio?: number;
}

const EMPTY_COUNTS: AttentionCounts = { votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 };

/**
 * Project one participant's outstanding attention from the incident timeline.
 *
 * Pure and total: same events + same participant + same options ⇒ byte-identical
 * result. Unknown/legacy events are ignored by the underlying projections and
 * never throw here either.
 */
export function projectAttention(
  events: VettingEvent[],
  participant: ActorRef,
  opts?: ProjectAttentionOptions,
): AttentionProjection {
  const list = events ?? [];
  const me = voterKey(participant);
  const now = opts?.now ?? opts?.admission?.now;
  const ratio = normalizeRatio(opts?.nearingRatio);

  const vetting = projectVetting(list, { policy: opts?.policy ?? DEFAULT_POLICY });
  const claims = projectClaims(list, {
    ...(opts?.admission ?? {}),
    ...(now ? { now } : {}),
  });

  const who = { displayName: participant?.displayName ?? 'Participant', kind: participant?.kind };
  const incidentOpen = vetting.incidentOpen && claims.engagementOpen;

  // A closed room freezes vetting (the write surface refuses outright), so
  // asking someone to vote in one is noise, not a notification.
  if (!incidentOpen) {
    return {
      participant: who,
      votesAwaited: [],
      flaggedOwnContext: [],
      expiringClaims: [],
      counts: { ...EMPTY_COUNTS },
      incidentOpen: false,
    };
  }

  const freshnessMs = decayWindow(claims.policy.freshnessMs);

  // An agent reader sees a claim's words only where the gate already lets it
  // (see the module header). A human reader is never narrowed here.
  const agentReader = isAgentActor(participant);
  const admittedSeqs = new Set(claims.admittedSeqs);
  const quarantinedSeqs = new Set(vetting.quarantinedSeqs);
  const readable = (claim: Claim): boolean =>
    !agentReader || (!quarantinedSeqs.has(claim.seq) && agentMayReadClaim(claim, participant, admittedSeqs));

  // ---- (a) staged claims awaiting THIS participant's position.
  // With the gate disabled `projectClaims` admits everything (invariant 15), so
  // this list is empty — correct and honest: there is nothing to vote on.
  const votesAwaited: AwaitedVote[] = [];
  let heldForPeople = 0;
  for (const claim of claims.claims) {
    if (claim.state !== 'staged') continue; // admitted/withdrawn await nothing
    const authorKey = voterKey(claim.author);
    if (authorKey === me) continue; // never your own — self-corroboration is worth nothing
    // …and never an agent about a claim its own person staged by hand
    // (2026-09-29). The agent votes for the person who staged it, and "a
    // corroborator other than you" must mean someone other than the person.
    // Not counted in `waitingForPeople` either: nothing about it is waiting
    // on this agent, and the person already knows it is waiting.
    if (agentReader && stagedByOwnPerson(claim, participant)) continue;
    const positions = activePositions(claim, authorKey);
    if (positions.some((p) => voterKey(p.actor) === me)) continue; // already answered
    if (!readable(claim)) {
      // Counted, never described: the statement is exactly what the gate is
      // holding back from this agent.
      heldForPeople += 1;
      continue;
    }
    const expiresInMs = remainingMs(claim, freshnessMs);
    votesAwaited.push({
      claimSeq: claim.seq,
      class: claim.class,
      statement: claim.statement,
      // `projectClaims` always resolves a name, but `ActorRef.displayName` is
      // optional — fall back to the same role label its resolver uses, never to
      // a raw id.
      authoredBy: claim.author.displayName || 'Participant',
      authorIsAgent: isAgentActor(claim.author),
      at: claim.at,
      ...(claim.outcome?.shortfall ? { shortfall: claim.outcome.shortfall } : {}),
      positionsSoFar: positions.length,
      stale: claim.stale === true || (expiresInMs !== undefined && expiresInMs <= 0),
      ...(expiresInMs !== undefined ? { expiresInMs } : {}),
    });
  }

  // ---- (b) items this participant authored or cited that were later flagged.
  // "Cited" = a claim THEY staged carries the item's seq in its provenance.
  const citedByMine = new Map<number, number[]>();
  for (const claim of claims.claims) {
    if (voterKey(claim.author) !== me) continue;
    for (const ref of claim.provenance) {
      if (typeof ref.sourceSeq !== 'number' || !Number.isFinite(ref.sourceSeq)) continue;
      const seqs = citedByMine.get(ref.sourceSeq) ?? [];
      if (!seqs.includes(claim.seq)) seqs.push(claim.seq);
      citedByMine.set(ref.sourceSeq, seqs);
    }
  }

  const flaggedOwnContext: FlaggedOwnItem[] = [];
  for (const item of vetting.items) {
    if (item.state !== 'flagged' && item.state !== 'quarantined') continue;
    const authored = voterKey(item.poster) === me;
    const cited = citedByMine.get(item.targetSeq) ?? [];
    if (!authored && !cited.length) continue;
    flaggedOwnContext.push({
      targetSeq: item.targetSeq,
      targetKind: item.targetKind,
      state: item.state,
      relation: authored && cited.length ? 'authored-and-cited' : authored ? 'authored' : 'cited',
      citedByClaimSeqs: [...cited].sort((a, b) => a - b),
      reason: item.rejectionReason ?? latestFlagReason(item.flags),
      concur: item.tally.concur,
      dissent: item.tally.dissent,
      at: lastDecisionAt(item),
    });
  }

  // ---- (c) claims of this participant's nearing the freshness deadline.
  const expiringClaims: ExpiringClaim[] = [];
  if (freshnessMs !== undefined && now) {
    for (const claim of claims.claims) {
      if (claim.state === 'withdrawn') continue;
      const relation = expiringRelation(claim, me);
      if (!relation) continue;
      // An agent that took a position on a claim it may not read (before this
      // narrowing existed, or by seq alone) is still not handed its words.
      if (!readable(claim)) continue;
      const expiresInMs = remainingMs(claim, freshnessMs);
      if (expiresInMs === undefined) continue;
      // Nearing = past `ratio` of the window. Already-expired claims stay in the
      // list: they are the ones most in need of someone doing something.
      if (expiresInMs > freshnessMs * (1 - ratio)) continue;
      expiringClaims.push({
        claimSeq: claim.seq,
        class: claim.class,
        statement: claim.statement,
        state: claim.state,
        relation,
        evidenceAgeMs: claim.evidenceAgeMs ?? freshnessMs - expiresInMs,
        expiresInMs,
        stale: expiresInMs <= 0,
        at: claim.at,
      });
    }
  }

  votesAwaited.sort(byUrgencyThenSeq((v) => [v.expiresInMs, v.claimSeq]));
  expiringClaims.sort(byUrgencyThenSeq((e) => [e.expiresInMs, e.claimSeq]));
  flaggedOwnContext.sort((a, b) => a.targetSeq - b.targetSeq);

  const counts: AttentionCounts = {
    votesAwaited: votesAwaited.length,
    flaggedOwnContext: flaggedOwnContext.length,
    expiringClaims: expiringClaims.length,
    total: votesAwaited.length + flaggedOwnContext.length + expiringClaims.length,
  };

  return {
    participant: who,
    votesAwaited,
    flaggedOwnContext,
    expiringClaims,
    counts,
    incidentOpen: true,
    ...(heldForPeople > 0 ? { waitingForPeople: { count: heldForPeople, text: waitingForPeopleText(heldForPeople) } } : {}),
  };
}

/**
 * The sentence an agent reads in place of the claims it may not see. Plain
 * words, no statement, no name, no seq: it says that people are deciding, and
 * nothing about what.
 */
export function waitingForPeopleText(count: number): string {
  return count === 1
    ? "1 finding from a teammate is waiting for a person's vote"
    : `${count} findings from teammates are waiting for a person's vote`;
}

// ---- internals -------------------------------------------------------------

/** True when a person staged `claim` by hand and `agent` acts for that
 * person. */
function stagedByOwnPerson(claim: Claim, agent: ActorRef): boolean {
  const human = agent?.humanActorId ?? '';
  return Boolean(human && claim.author && !isAgentActor(claim.author) && claim.author.humanActorId === human);
}

/** The claim's active positions with the author's own excluded — the same set
 * `decideAdmission` counts (invariant 8). */
function activePositions(claim: Claim, authorKey: string) {
  return (claim.positions ?? []).filter((p) => p?.actor && voterKey(p.actor) !== authorKey);
}

/** ms left before the freshness deadline; `undefined` when there is no decay
 * window or the projection could not date the claim's evidence. */
function remainingMs(claim: Claim, freshnessMs: number | undefined): number | undefined {
  if (freshnessMs === undefined || claim.evidenceAgeMs === undefined) return undefined;
  return freshnessMs - claim.evidenceAgeMs;
}

/** A finite, positive decay window, or `undefined` for "no decay". */
function decayWindow(freshnessMs: number | null): number | undefined {
  if (freshnessMs === null || !Number.isFinite(freshnessMs) || freshnessMs <= 0) return undefined;
  return freshnessMs;
}

/** Why (if at all) an expiring claim is this participant's concern. Authorship
 * wins over a position — it is their claim that is about to lapse. */
function expiringRelation(claim: Claim, me: string): ExpiringRelation | undefined {
  if (voterKey(claim.author) === me) return 'authored';
  const mine = (claim.positions ?? []).find((p) => p?.actor && voterKey(p.actor) === me);
  if (!mine) return undefined;
  // Feature 20260904-095747 (D8): a claim you only CONTESTED lapsing is not
  // something waiting on you — you already said no. Only what you authored or
  // corroborated can lose its place in a way that is yours to act on.
  if (mine.position === 'contest') return undefined;
  return 'corroborated';
}

function normalizeRatio(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0 || raw > 1) return DEFAULT_NEARING_RATIO;
  return raw;
}

function latestFlagReason(flags: ReadonlyArray<{ reason: string }>): string {
  for (let i = flags.length - 1; i >= 0; i--) if (flags[i]?.reason) return flags[i].reason;
  return '';
}

/** When the item last transitioned — the timestamp a reader wants to see, with
 * the first flag as the fallback for an item that has not moved since. */
function lastDecisionAt(item: { history: ReadonlyArray<{ at: string }>; flags: ReadonlyArray<{ at: string }> }): string {
  const last = item.history[item.history.length - 1]?.at;
  if (last) return last;
  return item.flags[item.flags.length - 1]?.at ?? '';
}

/** Soonest deadline first; claims with no deadline last; seq breaks every tie so
 * the ordering is total and replay-stable. */
function byUrgencyThenSeq<T>(key: (item: T) => [number | undefined, number]) {
  return (a: T, b: T): number => {
    const [ax, aseq] = key(a);
    const [bx, bseq] = key(b);
    const av = ax ?? Number.POSITIVE_INFINITY;
    const bv = bx ?? Number.POSITIVE_INFINITY;
    if (av !== bv) return av - bv;
    return aseq - bseq;
  };
}
