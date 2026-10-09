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

import type { ActorRef, ParticipantKind, ValidityWindow } from '@landfall/edge-consolidation';

export type { ActorRef, ParticipantKind } from '@landfall/edge-consolidation';
// Landfall Edge T184/T185: FR-006's window type, re-exported here so a consumer
// of a widened section has ONE import, the same way `ActorRef` is re-exported
// above. The type itself is owned by @landfall/edge-consolidation.
export type { ValidityWindow } from '@landfall/edge-consolidation';

/** Lifecycle of a flagged context item. */
export type VettingState = 'clean' | 'flagged' | 'quarantined' | 'restored';

/** A vote on a flagged item: `concur` = "this is wrong"; `dissent` = "this is valid". */
export type VoteStance = 'concur' | 'dissent';

/** A human override — beats the tally in either direction. */
export type OverrideDecision = 'quarantine' | 'restore';

/** The flaggable timeline event kinds (chat messages + findings only — telemetry
 * query results are re-derivable data and are out of scope for flagging). */
/** `verdict` (Main-Context Governance) is an accepted proposal's
 * `proposal.decided` event: the second thing that can be IN the main context
 * and therefore the second thing that can be voted OUT of it. */
/** `pinned-message` (feature 20260921-101054, FR-016 / research R15) is a chat
 * row a member pinned to the timeline with a `chat.reaction {kind: 'pin'}`:
 * it becomes a Context-tab lifecycle entry. Additive; nothing folds a
 * flag/vote over it yet — the pin itself is undone by `remove: true`. */
export type ContextItemKind = 'chat.message' | 'finding' | 'verdict' | 'pinned-message';

/** Why an item transitioned state (audit). */
export type QuarantineTrigger = 'tally' | 'self-retraction' | 'human-override' | 'restore';

/** A single supporting citation for a flag/vote/claim (untrusted data, never
 * executed). Feature 034 widened the source union additively so an agent can
 * carry the LOWER-confidence provenance of a chat assertion / artifact / another
 * claim into a claim it stages itself (FR-018) — it may never launder such
 * material into shared context by citation alone. */
