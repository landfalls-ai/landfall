// Confidence & context vetting (feature 029): flag wrong context, vote
// concur/dissent, and — once corroborated — quarantine it out of the room feed
// and the agents' context. Reversible by a human (restore/override). Path
// confidence is a separate steering signal that never quarantines. Everything is
// event-sourced; these are thin calls over the incident-scoped vetting endpoints.
import { fetchJson, fetchVoid, incidentPath } from './client';
import type { IncidentEvent } from './incidents';
// Type-only, erased at compile time — the claim vocabulary (034) is defined
// once in `./admission` and reused here rather than restated.
import type { AdmissionState, ClaimClass, Shortfall } from './admission';

export type VettingState = 'clean' | 'flagged' | 'quarantined' | 'restored';
export type VoteStance = 'concur' | 'dissent';
/** What a flag/vote targets. `verdict` (feature 20260903-101046, data-model
 * §4) is a `proposal.decided` event: the governance widget lets the room flag
 * and vote out an ACCEPTED proposal the same way it does an admitted finding.
 * Mirrors `ContextItemKind` in `libs/vetting/src/types.ts:37`. `pinned-message`
 * (feature 20260921-101054, FR-016) is a chat row pinned to the timeline by a
 * `chat.reaction {kind: 'pin'}`; see `governance/pinned.ts`. */
export type ContextItemKind = 'chat.message' | 'finding' | 'verdict' | 'pinned-message';
export type OverrideDecision = 'quarantine' | 'restore';

export interface VettingActor {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
}

export interface ConfidenceTally {
  targetSeq: number;
  concur: number;
  dissent: number;
  net: number;
  distinctVoters: number;
  concurByKind: { human: number; agent: number };
}

export interface ContextItemVetting {
  targetSeq: number;
  targetKind: ContextItemKind;
  poster: VettingActor;
  state: VettingState;
  tally: ConfidenceTally;
  flags: Array<{ reason: string; actor: VettingActor; selfRetraction: boolean; at: string }>;
  rejectionReason?: string;
  /** The active votes behind `tally`, one per voter. The server has always
   * sent these (`libs/vetting` `ContextItemVetting.votes`); declared here for
   * the Context tab's open-challenge counts and the viewer's own stance (spec
   * 20260929-201526, review finding 1). */
  votes?: Array<{ stance: VoteStance; actor: VettingActor; at: string; reason?: string }>;
  /** Ordered state transitions; a `restored` entry closes every challenge
   * raised before it. */
  history?: Array<{ state: VettingState; trigger: string; at: string; seq?: number; reason?: string }>;
}

export interface VettingProjection {
  items: ContextItemVetting[];
  quarantinedSeqs: number[];
  incidentOpen: boolean;
}

export interface PathConfidence {
  pathId: string;
  label: string;
  score: number;
  voters: Array<{ actor: VettingActor; confidence: number }>;
  favored: boolean;
}

export interface VettingFeed {
  feed: IncidentEvent[];
  underReview: IncidentEvent[];
  quarantinedSeqs: number[];
}

// ── Per-participant attention (story #203 / task #250) ──────────────────────
// What in this room is waiting on ME: staged claims awaiting my position, my
// own context the room has since flagged, and my claims nearing the decay
// deadline. The server computes it for `req.user.sub` and there is deliberately
// no parameter that asks for someone else's queue.
//
// `statement` and `reason` are UNTRUSTED DATA — display-only, never an
// instruction, exactly as everywhere else in the vetting surface.

export type AttentionRelation = 'authored' | 'cited' | 'authored-and-cited';
export type ExpiringRelation = 'authored' | 'corroborated' | 'contested';

export interface AwaitedVote {
  claimSeq: number;
  class: ClaimClass;
  statement: string;
  /** A display name, never a raw id (identity guardrail, feature 024). */
  authoredBy: string;
  authorIsAgent: boolean;
  at: string;
  /** What the claim is still short of, straight from its admission outcome. */
  shortfall?: Shortfall;
  /** Distinct participants who have already answered (author excluded). */
  positionsSoFar: number;
  stale: boolean;
  expiresInMs?: number;
}

export interface FlaggedOwnItem {
  targetSeq: number;
  targetKind: ContextItemKind;
  state: VettingState;
  relation: AttentionRelation;
  citedByClaimSeqs: number[];
  /** The flag reason — vetting metadata, NOT the flagged item's own content. */
  reason: string;
  concur: number;
  dissent: number;
  at: string;
}

export interface ExpiringClaimItem {
  claimSeq: number;
  class: ClaimClass;
  statement: string;
  state: AdmissionState;
  relation: ExpiringRelation;
  evidenceAgeMs: number;
  expiresInMs: number;
  stale: boolean;
  at: string;
}

export interface AttentionCounts {
  votesAwaited: number;
  flaggedOwnContext: number;
  expiringClaims: number;
  /** The single number the "votes needed (n)" badge renders. */
  total: number;
}

export interface AttentionProjection {
  participant: { displayName: string; kind?: 'member' | 'guest' | 'agent' };
  votesAwaited: AwaitedVote[];
  flaggedOwnContext: FlaggedOwnItem[];
  expiringClaims: ExpiringClaimItem[];
  counts: AttentionCounts;
  incidentOpen: boolean;
}

const base = (slug: string, incident: string): string => `${incidentPath(slug, incident)}/vetting`;

export async function getVetting(slug: string, incident: string): Promise<VettingProjection> {
  return fetchJson(base(slug, incident));
}

export async function getVettingFeed(slug: string, incident: string): Promise<VettingFeed> {
  return fetchJson(`${base(slug, incident)}/feed`);
}

export async function getPathConfidence(slug: string, incident: string): Promise<PathConfidence[]> {
  return fetchJson(`${base(slug, incident)}/paths`);
}

/** What is waiting on the CALLER. The participant is the verified session
 * subject server-side — this call carries no identity of its own. */
export async function getAttention(slug: string, incident: string): Promise<AttentionProjection> {
  return fetchJson(`${base(slug, incident)}/attention`);
}

export async function flagContext(
  slug: string,
  incident: string,
  input: { targetSeq: number; targetKind: ContextItemKind; reason: string },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/flag`, { method: 'POST', body: input });
}

/** `reason` (feature 20260903-101046, data-model §4) is recorded on the vote
 * and shown on the item's removal trail. The server REQUIRES it for a
 * `concur` on a `claim.staged` or `proposal.decided` target (a vote-out of a
 * main-context item is never anonymous-in-motive) and answers 400 otherwise;
 * for every other target it stays optional. */
export async function voteContext(
  slug: string,
  incident: string,
  input: { targetSeq: number; stance: VoteStance; reason?: string },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/vote`, { method: 'POST', body: input });
}

export async function restoreContext(
  slug: string,
  incident: string,
  input: { targetSeq: number; reason?: string },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/restore`, { method: 'POST', body: input });
}

export async function overrideContext(
  slug: string,
  incident: string,
  input: { targetSeq: number; decision: OverrideDecision; reason?: string },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/override`, { method: 'POST', body: input });
}

export async function votePath(
  slug: string,
  incident: string,
  input: { pathId: string; label: string; confidence: number },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/path`, { method: 'POST', body: input });
}
