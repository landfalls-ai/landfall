// types.ts — the shapes the war-room context frame is built from and returns
// (feature 116, data-model.md). Pure TS: no NestJS, no DB, no transport — see
// this library's own index.ts header. Every reused judgment (quarantine,
// admission, established-vs-open confidence, remediation tracks, attention) is
// imported from its existing owning library, never re-derived here.
import type { ParticipantKind } from '@landfall/edge-consolidation';

/** One live participant, folded from the presence store, falling back to
 * `edge.participant.joined`/`left` identity when presence itself is unknown
 * (FR-002; research.md D2/D3). */
export interface FrameParticipant {
  humanActorId: string;
  agentInstanceId: string;
  displayName: string;
  kind: ParticipantKind;
  edgeAgentLabel?: string;
  doing?: string;
  /** `undefined` means "presence unknown" — distinct from `false` ("known
   * inactive"). Never collapse the two (data-model.md validation rules). */
  active?: boolean;
  lastActiveMs?: number;
}

/** Recorded facts, always established — no corroboration needed (research.md D7). */
export interface FrameIncidentSummary {
  title: string | null;
  severity: string | null;
  status: string | null;
  alertSource: string | null;
  alertEntity: { kind: string; id: string } | null;
}

/** One item in the established-vs-open brief. `basis` reuses `classifyClaims`'s
 * own vocabulary (@landfall/mcp-gateway) so the frame never invents a second
 * one for the same judgment. */
export interface FrameBriefItem {
  seq: number;
  statement: string;
  by: string; // display name, never a raw id
  basis: string;
}

/**
 * One item WAITING on a human decision — a staged finding short of its
 * corroboration bar, or an open Edge proposal short of its majority (Main-
 * Context Governance FR-010, data-model.md §9). Built from the SAME governance
 * projection the war-room widget renders, so the agent and the human read one
 * tally. `notEstablished` is a literal `true` on every item, and the
 * plain-text rendering prefixes every line with `AWAITING DECISION`: an agent
 * may supply evidence on it, and may never restate it as fact.
 */
export interface AwaitingDecisionItem {
  kind: 'finding' | 'proposal';
  /** The seq a position/vote names: the `claim.staged` seq or the proposal's
   * `proposal.opened` seq. */
  seq: number;
  statement: string;
  by: string; // display name, never a raw id
  /** The proposer's stated confidence (0..1), when they gave one. */
  confidence?: number;
  /** What would settle it, in words — "needs 2 corroborations incl. a member". */
  bar: string;
  /** Where it stands — "1 for · 0 against · 2 needed". */
  tally: string;
  notEstablished: true;
}

export interface FrameBrief {
  established: FrameBriefItem[];
  workingTheory: FrameBriefItem[];
  disproved: FrameBriefItem[];
  open: FrameBriefItem[]; // includes open remediation proposals (projectTracks)
  /** Pending main-context items with their tallies (FR-010). Never established. */
  awaitingDecision: AwaitingDecisionItem[];
}

/** The single, freshness-stamped snapshot handed to an investigator on join/brief. */
export interface ContextFrame {
  /** Increments only on a durable timeline event; a presence-only change never
   * advances this (data-model.md validation rules). */
  version: number;
  asOfSeq: number;
  freshnessMs: number;
  incident: FrameIncidentSummary;
  brief: FrameBrief;
  participants: FrameParticipant[];
  /** Feature 20260904-130050: the widget types a joining agent may share, with
   * what each is for (the agent view of @landfall/widget-catalog). Static. */
  widgetCatalog?: Array<{ type: string; label: string; purpose: string; bestFor: string[]; dataShape: string }>;
}

export type DeltaClass = 'addressed' | 'substantive' | 'routine';

/** One unit of "what changed since you last checked" (FR-006). */
export interface DeltaItem {
  seq: number;
  type: string;
  by: string;
  class: DeltaClass;
  summary: string;
}

/** `items` NEVER contains a `routine` entry — routine activity is representable
 * only via `routineCount` (FR-008, a hard invariant, not a ranking preference). */
export interface FrameDelta {
  sinceVersion: number;
  toVersion: number;
  items: DeltaItem[];
  routineCount: number;
}

export interface FrameSearchHit {
  seq: number;
  type: string;
  by: string;
  snippet: string;
  occurredAt: string;
}

/** The minimal timeline-row shape every pure function in this library reads —
 * a superset of what `excludeQuarantined`/`admittedOnly`/`projectAttention`/
 * `projectTracks`/`projectState` each individually require, so one already-
 * loaded array can be passed to all of them without four different mappings. */
export interface FrameEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  actorId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
  /** Set by `admittedOnly` for a staged claim visible only to its own author's
   * agent — carried through so downstream folds can tell the two apart. */
  staged?: true;
}

/** Who a frame/delta/search request is being assembled for — the same shape
 * `context-filter.ts`'s `ViewerRef` already uses, re-exported here so this
 * library does not need a NestJS import to name its own parameter types. */
export interface FrameViewer {
  humanActorId?: string;
  agentInstanceId?: string;
  kind?: ParticipantKind;
}
