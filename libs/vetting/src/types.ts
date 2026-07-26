// types.ts — the confidence & context-vetting model (feature 029). Everything
// here is a pure PROJECTION of the incident event timeline — no new tables, only
// new event *types* appended to the existing timeline. Attribution reuses
// `ActorRef` from @landfall/edge-consolidation (feature 006/024) so every flag,
// vote, and decision carries a resolved displayName/kind — never a raw id.
// Provenance reuses the dual-track `ProvenanceRef` shape (feature 027).
//
// Two safety rules shape the whole model:
//   (1) a vote only changes an item's VISIBILITY + agent-INGESTION — it never
//       turns context into an instruction an agent must obey (context stays
//       untrusted data regardless of votes); and
//   (2) quarantine is HIDE-NOT-DELETE and reversible — the referenced timeline
//       event is never mutated, and a human can always restore/override.

import type { ActorRef, ParticipantKind } from '@landfall/edge-consolidation';

export type { ActorRef, ParticipantKind } from '@landfall/edge-consolidation';

/** Lifecycle of a flagged context item. */
export type VettingState = 'clean' | 'flagged' | 'quarantined' | 'restored';

/** A vote on a flagged item: `concur` = "this is wrong"; `dissent` = "this is valid". */
export type VoteStance = 'concur' | 'dissent';

/** A human override — beats the tally in either direction. */
export type OverrideDecision = 'quarantine' | 'restore';

/** The flaggable timeline event kinds (chat messages + findings only — telemetry
 * query results are re-derivable data and are out of scope for flagging). */
export type ContextItemKind = 'chat.message' | 'finding';

/** Why an item transitioned state (audit). */
export type QuarantineTrigger = 'tally' | 'self-retraction' | 'human-override' | 'restore';

/** A single supporting citation for a flag/vote (untrusted data, never executed). */
export interface ProvenanceRef {
  sourceType: 'finding' | 'hypothesis' | 'telemetry';
  /** Timeline seq of the supporting/flagged event, when applicable. */
  sourceSeq?: number;
  /** Short verbatim snippet — display-only, treated as data. */
  quote: string;
}

/** A minimal timeline event shape the projections read (subset of TimelineEventDto). */
export interface VettingEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  actorId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

/** The value a builder produces — ready to append to the incident timeline. */
export interface BuiltEvent {
  type: string;
  payload: Record<string, unknown>;
}

/** An attributed assertion that a context item is wrong/misleading. */
export interface Flag {
  targetSeq: number;
  targetKind: ContextItemKind;
  /** Short human/agent-supplied reason — untrusted data. */
  reason: string;
  actor: ActorRef;
  /** True when the flagger is the original poster (FR-014 self-retraction). */
  selfRetraction: boolean;
  at: string;
}

/** An attributed concur/dissent vote — one active vote per (voter,target). */
export interface Vote {
  targetSeq: number;
  stance: VoteStance;
  actor: ActorRef;
  at: string;
}

/** The aggregated, attributed vote signal for a flagged item (derived). */
export interface ConfidenceTally {
  targetSeq: number;
  /** Distinct concurring voters ("this is wrong"). */
  concur: number;
  /** Distinct dissenting voters ("this is valid"). */
  dissent: number;
  /** `concur - dissent`. */
  net: number;
  /** Total distinct voters. */
  distinctVoters: number;
  /** Concurring voters split by kind — the corroboration rule requires ≥1 human
   * so an agent (or agents) alone can never satisfy the distinct-voter minimum. */
  concurByKind: { human: number; agent: number };
}

/** A derived-or-overridden state transition (audit). */
export interface QuarantineDecision {
  targetSeq: number;
  state: VettingState;
  trigger: QuarantineTrigger;
  /** Present for override/restore (the human who decided). */
  decidedBy?: ActorRef;
  /** The tally at decision time (for the `tally` trigger). */
  tallySnapshot?: ConfidenceTally;
  at: string;
  /** Timeline seq of the deciding event (for ordering/history). */
  seq?: number;
}