export interface ProvenanceRef {
  sourceType: 'finding' | 'hypothesis' | 'telemetry' | 'chat' | 'artifact' | 'claim';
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
  /** Main-Context Governance FR-019: WHY. Required by the service when a
   * `concur` vote would remove a main-context item; optional elsewhere.
   * Untrusted display data. */
  reason?: string;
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
  /** The person's stated reason, for a restore or an override (spec
   * 20260929-201526, FR-010: the story says who restored an item and why). */
  reason?: string;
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
  /**
   * The ACTIVE votes behind {@link tally}, one per distinct voter
   * (`voterKey`), each carrying its full `ActorRef`.
   *
   * ⚠️ ADDED FOR FR-050 (Landfall Edge T185), AND IT IS A RESTORATION RATHER
   * THAN AN ADDITION. `projectVetting` has always held these in its accumulator
   * and then THROWN THEM AWAY when it built the item list, so the wrong-context
   * section could only ever report "3 concur / 1 dissent" and could NEVER NAME A
   * VOTER. FR-050 requires the record to name the humans responsible for a
   * decision; the data was upstream the whole time.
   *
   * Sorted by `voterKey` so a replay compares equal (Principle IV). Optional
   * only so a hand-built `ContextItemVetting` in a test suite needs no change —
   * `projectVetting` ALWAYS populates it. Read it as `item.votes ?? []`.
   */
  votes?: Vote[];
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
  /** e.g. "3 concur / 1 dissent". KEPT — it is what the war-room UI renders —
   * but it is no longer the only thing this entry carries; see
   * {@link WrongContextSummaryEntry.voteBreakdown} and
   * {@link WrongContextSummaryEntry.voters}. */
  voteOutcome: string;
  /**
   * The human/agent split `voteOutcome` flattens away (Landfall Edge T185,
   * FR-050). `ConfidenceTally.concurByKind` has always carried it; the string
   * discarded it, so a reader of the record could not tell three humans
   * agreeing from one human and two agents.
   */
  voteBreakdown: {
    concur: number;
    dissent: number;
    net: number;
    distinctVoters: number;
    concurByKind: { human: number; agent: number };
  };
  /**
   * WHO VOTED, by display name and kind (FR-050). Never a raw actor id — the
   * rule `libs/vetting/src/appendix.ts:28` states and `decay-appendix.spec.ts`
   * asserts by scanning the serialized section.
   */
  voters: Array<{ by: string; kind: ParticipantKind; stance: VoteStance; reason?: string }>;
  /** WHO FLAGGED it, and why. Attributed all along on `Flag`; the section
   * dropped it. */
  flaggedBy: Array<{ by: string; kind: ParticipantKind; reason: string; at: string }>;
  rejectionReason: string;
  /** True if it was quarantined then restored (honest about reversals). */
  contested: boolean;
  /**
   * FR-006 / US7 AS3: the window during which the item was QUARANTINED — a fact
   * that was true for only part of the incident. Present only when the item was
   * quarantined at some point; OPEN when it was still quarantined at the end.
   * `contested` collapsed this to a boolean with no timestamps at all.
   */
  quarantineWindow?: ValidityWindow;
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
  reason?: string;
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

// ---------------------------------------------------------------------------
// Feature 034 — the context-confidence fabric (ADMISSION).
//
// 029 governs the CONVERSATION as a deny-list: anything published is visible
// until it is voted wrong and quarantined. 034 governs CLAIMS as an allow-list:
// a finding / hypothesis / causal claim / directive is STAGED by default and
// reaches the room feed and other participants' agent context only once it has
// earned admission. Ordinary chat is NEVER staged (operator-confirmed
// clarification) — it stays 029's business.
//
// The two features share one vocabulary, one quorum module (`quorum.ts`) and one
// enforcement chokepoint (`apps/core-api/src/vetting/context-filter.ts`).
// Admission is the gate IN; 029's quarantine remains, unchanged, the way OUT.
// ---------------------------------------------------------------------------

/** The blast-radius tier that selects the bar. Ordinary chat is not a claim and
 * has no class. Ordered `observation < correlation < causal < directive`. */
export type ClaimClass = 'observation' | 'correlation' | 'causal' | 'directive';

/** Ascending blast-radius order — the bars scale along it. */
export const CLAIM_CLASSES: readonly ClaimClass[] = ['observation', 'correlation', 'causal', 'directive'];

/** Position of a class in the blast-radius order (unknown → the safest tier). */
export function claimClassRank(c: ClaimClass | undefined): number {
  const i = CLAIM_CLASSES.indexOf(c as ClaimClass);
  return i < 0 ? CLAIM_CLASSES.length - 1 : i;
}

/** A claim's lifecycle. `stale` is a derived MARKER on an admitted claim, not a
 * state. A demotion returns a claim to `staged`. `contested`/`demoted` are
 * deliberately NOT states — contesting an ALREADY-ADMITTED claim is feature
 * 029's flag/vote/quarantine path, not a second mechanism (research.md D8). */
export type AdmissionState = 'staged' | 'admitted' | 'withdrawn';

/**
 * The three states of the admission gate for a tenant (#253).
 *
 *   off    — pass-through. Every claim is shared context; no bar is applied.
 *   shadow — REPORT-ONLY. The bars are evaluated for real, but nothing is
 *            excluded from anyone's context and no `claim.admitted` /
 *            `claim.demoted` event is materialized. What the gate WOULD have
 *            held is reported in `ClaimsProjection.wouldExcludeSeqs`.
 *   on     — enforcing. A staged claim is absent from agent context and from
 *            the room feed until it earns admission.
 *
 * Shadow sits BETWEEN the two so an organization can measure the friction the
 * gate would impose before any investigator feels it. Its defining property is
 * that its enforcement-facing output is byte-identical to `off` — not "almost
 * identical", identical, which is why the shadow information rides in separate
 * fields rather than in `admittedSeqs`/`state`.
 */
export type GateMode = 'off' | 'shadow' | 'on';

/**
 * An ORDERED LATTICE, reported for EXPLANATION only.
 *
 * ⚠️ There is deliberately **NO 0..1 admission score** (research.md D3): a single
 * float invites false precision and averages away a contradiction, which is
 * precisely the failure mode this feature exists to prevent. The GATE itself is a
 * conjunction of named, individually-testable conditions (corroborator count,
 * human requirement, member requirement, verification, contradiction penalty) —
 * the level never decides admission, it only explains it.
 *
 * ⚠️ This is NOT feature 029's `PathConfidence.score`. That is a `[0,1]` STEERING
 * PREFERENCE over candidate investigation paths and is a different quantity
 * entirely. The two MUST NOT be conflated or unified.
 */
export type EvidenceLevel = 'unsupported' | 'asserted' | 'corroborated' | 'reproduced';

/** Ascending rungs of the evidence lattice. */
export const EVIDENCE_LEVELS: readonly EvidenceLevel[] = ['unsupported', 'asserted', 'corroborated', 'reproduced'];

/** Position of a level on the lattice (unknown → the lowest rung). */
export function evidenceRank(l: EvidenceLevel | undefined): number {
  const i = EVIDENCE_LEVELS.indexOf(l as EvidenceLevel);
  return i < 0 ? 0 : i;
}

/** Why a claim was admitted (audit). `'autonomous-mode'` (feature 20260920-132909):
 * admitted by agent corroboration alone while a human had explicitly toggled
 * autonomous mode on — kept distinct from `'bar-met'` so this is never
 * conflated with a genuinely human-corroborated admission in history or a
 * postmortem. */
export type AdmissionTrigger = 'bar-met' | 'auto-verified' | 'human-override' | 'grandfathered' | 'autonomous-mode';

/** Why an admitted claim returned to staging — NEVER a silent removal (FR-032). */
export type DemotionTrigger = 'decay' | 'human-override' | 'verification-failed';

/** A distinct participant's one active stance on a STAGED claim. */
export type Position = 'corroborate' | 'contest';

/** The container a room forms around. Only `incident` is reachable in 034; the
 * rest ship purely as policy-table data so adding a kind is a data change
 * (FR-027). No aggregate, route or stored record is renamed (research.md D2). */
export type EngagementKind = 'incident' | 'feature' | 'security' | 'network-op' | 'change';

/** A staged/admitted assertion. Identity is the timeline seq of its staging
 * event — the same referencing convention 029 uses for `targetSeq`. */
export interface Claim {
  seq: number;
  class: ClaimClass;
  author: ActorRef;
  /** The assertion. UNTRUSTED DATA — display-only, never executed, never an
   * instruction to an agent regardless of admission state (FR-017). */
  statement: string;
  /** The statement as its author wrote it (line breaks kept, up to 4,000),
   * only when it differs from `statement` (spec 20260929-230000). Same trust
   * and gating as `statement`; blank when withdrawn. */
  statementText?: string;
  provenance: ProvenanceRef[];
  /** The portable data descriptor the platform re-resolves for the
   * reproducibility signal. An agent's *claim* of verifiability is never it. */
  descriptorRef?: string;
  state: AdmissionState;
  /** Seqs of ADMITTED claims this one conflicts with — raises the bar. */
  contradicts: number[];
  /** Ordered transitions (audit). */
  history: AdmissionDecision[];
  at: string;
  /** DERIVED: the ACTIVE positions on this claim — one per distinct actor, the
   * latest replacing the earlier (invariant 9). Surfaced additively so a reader
   * asking "has this participant already taken a position?" reads the SAME map
   * `decideAdmission` counts, rather than re-folding the positions itself. The
   * author's own position is present here (it is excluded at decision time, not
   * at fold time) — a caller that must not count it excludes `voterKey(author)`,
   * exactly as `decideAdmission` does.
   *
   * `projectClaims` ALWAYS populates this; it is optional only so a hand-built
   * `Claim` (the pure decision functions take one directly, and their suites
   * construct literals) needs no change. Read it as `claim.positions ?? []`. */
  positions?: Corroboration[];
  /** DERIVED: the outcome recomputed at projection time — the "why is this
   * here?" payload (FR-022) and the author-facing shortfall (FR-023). */
  outcome?: AdmissionOutcome;
  /** DERIVED: admitted but past the freshness window (FR-031). */
  stale?: boolean;
  /** DERIVED: the age in ms of the newest supporting evidence, at `now`. */
  evidenceAgeMs?: number;
  /** SHADOW MODE ONLY (#253). `true` when this claim WOULD have been held in
   * staging had the gate been enforcing. It is a report, never an enforcement
   * input: in shadow `state` is `admitted` exactly as it is with the gate OFF,
   * and this flag is read only by the structured log and the web badge. */
  wouldBeStaged?: true;
  /** SHADOW MODE ONLY (#253). The outcome computed against the REAL bars — the
   * "what would it have needed?" half of the badge. `outcome` above keeps its
   * gate-OFF shape so nothing that reads it changes behaviour in shadow. */
  wouldBeOutcome?: AdmissionOutcome;
}

/** A distinct participant's corroboration/contest of a staged claim. */
export interface Corroboration {
  claimSeq: number;
  position: Position;
  actor: ActorRef;
  /** Short, untrusted data. */
  reason?: string;
  at: string;
}

/** The PLATFORM's own re-resolution of a claim's data descriptor. Appended by
 * the verification service and attributed to it — never to the asserting agent
 * (research.md D6). This is what keeps invariant 1 intact for auto-admission. */
export interface VerificationRecord {
  claimSeq: number;
  outcome: 'succeeded' | 'failed';
  descriptorRef: string;
  /** Short machine summary (row count, resolved window) — untrusted display data. */
  detail: string;
  at: string;
}

/** The named sources of evidence. Every element of an outcome must trace to one
 * of these — no unexplained aggregates (FR-026). */
export type ContributionSignal =
  | 'corroboration'
  | 'provenance-class'
  | 'reproducibility'
  | 'contradiction'
  | 'human-override'
  | 'grandfathered'
  /** Feature 20260920-132909: this claim cites a finding/hypothesis derived
   * from a failed tool call — negative, gates admission entirely. */
  | 'tool-error-taint'
  /** Feature 20260920-132909: admitted by agent corroboration alone while
   * autonomous mode was on — positive, distinct from ordinary corroboration. */
  | 'autonomous-agreement';

/** One named, attributed reason the outcome is what it is. */
export interface Contribution {
  signal: ContributionSignal;
  /** Direction + magnitude (negative for a contradiction / failed verification). */
  weight: number;
  /** Human-readable — the answer to "why is this here?". */
  why: string;
  /** Present when the signal came from a participant. */
  actor?: ActorRef;
}

/** What is still needed. Present iff the claim was NOT admitted (FR-023). */
export interface Shortfall {
  /** One actionable sentence. */
  text: string;
  /** The machine-checkable gap, so the UI renders affordances rather than
   * parsing prose (FR-025). */
  missing: {
    corroborators?: number;
    memberCorroborator?: boolean;
    /** No human anywhere in {author} ∪ {corroborators}. */
    humanInChain?: boolean;
    verification?: boolean;
    /** Seqs of the admitted claims this one contradicts. */
    contradiction?: number[];
    /** Feature 20260920-132909: this claim cites a finding/hypothesis derived
     * from a failed tool call — set instead of (never alongside a misleading)
     * the generic catch-all shortfall text. */
    toolErrorTaint?: boolean;
  };
}

/** The bar for one claim class. */
export interface ClassBar {
  corroborators: number;
  requireHumanInChain: boolean;
  requireMemberCorroborator: boolean;
  verificationSubstitutesOneCorroborator: boolean;
}

/** The per-engagement-kind policy. Data, not code (FR-027). */
export interface AdmissionPolicy {
  kind: EngagementKind;
  bars: Record<ClaimClass, ClassBar>;
  /** null = no decay (the feature-work default). */
  freshnessMs: number | null;
  /** false (default) = `stale` is a MARKER; when true, a stale claim is demoted
   * by an EXPLICIT, attributed, replayable event — never a silent removal. */
  demoteOnStale: boolean;
  /** Permitted for `observation` class ONLY, and only with a SUCCESSFUL PLATFORM
   * verification — both enforced structurally inside `decideAdmission`. */
  autoAdmitVerifiedObservations: boolean;
}

/** The result of the admission decision. */
export interface AdmissionOutcome {
  admit: boolean;
  /** The lattice rung reached — EXPLANATION, never the gate. */
  level: EvidenceLevel;
  contributions: Contribution[];
  /** Present iff `admit === false`. */
  shortfall?: Shortfall;
  /** The EFFECTIVE (floor-clamped, contradiction-adjusted) bar, so the UI can
   * show what was actually required. */
  requiredBar: ClassBar;
  /** Present iff `admit === true`. */
  trigger?: AdmissionTrigger;
}

/** A recorded state transition (audit). */
export interface AdmissionDecision {
  claimSeq: number;
  state: AdmissionState;
  trigger: AdmissionTrigger | DemotionTrigger;
  /** Present for a human override. */
  decidedBy?: ActorRef;
  /** The admin's reason on a direct admission (feature 20260904-095747, D2). */
  reason?: string;
  outcomeSnapshot?: AdmissionOutcome;
  /** Present on a demotion. */
  shortfall?: Shortfall;
  at: string;
  /** Timeline seq of the deciding event. */
  seq?: number;
}

/** A demotion the projection has DERIVED but which has no event yet — the
 * service materializes each as an explicit `claim.demoted`, so a time-triggered
 * transition is never a silent disappearance (invariant 14). */
export interface PendingDemotion {
  claimSeq: number;
  trigger: DemotionTrigger;
  shortfall: Shortfall;
}

/** The `projectClaims` result. */
export interface ClaimsProjection {
  claims: Claim[];
  /** THE inclusion set consumed by the context filter + the room feed. */
  admittedSeqs: number[];
  /** Staged claims keyed by the author's `voterKey` — drives the
   * author's-own-agent delta (FR-015). */
  stagedSeqsByAuthorKey: Record<string, number[]>;
  /** Admitted claims past the freshness window. */
  staleSeqs: number[];
  /** Withdrawn claims — the close-out appendix reports a COUNT only (FR-034). */
  withdrawnCount: number;
  pendingDemotions: PendingDemotion[];
  /** When false, admission is frozen. */
  engagementOpen: boolean;
  /** When false, `admittedSeqs` contains EVERY claim (pass-through, FR-037).
   *
   * ⚠️ This is ENFORCEMENT, not configuration: it is false in BOTH `off` and
   * `shadow`, because shadow excludes nothing. Every existing consumer therefore
   * behaves in shadow exactly as it does with the gate off, with no edit. Read
   * `mode` when you need to tell the two apart. */
  gateEnabled: boolean;
  /** Which of the three gate states produced this projection (#253). */
  mode: GateMode;
  /** SHADOW MODE ONLY (#253): the claims that WOULD have been held in staging
   * had the gate been enforcing. Always empty in `off` and in `on` — in `on`
   * they are simply absent from `admittedSeqs`. Report-only. */
  wouldExcludeSeqs: number[];
  /** The effective policy after any per-engagement tightening. */
  policy: AdmissionPolicy;
  /** Feature 20260920-132909 (US2/FR-011): whether agent-only admission of
   * plain observations is currently on for this room — a pure fact about
   * event order, always visible, never inferred. */
  isAutonomousModeOn: boolean;
}

/** One entry in the segregated close-out appendix. */
export interface ConsideredNotAdmittedEntry {
  claimSeq: number;
  statement: string;
  /** A display name — never a raw id (FR-024). */
  authoredBy: string;
  class: ClaimClass;
  finalLevel: EvidenceLevel;
  finalShortfall?: Shortfall;
  /**
   * WHO TOOK A POSITION on this claim, by display name and kind (Landfall Edge
   * T185, FR-050). `Claim.positions` — a `Corroboration[]` carrying a full
   * `ActorRef` per voter — was dropped by this section ENTIRELY, so the
   * close-out record listed a near-miss without ever saying who backed it or
   * who pushed back. Never a raw id.
   */
  positions: Array<{ by: string; kind: ParticipantKind; position: Position; reason?: string; at: string }>;
  /**
   * FR-006 / US7 AS3: the window during which the claim was STAGED — from its
   * staging event to the last recorded transition, or open when it was still
   * staged at the end. `AdmissionDecision.at` carried these timestamps and the
   * section mapped five fields with none of them.
   */
  staged?: ValidityWindow;
}

/** The close-out appendix folded into the postmortem, mirroring the shipped
 * `wrongContext?`. NEVER fed to any agent (FR-036). */
export interface ConsideredNotAdmittedSection {
  entries: ConsideredNotAdmittedEntry[];
  /** Withdrawn claims — count only, never content (FR-034). */
  withdrawnCount: number;
  /** States "No claims were left unadmitted." when empty (FR-035). */
  note?: string;
}

// ---- feature 034 builder inputs ----

export interface StageInput {
  claimClass: ClaimClass;
  statement: string;
  provenance?: ProvenanceRef[];
  descriptorRef?: string;
  contradicts?: number[];
  actor: ActorRef;
  /** Main-Context Governance FR-004/FR-005: the proposer's STATED confidence
   * in `[0,1]`. Display only — `decideAdmission` never reads it, and the
   * evidence lattice (`EvidenceLevel`) stays the room's derived answer. */
  confidence?: number;
  /** Feature 20260920-132909: computed ONCE by `AdmissionService.stage()`
   * against the full timeline it already has in hand, and stamped here so
   * `decideAdmission` never has to re-derive it from a possibly-filtered
   * events array on a later read. */
  taintedByToolError?: boolean;
}

/** Feature 20260920-132909 (US2): a human explicitly turning agent-only
 * admission on/off for a room. */
export interface AutonomousModeInput {
  actor: ActorRef;
  /** Present only on `enable` — display only, never read by `decideAdmission`. */
  reason?: string;
}

export interface PositionInput {
  claimSeq: number;
  position: Position;
  reason?: string;
  actor: ActorRef;
}

export interface VerificationInput {
  claimSeq: number;
  outcome: 'succeeded' | 'failed';
  descriptorRef: string;
  detail?: string;
}

export interface AdmitInput {
  claimSeq: number;
  trigger: AdmissionTrigger;
  outcomeSnapshot?: AdmissionOutcome;
  actor?: ActorRef;
  /** Present for a human override (feature 20260904-095747, D2). */
  reason?: string;
}

export interface DemoteInput {
  claimSeq: number;
  trigger: DemotionTrigger;
  shortfall?: Shortfall;
  actor?: ActorRef;
}

export interface WithdrawInput {
  claimSeq: number;
  actor: ActorRef;
}

export interface PolicyTightenInput {
  bars: Partial<Record<ClaimClass, Partial<ClassBar>>>;
  reason?: string;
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

/**
 * Whether `actor` is on the AUTHOR'S SIDE of a claim `author` staged, so its
 * position never counts toward that claim's bar: a finding enters on a vote
 * from someone other than its author, and "someone other than you" means the
 * same thing whether you proposed by hand or through your agent. On the
 * author's side are:
 *   - the author itself (the same `voterKey`);
 *   - the person an authoring AGENT acts for (feature 20260904-095747, D1
 *     review finding 14);
 *   - an agent acting for the PERSON who staged the claim by hand
 *     (2026-09-29: the same rule the other way round; without it a person
 *     and their own agent admitted the person's own observation with nobody
 *     else vouching).
 * A sibling agent of an authoring agent (another instance acting for the same
 * person) is not on this list, as before. Every place that counts or names
 * the votes on a claim asks this one function, so the bar, the tally, the
 * brief and the record cannot disagree about whose vote counted.
 */
export function onAuthorsSide(actor: ActorRef | undefined, author: ActorRef | undefined): boolean {
  if (!actor || !author) return false;
  if (voterKey(actor) === voterKey(author)) return true;
  const human = author.humanActorId;
  if (!human || actor.humanActorId !== human) return false;
  return isAgentActor(author) ? !isAgentActor(actor) : isAgentActor(actor);
}

/** Is this actor an agent (vs. a human member/guest)? Drives the corroboration rule. */
export function isAgentActor(actor: ActorRef): boolean {
  return actor.kind === 'agent';
}

/** Convenience: the participant kinds treated as "human" for corroboration. */
export function isHumanKind(kind: ParticipantKind | undefined): boolean {
  return kind === 'member' || kind === 'guest';
}
