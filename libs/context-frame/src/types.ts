// types.ts — the shapes the war-room context frame is built from and returns
// (feature 116, data-model.md). Pure TS: no NestJS, no DB, no transport — see
// this library's own index.ts header. Every reused judgment (quarantine,
// admission, established-vs-open confidence, remediation tracks, attention) is
// imported from its existing owning library, never re-derived here.
import type { ParticipantKind } from '@landfall/edge-consolidation';
import { CONTEXT_ATTACHMENT_KINDS } from '@landfall/contracts';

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
  /** 2026-09-29: what the person who resolved the incident wrote about how it
   * ended ("what fixed it"), present only while the latest status change is a
   * resolution that carried a note. Folded by `assembleFrame` from the
   * timeline, not by the caller. Untrusted text, capped at 500 characters. */
  resolutionNote?: string;
  /** Display name of the person who resolved it, alongside `resolutionNote`. */
  resolvedBy?: string;
}

/** One item in the established-vs-open brief. `basis` reuses `classifyClaims`'s
 * own vocabulary (@landfall/mcp-gateway) so the frame never invents a second
 * one for the same judgment. */
export interface FrameBriefItem {
  seq: number;
  statement: string;
  by: string; // display name, never a raw id
  basis: string;
  /** 2026-09-28: HOW an admitted claim entered the main context: the people
   * (and agents) whose corroboration counted, or the admin who admitted it
   * directly. Absent when the claim is not admitted. Without it an agent read
   * "established" with no idea who vouched for it, and guessed (observed live
   * in room 160: Codex credited the wrong claim). Display names only. */
  admission?: FrameBriefAdmission;
}

export interface FrameBriefAdmission {
  /** `bar-met`: enough counted corroboration; `human-override`: an admin
   * admitted it directly with a reason. Other triggers pass through as-is. */
  trigger: string;
  /** Present for a direct admission. */
  decidedBy?: string;
  /** The admin's stated reason on a direct admission. Untrusted text. */
  reason?: string;
  /** Corroborations that COUNT toward the bar (the author and the author's own
   * human are excluded, exactly as the gate excludes them). */
  corroborators: FrameBriefCorroborator[];
}

export interface FrameBriefCorroborator {
  by: string;
  kind: 'member' | 'guest' | 'agent';
  /** Untrusted text, trimmed to 200 characters. */
  reason?: string;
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
  /** The late-join catch-up, folded from the sections above (handoff brief).
   * Additive and optional: the agent copy, room audience, no pages, no label. */
  catchUp?: CatchUpView;
}

/** The human a room-level decision is attributed to (feature 20260921-101054,
 * contracts/brief.md). `displayName` is the server-stamped one from the payload;
 * `humanActorId` is the row's actor. Never a raw id where a name exists. */
export interface FrameActorRef {
  humanActorId: string;
  displayName?: string;
}

/** The six things a human can pin to a room as its scope (contracts/events.md).
 * Derived from `@landfall/contracts`' `CONTEXT_ATTACHMENT_KINDS` (PR review:
 * this list used to be hand-duplicated here, so a kind added to one and not
 * the other would silently vanish from `get_brief`) — `context-frame` already
 * imports `@landfall/contracts` elsewhere (`interrupt-policy.ts`, `route.ts`),
 * so this is not a new dependency. */
export type FrameAttachmentKind = (typeof CONTEXT_ATTACHMENT_KINDS)[number];

export const FRAME_ATTACHMENT_KINDS: readonly FrameAttachmentKind[] = CONTEXT_ATTACHMENT_KINDS;

/** One live attachment — a `context.attached` row not yet detached (R8). */
export interface FrameAttachment {
  /** The `context.attached` row's own seq: what a `context.detached` names. */
  seq: number;
  kind: FrameAttachmentKind;
  /** Kind-specific ids, as strings (`{owner, repo}`, `{elementId}`, `{since, until}`, …). */
  ref: Record<string, string>;
  label: string;
  by: FrameActorRef;
  /** Set by the SERVER when it enriches labels and the component's element no
   * longer exists; the pure projection never looks anything up (data-model.md). */
  stale?: boolean;
}

/** The organization's current instructions document (R9), as the server
 * passes it through `AssembleFrameOptions`. */
export interface FrameInstructions {
  version: number;
  body: string;
  componentSections: Record<string, string>;
}

/** What a human most recently asked Beacon to focus on (R14). */
export interface FrameFocus {
  focus: string;
  by: FrameActorRef;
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
  /** Feature 20260921-101054 (contracts/brief.md): the room's pinned scope,
   * folded from `context.attached`/`context.detached` by `projectAttachments`. */
  attachments?: FrameAttachment[];
  /** The organization's instructions document, passed through by the server
   * (never derived from events). The manager brief does not carry it. */
  instructions?: FrameInstructions;
  /** Whether Beacon reacts to chat in this room (`beacon.listening.changed`,
   * default true). */
  listening?: boolean;
  /** The current human focus for Beacon: the caller's, or the newest
   * `steer.recorded` since the last run started. */
  focus?: FrameFocus;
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

// ── Catch-up view (specs/20261017-103618-handoff-brief, data-model.md) ──────
// A bounded, three-section projection of the brief for someone arriving late:
// what is known, what was tried, what is still pending. Derived, never stored
// as truth; built by `buildCatchUp` (catch-up.ts) and nothing else.

/** Why an item sits where it does. `unconfirmed` is a working theory and only
 * ever appears for the room audience, under Pending. */
export type CatchUpItemKind =
  | 'established'
  | 'ruled-out'
  | 'applied'
  | 'suggested'
  | 'decision'
  | 'awaiting-corroboration'
  | 'unacked-page'
  | 'unconfirmed';

export interface CatchUpItem {
  /** The source event; `null` for a page item, `-1` for a remediation proposal
   * that has no event seq of its own. */
  seq: number | null;
  /** One line, at most 240 characters, whitespace collapsed. Untrusted text. */
  text: string;
  /** Display name. Omitted in the compact (agent) copy. */
  by?: string;
  kind: CatchUpItemKind;
}

export interface CatchUpSection {
  items: CatchUpItem[];
  /** How many items were cut by the per-section limit. */
  more: number;
}

export interface CatchUpView {
  /** `{organization} {number}`, never a raw id. Absent in the agent copy. */
  incidentLabel?: string;
  title: string | null;
  asOf: string;
  asOfSeq: number;
  audience: 'room' | 'external';
  known: CatchUpSection;
  tried: CatchUpSection;
  pending: CatchUpSection;
  /** False for the agent copy, which cannot see join states. */
  pagesIncluded: boolean;
  /** True when all three sections have zero items. */
  empty: boolean;
}