/** The per-item projection result. */
export interface ContextItemVetting {
  targetSeq: number;
  targetKind: ContextItemKind;
  /** Who originally posted the item (resolved from the referenced event). */
  poster: ActorRef;
  /** Current state (latest-decision-wins). */
  state: VettingState;
  tally: ConfidenceTally;
  /** All flags on the item (attributed). */
  flags: Flag[];
  /** Ordered state transitions (audit). */
  history: QuarantineDecision[];
  /** The flag reason that carried the quarantine, if any. */
  rejectionReason?: string;
}

/** The `projectVetting` result. */
export interface VettingProjection {
  /** Every flagged item, at its current state. */
  items: ContextItemVetting[];
  /** THE exclusion set consumed by the agent-context filter + feed filter. */
  quarantinedSeqs: number[];
  /** When false, vetting is frozen (incident closed) — only the summary is produced. */
  incidentOpen: boolean;
}

/** Attributed per-path confidence tally (US3 — separate from quarantine). */
export interface PathConfidence {
  pathId: string;
  label: string;
  /** Aggregated confidence in `[0,1]`. */
  score: number;
  voters: { actor: ActorRef; confidence: number }[];
  /** True for the top-ranked path. */
  favored: boolean;
}

/** One entry in the end-of-incident wrong-context summary. */
export interface WrongContextSummaryEntry {
  targetSeq: number;
  /** Short description/quote of the flagged context. */
  what: string;
  /** Poster displayName — never a raw id. */
  postedBy: string;
  outcome: 'quarantined' | 'restored' | 'contested';
  /** e.g. "3 concur / 1 dissent". */
  voteOutcome: string;
  rejectionReason: string;
  /** True if it was quarantined then restored (honest about reversals). */
  contested: boolean;
}

/** The wrong-context section folded into the postmortem (mirrors `voice?`). */
export interface WrongContextSection {
  entries: WrongContextSummaryEntry[];
  /** States "No context was flagged." when `entries` is empty (FR-016). */
  note?: string;
}

// ---- builder inputs ----

export interface FlagInput {
  targetSeq: number;
  targetKind: ContextItemKind;
  reason: string;
  selfRetraction?: boolean;
  actor: ActorRef;
}

export interface VoteInput {
  targetSeq: number;
  stance: VoteStance;
  actor: ActorRef;
}

export interface QuarantineInput {
  targetSeq: number;
  trigger: QuarantineTrigger;
  rejectionReason?: string;
  tallySnapshot?: ConfidenceTally;
  actor?: ActorRef;
}

export interface RestoreInput {
  targetSeq: number;
  reason?: string;
  actor: ActorRef;
}

export interface OverrideInput {
  targetSeq: number;
  decision: OverrideDecision;
  reason?: string;
  actor: ActorRef;
}

export interface PathVoteInput {
  pathId: string;
  label: string;
  /** Confidence in `[0,1]`. */
  confidence: number;
  actor: ActorRef;
}

/** Resolve a stable voter key from an actor. Humans key on the verified
 * humanActorId; agents key on the server-issued agentInstanceId. This is what
 * enforces one-active-vote-per-voter and distinct-voter counting. */
export function voterKey(actor: ActorRef): string {
  const human = actor.humanActorId || '';
  const agent = actor.agentInstanceId || '';
  if (actor.kind === 'agent') return `agent:${agent || human || actor.displayName || 'unknown'}`;
  return `human:${human || agent || actor.displayName || 'unknown'}`;
}

/** Is this actor an agent (vs. a human member/guest)? Drives the corroboration rule. */
export function isAgentActor(actor: ActorRef): boolean {
  return actor.kind === 'agent';
}

/** Convenience: the participant kinds treated as "human" for corroboration. */
export function isHumanKind(kind: ParticipantKind | undefined): boolean {
  return kind === 'member' || kind === 'guest';
}
