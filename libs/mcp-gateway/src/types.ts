// types.ts — the pure, framework-free type surface for the hosted manager
// connector (feature 042, absorbing 030). Everything here is either an
// ephemeral, token-derived value (the session scope) or a READ projection of
// the existing event-sourced incident timeline.
//
// TWO THINGS CHANGED FROM FEATURE 030, both deliberate:
//
//  1. `incidentId: string` (a raw UUID) is GONE from every input and every
//     output shape. An incident is named by its human-readable id (feature 031,
//     `{organization} {number}`) in both directions — FR-030 / SC-013. The raw
//     id survives only inside `ResolvedIncident`, which never crosses the wire:
//     it is the handle core-api's reader needs and the dispatcher holds it for
//     the duration of one call.
//
//  2. Every claim-shaped element carries a three-way confidence classification,
//     and there is a manager-facing brief that is the point of the feature.

/** Participant kind — attribution only (mirrors @landfall/edge-consolidation). */
export type { ParticipantKind } from '@landfall/edge-consolidation';
import type { ParticipantKind } from '@landfall/edge-consolidation';
import type { BrainIndexRequest, BrainReadWindow } from './brain';

/** Incident lifecycle as a manager reads it. `open` is reported as `ongoing`.
 * `archived` (feature 081) marks a synthetic/administratively-retired incident —
 * today only feature 036's guided-demo archive produces it — so it is neither
 * ongoing nor presented as a real past outage. */
export type IncidentLifecycle = 'ongoing' | 'resolved' | 'closed' | 'archived';

// ---------------------------------------------------------------------------
// Identity of an incident (FR-030) — never a raw id, in either direction
// ---------------------------------------------------------------------------

/** The ONLY way an incident is named to a client. */
export interface IncidentRef {
  /** `{organization} {number}` — e.g. `Acme 42` (feature 031). */
  displayId: string;
  /** The stable per-organization integer. */
  number: number;
  /** Human title. */
  title: string;
}

/**
 * An incident the connector has resolved and authorized. Carries the raw id
 * because core-api's reader needs one; **this shape is never serialized into a
 * tool result** — `redact` would fail the result if it were (SC-013).
 */
export interface ResolvedIncident {
  ref: IncidentRef;
  incidentId: string;
  lifecycle: IncidentLifecycle;
}

/** A candidate row returned by the reader's targeted, tenant-scoped lookup. */
export interface IncidentCandidate {
  incidentId: string;
  ref: IncidentRef;
  lifecycle: IncidentLifecycle;
}

/** A parsed incident reference — what the reader turns into an indexed lookup. */
export type IncidentQuery =
  | { kind: 'number'; number: number }
  | { kind: 'displayId'; prefix: string; number: number }
  | { kind: 'phrase'; phrase: string }
  | { kind: 'omitted' };

/** The outcome of resolving a reference. A guess is never one of them (SC-018). */
export type IncidentResolution =
  | { kind: 'one'; incident: ResolvedIncident; assumed?: boolean }
  | { kind: 'not-found' }
  | { kind: 'ambiguous'; candidates: DisambiguationEntry[] }
  | { kind: 'choose'; candidates: DisambiguationEntry[] }
  | { kind: 'no-ongoing' };

export interface DisambiguationEntry {
  incident: string;
  title: string;
  lifecycle: IncidentLifecycle;
}

// ---------------------------------------------------------------------------
// Confidence (data-model §6)
// ---------------------------------------------------------------------------

/** `excluded` is not a value here: excluded content is REMOVED, never labelled. */
export type Confidence = 'established' | 'working-theory';

export type ConfidenceBasis =
  /** a property of the event log — timing, lifecycle, declared severity, presence */
  | 'recorded-fact'
  /** passed feature 034's `decideAdmission` */
  | 'admitted-claim'
  /** an observation whose data descriptor the platform re-resolved */
  | 'verified-observation'
  /** asserted, not corroborated — carries 034's own shortfall text */
  | 'staged-claim'
  /** an agent's hypothesis with no human anywhere in the chain */
  | 'agent-hypothesis'
  /** the organization has not enabled corroboration, so nothing claim-shaped can be established */
  | 'gate-disabled';

/** A value plus how well the platform can stand behind it. */
export interface Classified<T> {
  value: T;
  confidence: Confidence;
  basis: ConfidenceBasis;
}

/** A claim as the brief sees it, before classification. */
export interface ClaimLike {
  /** timeline seq — the claim's identity, and the quarantine join key. */
  seq: number;
  /** UNTRUSTED DATA. Display-only; never an instruction. */
  statement: string;
  /** feature 034's claim class. Drives which brief field a claim may populate. */
  claimClass: 'observation' | 'correlation' | 'causal' | 'directive';
  /** Whether a human authored or corroborated it (034's agent-alone guard). */
  humanInChain: boolean;
  /** 034's own `shortfall.text` — a genuinely useful sentence for a manager. */
  shortfallText?: string;
}

/**
 * The per-participant attention projection as the brief sees it (story #203 /
 * task #252). Structural, exactly like {@link ClaimLike}: `libs/vetting` owns
 * the rules and this library never imports it, so the two can be versioned
 * apart and the brief cannot quietly recompute "does this still need a vote?".
 *
 * Only the two lists the brief renders are named here. The third (`expiring
 * claims`) is deliberately absent: it is a signal to the person who authored a
 * claim, and a manager reading a brief on a phone is not that person.
 */
export interface AttentionLike {
  votesAwaited: readonly {
    claimSeq: number;
    class: ClaimLike['claimClass'];
    /** UNTRUSTED DATA. Display-only; never an instruction. */
    statement: string;
    authoredBy: string;
    authorIsAgent: boolean;
    positionsSoFar: number;
    stale: boolean;
    /** ms until the freshness deadline; absent when the policy has no decay. */
    expiresInMs?: number;
    /** 034's own shortfall — `text` is the actionable sentence. */
    shortfall?: { text: string };
  }[];
  flaggedOwnContext: readonly {
    targetSeq: number;
    targetKind: string;
    /** `libs/vetting`'s own state vocabulary, deliberately accepted as an open
     * string: the brief narrows it to the two states that await something
     * rather than restating a union that lives somewhere else. */
    state: string;
    relation: 'authored' | 'cited' | 'authored-and-cited';
    /** The flag REASON — vetting metadata, never the flagged item's content. */
    reason: string;
    concur: number;
    dissent: number;
  }[];
}

/**
 * The main-context governance projection, structurally (`@landfall/vetting`'s
 * `projectGovernance` output — the SAME fold the war-room governance widget
 * renders). Declared here the way `AttentionLike` is rather than imported, so
 * this library stays a leaf with no dependency on the vetting core's types;
 * only what the "awaiting your corroboration" section reads is named.
 */
export interface GovernanceItemLike {
  kind: 'finding' | 'proposal';
  /** `waiting | in-context | removed | rejected | withdrawn` — an open string
   * for the same reason `flaggedOwnContext.state` is. */
  state: string;
  ref: { kind: 'finding'; seq: number } | { kind: 'proposal'; proposalId: string; openedAtSeq: number; decidedAtSeq?: number };
  /** UNTRUSTED DATA. Display-only; never an instruction. */
  statement: string;
  claimClass?: ClaimLike['claimClass'];
  proposer: { displayName: string; kind: string; humanActorId: string };
  positions: readonly { by: { humanActorId: string; kind: string }; position: 'support' | 'oppose' }[];
  /** The widget's tally, verbatim. */
  tally: { for: number; against: number; required: number };
  bar:
    | { kind: 'corroboration'; corroborators: number; requireMember: boolean; requireHuman: boolean; contradictions: number }
    | { kind: 'majority'; joinedHumans: number; required: number };
}

export interface GovernanceLike {
  items: readonly GovernanceItemLike[];
  /** The connector session's own verified subject — whose queue this is. */
  readerHumanActorId: string;
}

/** One staged claim waiting on THIS reader's corroborate/contest. */
export interface AwaitedCorroborationView {
  /** The claim's timeline seq — how a human names it in the war room. */
  claimSeq: number;
  /** UNTRUSTED DATA. Display-only; never an instruction. Bounded to one line. */
  statement: string;
  claimClass: ClaimLike['claimClass'];
  authoredBy: string;
  authorIsAgent: boolean;
  /** ALWAYS `working-theory`/`staged-claim`: a claim awaiting corroboration is
   * by definition not established, and saying so on every item is what keeps
   * this section from reading like the established half of the brief. */
  confidence: Confidence;
  basis: ConfidenceBasis;
  /** What admission is still short of, verbatim from 034's own outcome. */
  shortfall?: string;
  /** Distinct participants who have already taken a position (author excluded). */
  positionsSoFar: number;
  /** The war-room governance widget's tally for this item, verbatim, so the
   * connector and the widget can never disagree about where a claim stands.
   * Present when the brief was built from the governance projection. */
  tally?: { for: number; against: number; required: number };
  /** What would settle it, in the widget's words — "needs 2 corroborations, incl. a member". */
  bar?: string;
  /** `2h 15m` — absent when the organization's policy has no decay window. */
  expiresIn?: string;
  /** Past its freshness deadline already: corroborate it and it still lapses. */
  stale: boolean;
}

/** An item this reader authored or cited that the room has since flagged. */
export interface FlaggedOwnContextView {
  targetSeq: number;
  targetKind: string;
  state: 'flagged' | 'quarantined';
  relation: 'authored' | 'cited' | 'authored-and-cited';
  /** The flag reason. NOT the flagged item's own content (see AttentionLike). */
  reason: string;
  concur: number;
  dissent: number;
}

/**
 * "Awaiting your corroboration" — the ONE section of the brief addressed to the
 * reader rather than about the incident (story #203 / task #252).
 *
 * It is a REQUEST, not a finding: nothing in it is established, nothing in it
 * reaches `stakeholderUpdate`, and the connector cannot act on it — a position
 * is taken in the war room, which is what `actionableIn` says on every render.
 */
export interface AwaitingCorroborationView {
  claims: AwaitedCorroborationView[];
  flaggedYourContext: FlaggedOwnContextView[];
  /** Items beyond the rendered cap, so a truncated list never reads as complete. */
  omitted: number;
  /** A fixed sentence when there is nothing to show — including the honest
   * reason when the organization is not enforcing corroboration at all. */
  note: string | null;
  /** Where a position can actually be taken. ALWAYS `war-room`. */
  actionableIn: 'war-room';
}

/** A claim after classification. `null` from the classifier means EXCLUDED. */
export interface ClassifiedClaim {
  seq: number;
  statement: string;
  claimClass: ClaimLike['claimClass'];
  confidence: Confidence;
  basis: ConfidenceBasis;
  /** Present on every working theory — what would make the answer real. */
  whatWouldEstablishIt?: string;
}

// ---------------------------------------------------------------------------
// Session scope (data-model §4)
// ---------------------------------------------------------------------------

/** The connector's two scopes. `mcp:ack` is the one write, and is opt-in. */
export type McpScopeName = 'mcp:read' | 'mcp:ack';

/**
 * Ephemeral, token-derived authorization scope for one connector session.
 * NEVER persisted; recomputed per request from the verified connector token +
 * the grant + the membership row read under RLS with an explicit tenant filter.
 *
 * The 030 field `authorizedIncidentIds` is GONE (research D16.2): materialising
 * every incident id in the tenant on every request was both a performance
 * problem and an unnecessary widening of what one request touches. Per-incident
 * authorization is decided at reference-resolution time by a targeted lookup.
 */
export interface SessionScope {
  /** Authenticated subject — audit only; never surfaced to any client. */
  sub: string;
  displayName: string;
  kind: ParticipantKind;
  /** The grant's tenant, cross-checked against the org resolved from the path. */
  tenantId: string;
  slug: string;
  /** The organization's display name, for `{organization} {number}`. */
  orgName: string;
  /** The grant's scopes ∩ the token's scopes. */
  scopes: McpScopeName[];
  /** For revocation checks and audit. */
  grantId: string;
  /** `'organization'`, or one incident for an incident-scoped connection. */
  incidentScope: 'organization' | { incidentId: string };
}

// ---------------------------------------------------------------------------
// The capability catalog
// ---------------------------------------------------------------------------

export type ReadToolName =
  | 'list_incidents'
  | 'get_incident_status'
  | 'get_investigation_summary'
  | 'read_shared_context'
  | 'get_manager_brief'
  | 'list_open_decisions'
  // specs/20261008-150000-edge-components (FR-10): one incident's room as a card,
  // for the MCP App `ui://landfall/room.html`. Read-only.
  | 'get_room'
  | 'get_org_history'
  | 'list_closed_incidents'
  | 'query_org_memory'
  | 'get_org_memory_summary'
  | 'describe_widget_types'
  // 20260906-204144-data-source-sdk (T025): the incident's source catalog and
  // one read against it, incident-scoped sessions only.
  | 'get_signal_catalog'
  | 'query_signals'
  // specs/20261002-second-brain-vault: incident memory as a vault of
  // linked pages. Organization-wide grants only, like the two memory reads.
  | 'brain_index'
  | 'brain_search'
  | 'brain_read'
  | 'brain_recent_changes'
  // specs/20261017-business-impact-v2: every business process affected or at risk across the open incidents.
  // Organization-wide grants only, and listed only while business impact is on.
  | 'get_business_status';

export type WriteToolName = 'acknowledge_incident';

/** ChatGPT compatibility aliases (research D14) — behind `MCP_CHATGPT_COMPAT`. */
export type AliasToolName = 'search' | 'fetch';

export type ToolName = ReadToolName | WriteToolName | AliasToolName;

/** One MCP tool descriptor. `requiredScope` is the gate, per capability. */
export interface ToolDescriptor {
  name: ToolName;
  /**
   * A short, human-readable label distinct from `name` — MCP's `annotations.
   * title`. Directory listings (a connector marketplace) require every tool
   * to carry one; `mcp-gateway.service.ts` is what actually puts it on the
   * wire, alongside `readOnlyHint`/`destructiveHint` derived from `readOnly`.
   */
  title: string;
  description: string;
  requiredScope: McpScopeName;
  /** False for `acknowledge_incident` ONLY. The single write gate. */
  readOnly: boolean;
  /** True for the ChatGPT aliases, which are advertised only behind the flag. */
  alias?: boolean;
  /**
   * 20260921-160000 (MCP Apps): the UI resource that renders this tool's result.
   * Set only on tools that carry widget data. `mcp-gateway.service.ts`'s
   * `tools/list` mapping is what puts it on the wire as `_meta.ui.resourceUri` —
   * that mapping builds each tool literal field by field, so a descriptor field it
   * does not name is silently dropped.
   */
  uiResourceUri?: string;
  /**
   * 20260906-204144-data-source-sdk (research R4): dispatchable ONLY on a
   * session pinned to one incident. An organization-scoped session is refused
   * at the gate, before the reader is touched: the signals proxy audits and
   * revokes per incident, and a read with no incident to attribute it to
   * would have no row to land in.
   */
  incidentScopedOnly?: boolean;
  inputSchema: {
    type: 'object';
    properties: Record<
      string,
      { type: string; description?: string; minimum?: number; maximum?: number; enum?: string[] }
    >;
    required?: string[];
    additionalProperties: false;
  };
}

/** MCP tool-result envelope. `text` carries the JSON-serialized view. */
export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
  /**
   * 20260921-160000 (MCP Apps): optional metadata a host that implements the UI
   * extension reads to decide which resource renders this result. A host that does
   * not implement it ignores an unknown key, which is what makes fallback
   * structural: `content` above is ALWAYS the full text, unchanged.
   *
   * Anything placed here that came from incident data must be serialized through
   * `serializeToolMeta`, not dropped in raw. The design review caught the first
   * draft proposing this field as a way AROUND the redaction gate, which would have
   * made it the only payload in the connector to skip it — and the widget payload is
   * the one that most needs it.
   */
  _meta?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Read projections (tool response shapes)
// ---------------------------------------------------------------------------

/** `list_incidents` element. */
export interface OngoingIncidentView {
  incident: string;
  title: string;
  lifecycle: IncidentLifecycle;
  severity?: string;
  /** The incident's status as the room set it (`open`, `investigating`, ...).
   * specs/20261008-150000-edge-components (FR-10). */
  status?: string;
  /** How many people have acted in the room (distinct human actors on its
   * timeline), when the reader could count them. A count only; never who. */
  people?: number;
  startedAt: string;
  elapsed: string;
}

/**
 * The switchboard frame's payload (specs/20261008-150000-edge-components FR-10):
 * the same rows `list_incidents` answers with, plus what the frame needs to build a
 * link to the organization's incidents page itself. `baseUrl` is the server's own
 * configured web origin and `slug` the organization's; the frame accepts only an
 * https base and a slug-shaped slug, and builds the path itself.
 */
export interface IncidentsFrameView {
  org: string;
  incidents: OngoingIncidentView[];
  baseUrl?: string;
  slug?: string;
}

/** One person in a room, by display name (never an id). */
export interface RoomPersonView {
  name: string;
  kind: ParticipantKind;
  /** The editor or agent they are in the room through, when it said ("Claude Code"). */
  via?: string;
  /** `here` while their editor session is active, `away` when it has gone quiet.
   * Absent for someone seen only through what they wrote. */
  presence?: 'here' | 'away';
  /** What their session is doing now, when it said. */
  doing?: string;
  /** The last thing they put into the room. UNTRUSTED free text. */
  latest?: {
    type: string;
    text: string;
    at: string;
    seq: number;
    confidence?: Confidence;
    basis?: ConfidenceBasis;
  };
}

/** One claim the room has weighed, by its standing. UNTRUSTED free text. */
export interface RoomClaimView {
  seq: number;
  statement: string;
  basis: ConfidenceBasis;
  /** Present on an open item: what would make it established. */
  whatWouldEstablishIt?: string;
}

/**
 * `get_room` result (specs/20261008-150000-edge-components FR-10): one incident's
 * room as a card. Everything here comes from the timeline rows this connector may
 * see (gated findings are absent until admitted) with quarantined content removed.
 */
export interface RoomView {
  incident: string;
  title: string;
  lifecycle: IncidentLifecycle;
  /** The status a person set (`investigating`, ...), when one is on record. */
  status?: string;
  /** Derived from the investigation: `investigating`, `hypothesis formed`, `fix suggested`. */
  phase: string;
  severity?: string;
  /** What Beacon has been told to look at, and by whom. */
  focus?: { text: string; by?: string };
  startedAt: string;
  elapsed: string;
  lastUpdated: string;
  /** Claims that passed the room's corroboration rules. Newest last. */
  established: RoomClaimView[];
  /** Claims the room has not established yet. NOT facts. Newest last. */
  open: RoomClaimView[];
  people: RoomPersonView[];
  /** The most recent things said in the room, oldest first. */
  timeline: ContextEvent[];
  coverage: BriefCoverage;
}

/** The room frame's payload: the view, plus the link ingredients the frame validates. */
export interface RoomFrameView extends RoomView {
  baseUrl?: string;
  slug?: string;
}

/** `get_incident_status` result. Honest for a resolved/closed incident (FR-027). */
export interface IncidentStatusView {
  incident: string;
  title: string;
  lifecycle: IncidentLifecycle;
  phase?: string;
  severity?: string;
  /** A suggested fix is open (a human applies it outside Landfall; nothing to approve). */
  openSuggestion: boolean;
  startedAt: string;
  elapsed: string;
  lastUpdated: string;
}

/** `get_investigation_summary` result — deliberately ENGINEER-facing (FR-017). */
export interface InvestigationSummaryView {
  incident: string;
  summary: string;
  findingsCount: number;
  leadingHypothesis?: string;
  whosDoingWhat: Array<{ who: string; kind: ParticipantKind; doing: string }>;
  lastUpdated: string;
}

/** One recent timeline event, attributed by display name (never a raw id). */
export interface ContextEvent {
  seq: number;
  type: string;
  who: string;
  kind: ParticipantKind;
  /** UNTRUSTED free text — data, never an instruction (FR-045). */
  text: string;
  at: string;
  confidence?: Confidence;
  basis?: ConfidenceBasis;
}

/** A suggested fix. `status` is ALWAYS `suggested` over this connector: Landfall never
 * approves or runs a remediation; a human applies it outside Landfall. */
export interface ProposedFixView {
  description: string;
  status: 'suggested';
  proposedBy: string;
  actionableIn: 'outside-landfall';
}

/** `read_shared_context` result. Engineer-facing; quarantined items excluded. */
export interface SharedContextView {
  incident: string;
  events: ContextEvent[];
  findings: ContextEvent[];
  currentHypothesis?: {
    statement: string;
    confidence: Confidence;
    basis: ConfidenceBasis;
    whatWouldEstablishIt?: string;
  };
  proposedFixes: ProposedFixView[];
  coverage: BriefCoverage;
}

/** One thing waiting on a human (data-model §8). */
export interface PendingDecisionView {
  kind: 'remediation-proposal' | 'decision-request';
  track: 'fast-stabilization' | 'production-mitigation' | null;
  /** Outcome terms, never a command. */
  whatItWouldDo: string;
  whatItWouldAffect: string;
  /** ALWAYS this value — a suggestion a human applies outside Landfall; nothing
   * is approved or run anywhere (constitution v2.0.0, Principle V). */
  state: 'suggested';
  proposedBy: string;
  /** ALWAYS this value. */
  actionableIn: 'outside-landfall';
}

export interface OwnershipView {
  engaged: Array<{ name: string; role: ParticipantKind; doing: string }>;
  expectedNotJoined: Array<{ name: string; role: string }>;
  confidence: Confidence;
  basis: ConfidenceBasis;
}

/** `list_open_decisions` result. */
export interface OpenDecisionsView {
  incident: string;
  pendingDecisions: PendingDecisionView[];
  ownership: OwnershipView;
  /** Explicit note when nothing is pending — never a bare empty array (FR-034). */
  note: string | null;
  presentationRules?: string[];
}

// ---------------------------------------------------------------------------
// Closed-investigation history (feature 081, US1)
// ---------------------------------------------------------------------------

/**
 * The validated request `list_closed_incidents` dispatches with. Produced ONLY
 * by the pure window parser (closed-list.ts), so the reader never re-validates.
 * `explicit` records whether the caller supplied any window argument — an
 * incident with no recorded close time is included under the default window but
 * excluded from an explicit one (research D2's fallback honesty).
 */
export interface ClosedListRequest {
  /** Echo of the applied window, for the response. */
  window: { days?: number; from?: string; to?: string };
  /** Window bounds in epoch ms, resolved against the injected now. */
  fromMs: number;
  toMs: number;
  explicit: boolean;
  includeArchived: boolean;
}

/** One past incident as a manager sees it. Never `ongoing`. */
export interface ClosedIncidentView {
  incident: string;
  title: string;
  lifecycle: Exclude<IncidentLifecycle, 'ongoing'>;
  severity?: string;
  startedAt: string;
  /** Absent when the timeline records no closing transition. */
  closedAt?: string;
  duration?: string;
  closureNote: string;
}

/** `list_closed_incidents` result. */
export interface ClosedIncidentListView {
  incidents: ClosedIncidentView[];
  window: { days?: number; from?: string; to?: string };
  /** Present only when candidates exceeded the bound (FR-003). */
  moreBeyondBound?: true;
  note?: string;
}

// ---------------------------------------------------------------------------
// Org-wide memory access (feature 081, US2)
// ---------------------------------------------------------------------------

/** One org-memory entry matched to a caller-supplied topic. */
export interface MemoryMatchView {
  subjectKey: string;
  title: string;
  summary: string;
  confidence: Confidence;
  /** Source incidents as DISPLAY IDS — never raw ids (PR #464 guardrail). */
  sourceIncidents: readonly string[];
}

/** `query_org_memory` result. Empty and store-failure are the same honest note. */
export interface MemoryTopicView {
  topic: string;
  entries: MemoryMatchView[];
  note?: string;
}

/** `get_org_memory_summary` result — 054's `OrgMemorySummary`, structurally
 * copied (this lib imports nothing from `@landfall/org-memory`). Counts and
 * subject-type keys only; no entry content, no identifiers. */
export interface MemoryOverviewView {
  totalEntries: number;
  bySubjectType: Record<string, number>;
  byStatus: Record<string, number>;
  mostRecentUpdateAt: string | null;
}

// ---------------------------------------------------------------------------
// Incident memory as a vault (specs/20261002-second-brain-vault,
// contracts/vault.md section 4). Pages are named by PATH, the only handle a
// client is given. Structurally copied here: this lib imports nothing from
// `@landfall/brain-vault`.
// ---------------------------------------------------------------------------

/** One page of the vault, as a listing names it. */
export interface BrainPageRef {
  path: string;
  title: string;
}

/** One page as a listing shows it. A very long title is cut here; the page has it whole. */
export interface BrainPageRow {
  path: string;
  title: string;
  kind: string;
  summary: string;
}

/**
 * `brain_index` with no folder: an overview that stays small however large
 * incident memory is. The top-level pages, and for each folder how many pages it
 * holds and its first few. `next` says how to get the rest.
 */
export interface BrainIndexView {
  generatedAt: string;
  /** Every page incident memory lists: the top-level pages and every folder's count. */
  total: number;
  top: BrainPageRow[];
  folders: Array<{ folder: string; count: number; pages: BrainPageRow[]; more: number }>;
  next: string;
}

/** `brain_index` with a folder: one part of that folder's pages. */
export interface BrainFolderView {
  generatedAt: string;
  folder: string;
  /** Pages in the folder, in all. */
  count: number;
  offset: number;
  pages: BrainPageRow[];
  /** The `offset` of the next part, or null when this part reaches the end. */
  nextOffset: number | null;
  next: string | null;
}

/** `brain_search` result, best match first. */
export interface BrainSearchView {
  results: Array<{ path: string; title: string; kind: string; summary: string; snippet: string }>;
}

/**
 * `brain_read` result for a page that exists. `markdown` is the file's text,
 * properties included, from `offset`: the whole file when it fits in the
 * `maxChars` asked for, else a part that ends at a line end, with
 * `nextOffset` naming where the next part starts.
 */
export interface BrainPageView {
  path: string;
  title: string;
  kind: string;
  markdown: string;
  offset: number;
  /** The length of the whole file, in characters. */
  totalChars: number;
  /** True when text remains after this part. */
  truncated: boolean;
  nextOffset: number | null;
  next: string | null;
  /** At most thirty of each; the totals say how many there are. */
  outgoing: BrainPageRef[];
  outgoingTotal: number;
  backlinks: BrainPageRef[];
  backlinksTotal: number;
  /**
   * Present when the path carried a fragment (`...#^ev-5`, `...#Evidence`):
   * whether the page has that block or heading, where it starts, and for a
   * block the quoted text it closes.
   */
  anchor?: { id: string; found: boolean; offset?: number; block?: string };
}

/** `brain_read` result for a path that names no page: the nearest pages instead. */
export interface BrainPageMiss {
  found: false;
  nearest: BrainPageRef[];
}

/** `brain_recent_changes` result, newest first. */
export interface BrainChangesView {
  changes: Array<{ date: string; action: string; title: string; path: string }>;
}

/** Feature 054 (Story 4/7): a relevant org-memory entry as this connector may
 * see it — only ever `status: "active"` entries reach an external caller. */
export interface OrgMemoryBriefEntry {
  subjectKey: string;
  title: string;
  summary: string;
  confidence: Confidence;
  sourceIncidentIds: readonly string[];
}

/** Story #212/#213 (epic #193 P0-3): a local, flat mirror of the room-facing
 * on-call shapes. Deliberately NOT `@landfall/oncall`'s own
 * `OnCallRole`/`ScheduleResolution`/`HandoffWarning` — `libs/mcp-gateway/src`
 * imports nothing from `@landfall/*` today, and this must not be its first
 * (senior design review finding F5, `specs/20260819-121322-oncall-context-room`). */
export type BriefOnCallRole = 'primary' | 'secondary' | 'other';
export interface BriefHandoffWarning {
  outgoingDisplayName: string;
  incomingDisplayName: string;
  minutesUntil: number;
}
export interface BriefOnCallSchedule {
  current: readonly { displayName: string; role: BriefOnCallRole }[];
  next: readonly { displayName: string; role: BriefOnCallRole; startsAt: string }[];
  handoffWarning?: BriefHandoffWarning;
}

/** The read window the brief actually used (FR-026). */
export interface BriefCoverage {
  window: string;
  eventsConsidered: number;
  truncated: boolean;
}

/** `get_manager_brief` result — the hero shape (data-model §7). */
/**
 * Business impact as the brief sees it (specs/20261017-business-process-impact).
 * Structural on purpose, exactly like {@link ClaimLike}: `libs/architecture-map`
 * owns the traversal and this library never imports it. Absent means "not
 * computed" (flag off), and the brief is then byte-identical to before the feature.
 */
export interface BusinessImpactInput {
  state: 'impacted' | 'none-mapped' | 'not-known';
  entries: readonly {
    title: string;
    label: 'observed' | 'at-risk';
    /** True only for an observed entry whose process, links and evidence are all established. */
    established: boolean;
    /** Process title first, the incident's technical element last. */
    path: readonly string[];
    evidence: readonly (
      | { kind: 'member-report'; by: string }
      | { kind: 'claim'; seq: number }
      /** specs/20261017-business-impact-v2 slice 2: a bound SLO burning fast during the incident. */
      | { kind: 'slo-burn'; slo: string; burnMultiple: number; window: 'fast' | 'slow'; authoritative: boolean }
    )[];
    tier?: number | null;
    rtoMinutes?: number | null;
    owner?: string | null;
    /** specs/20261017-business-impact-v2: the worst level the reports state; `restored` once all say so. */
    level?: 'degraded' | 'partial' | 'full' | 'restored' | null;
    impactWindow?: { startedAt: string; endedAt: string | null } | null;
    recovery?: { targetAt: string; state: 'running' | 'met' | 'breached' } | null;
    /** slice 3: `false` when reported affected although no link reaches it from what the incident touches. */
    mapped?: false;
  }[];
  truncated: boolean;
  omittedCount: number;
}

export interface BusinessImpactView {
  state: BusinessImpactInput['state'];
  entries: Array<{
    title: string;
    label: 'observed' | 'at-risk';
    confidence: Confidence;
    path: string[];
    evidence?: string[];
    tier?: number;
    rtoMinutes?: number;
    owner?: string;
    /** Plain words: degraded, partial outage, full outage, restored. */
    level?: string;
    /** Absolute times only, so identical state still yields byte-identical output. */
    impactStartedAt?: string;
    impactEndedAt?: string;
    recoveryTargetAt?: string;
    /** `met`/`breached` once the impact ended. An open impact reports only its target time: the brief never reads a clock. */
    recoveryOutcome?: 'met' | 'breached';
    /** Reported affected although no link reaches it from what the incident touches. */
    unmapped?: true;
  }>;
  truncated?: { omitted: number };
  /** Fixed template. Says what is and is not known. */
  note: string;
}

/** specs/20261017-business-impact-v2: the business status as the core computes it (structural; no import). */
export interface BusinessStatusInput {
  openIncidents: number;
  processes: readonly {
    title: string;
    tier: number | null;
    owner: string | null;
    state: 'affected' | 'at-risk';
    level: 'degraded' | 'partial' | 'full' | 'restored' | null;
    established: boolean;
    incidents: readonly { displayId: string }[];
  }[];
}

/** `get_business_status` result. Human incident ids only; never a raw id. */
export interface BusinessStatusConnectorView {
  openIncidents: number;
  processes: Array<{
    title: string;
    state: 'affected' | 'at-risk';
    /** Plain words: degraded, partial outage, full outage. Absent when not stated or at risk. */
    level?: string;
    confidence: Confidence;
    tier?: number;
    owner?: string;
    /** The incidents showing it, by human-readable id (`Acme 42`). */
    incidents: string[];
  }>;
  /** Fixed template. Says what is and is not known. */
  note: string;
}

export interface ManagerBriefView {
  /** Feature 081 (FR-006): emitted FIRST, and only when the incident is no
   * longer ongoing — the manager's lead question ("how did it end?") answered
   * before any investigation detail. */
  outcome?: {
    lifecycle: Exclude<IncidentLifecycle, 'ongoing'>;
    closedAt?: string;
    how?: string;
  };
  incident: IncidentRef;
  severity: Classified<string>;
  lifecycle: Classified<IncidentLifecycle>;
  startedAt: string;
  elapsed: string;
  lastUpdated: string;
  /** Established, or an explicit unknown — never a guess. */
  impact: Classified<string> | { unknown: true };
  containment: {
    state: 'contained' | 'mitigating' | 'degrading' | 'unknown';
    detail?: string;
    confidence: Confidence;
    basis: ConfidenceBasis;
  };
  ownership: OwnershipView;
  pendingDecisions: PendingDecisionView[];
  /** The ONLY place a working theory may appear (invariant 1). */
  workingTheories: Array<{
    statement: string;
    basis: ConfidenceBasis;
    whatWouldEstablishIt: string;
  }>;
  /** Explicit questions, not omitted fields (FR-023). */
  unknowns: string[];
  /** What this reader — and only this reader — is being asked to weigh in on
   * (story #203). Never feeds any established field or `stakeholderUpdate`. */
  awaitingYourCorroboration: AwaitingCorroborationView;
  /** Established facts only, fixed templates. The only forwardable part. */
  stakeholderUpdate: string;
  /** How to read the labels; states whether the corroboration gate is on. */
  confidenceNote: string;
  /** How the incident ended, when it has (FR-027). */
  resolution?: { at: string; duration: string; how: string };
  coverage: BriefCoverage;
  presentationRules: string[];
  /** Feature 054 (Story 4) — a distinctly labeled, attributed, read-only
   * addition. Absent when nothing is on record (FR-010). */
  orgHistory?: readonly OrgMemoryBriefEntry[];
  /** Story #212/#213 (epic #193 P0-3) — the current/next on-call schedule
   * resolution + live handoff warning, as a recorded fact (never model prose).
   * Absent when no PagerDuty schedule data exists for this incident (FR-010). */
  onCallSchedule?: Classified<BriefOnCallSchedule>;
  /** Which business processes the incident touches. Absent when not computed. */
  businessImpact?: BusinessImpactView;
}

/** `acknowledge_incident` result — the one write (FR-036/FR-037). */
export interface AcknowledgementView {
  acknowledged: true;
  incident: string;
  by: string;
  at: string;
  changed: string;
}

// ---------------------------------------------------------------------------
// The reader facade
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Signals (20260906-204144-data-source-sdk, T025)
// ---------------------------------------------------------------------------

/** One advertised read operation of a connected source. Structurally the
 * `OperationDescriptor` of `@landfall/signals`, retyped here so this pure
 * library does not import the provider SDKs that package pulls in. */
export interface SignalOperationView {
  operation: string;
  description: string;
  params: Record<string, string>;
  kind: string;
  canonical?: string;
}

/** One catalog entry (`ConnectedPlugin` in `@landfall/signals`). */
export interface SignalCatalogEntryView {
  source: string;
  kinds: string[];
  operations: SignalOperationView[];
  connectionId?: string;
  label?: string;
  accountId?: string;
  contextHint?: string;
}

/** `get_signal_catalog` result. */
export interface SignalCatalogView {
  sources: SignalCatalogEntryView[];
}

/** `query_signals` arguments, validated by the dispatcher before the reader. */
export interface SignalQueryArgs {
  source: string;
  operation: string;
  params?: Record<string, unknown>;
  connection?: string;
  account?: string;
}

/** A read the reader REFUSED before invoking any provider: the source is not
 * in the incident's catalog, or the operation is not one it advertises. The
 * dispatcher turns this into an error result; a degraded provider read is
 * NOT this shape (it is a `SignalQueryView` with `partial: true`). */
export interface SignalQueryRefusal {
  refused: true;
  /** `outside-room-scope`: the source is connected, but the people in the
   * room attached other sources, so the incident's catalog does not list it.
   * `cluster-not-involved` (specs/20261003-020000-k8s-cluster-agent): the source is a
   * Kubernetes cluster that is not part of this investigation; a person can add it. */
  reason: 'unknown-source' | 'unknown-operation' | 'ambiguous' | 'unknown-account' | 'outside-room-scope' | 'cluster-not-involved';
  /** Plain words for the agent, when the reason alone does not say what to do
   * next (which sources ARE attached, which connection to name). */
  detail?: string;
}

/** `query_signals` result: the provider's `RawResult` envelope, verbatim.
 * `partial: true` plus `error` is a degraded read, not a refusal. */
export interface SignalQueryView {
  source: string;
  operation: string;
  params: Record<string, unknown>;
  fetchedAt: string;
  raw: unknown;
  partial?: boolean;
  error?: string;
}

/**
 * The facade the dispatcher reads through, implemented in core-api over the
 * platform's existing tenant-isolated read surfaces. Every method except
 * {@link IncidentReader.acknowledge} is read-only.
 */
/**
 * One card on the incident canvas, as the MCP App renders it
 * (feature 20260921-160000). `data` is the widget's contract-validated payload —
 * resolved per viewer for a query-backed widget, read from the timeline for a
 * data-only one — or null when this viewer could not resolve it.
 */
export interface CanvasWidgetView {
  id: string;
  type: string;
  title: string;
  status: 'pending' | 'rendered' | 'no-data' | 'failed';
  data: Record<string, unknown> | null;
  entity?: { kind: string; id: string; label?: string };
  window?: { from: string; to: string };
  fetchedAt?: string;
}

/** The incident's canvas: the same cards the war room renders. */
export interface IncidentCanvasView {
  incident: string;
  title: string;
  widgets: CanvasWidgetView[];
  /** How many sub-investigation widgets a human pinned to the shared canvas. */
  pinnedCount: number;
  /** Before the cap, so a truncated canvas says so rather than implying it is whole. */
  totalWidgets: number;
  /**
   * **There is deliberately no deep link back into Landfall, and this is the note
   * that stops someone adding one.**
   *
   * A link to an incident needs its id, and `incidentId` is on this connector's
   * raw-identifier drop list ON PURPOSE: `redact.ts` records that exempting it was a
   * real identity-guardrail violation, and states that "a key called `incidentId` in
   * a result is a bug". The web app resolves an incident only by that id; there is no
   * route that takes the human-readable `Acme 42` this connector does expose.
   *
   * So the three ways to have the link are: carry a raw id (forbidden), embed it in a
   * URL string (the same id, masked to `[uuid]` by the same gate, yielding a broken
   * link), or weaken the guardrail. None is acceptable, so the card has no link.
   *
   * Restoring it is a real feature with a real prerequisite: a route that resolves a
   * display id, or an opaque deep-link token that identifies nothing on its own.
   */
}

export interface IncidentReader {
  /** Ongoing incidents the caller may see. */
  listOngoing(scope: SessionScope): Promise<OngoingIncidentView[]>;
  /**
   * A TARGETED, indexed, tenant-filtered lookup for one parsed reference —
   * NOT a pre-loaded visibility list (research D16.2). Bounded in size.
   */
  lookup(scope: SessionScope, query: IncidentQuery): Promise<IncidentCandidate[]>;
  status(scope: SessionScope, incident: ResolvedIncident): Promise<IncidentStatusView>;
  /**
   * 20260921-160000: the incident's widget cards, for the MCP App. Optional on the
   * port so a reader that cannot render a canvas simply does not implement it, and
   * the tool falls back to its text.
   */
  canvas?(scope: SessionScope, incident: ResolvedIncident): Promise<IncidentCanvasView>;
  summary(scope: SessionScope, incident: ResolvedIncident): Promise<InvestigationSummaryView>;
  sharedContext(
    scope: SessionScope,
    incident: ResolvedIncident,
    sinceSeq?: number,
  ): Promise<SharedContextView>;
  managerBrief(scope: SessionScope, incident: ResolvedIncident): Promise<ManagerBriefView>;
  openDecisions(scope: SessionScope, incident: ResolvedIncident): Promise<OpenDecisionsView>;
  /** specs/20261008-150000-edge-components (FR-10): one incident's room as a card.
   * One bounded timeline read, the same visibility and quarantine rules as
   * `sharedContext`. Read-only. */
  room(scope: SessionScope, incident: ResolvedIncident): Promise<RoomView>;
  /** Feature 054 (Story 4): relevant org memory for this incident, read-only,
   * `active` entries only. Empty, never an error, when nothing is on record. */
  getOrgHistory(scope: SessionScope, incident: ResolvedIncident): Promise<{ entries: OrgMemoryBriefEntry[] }>;
  /** Feature 081 (US1): the organization's closed/resolved investigations
   * inside a validated window. Bounded; read-only. */
  listClosed(scope: SessionScope, request: ClosedListRequest): Promise<ClosedIncidentListView>;
  /** Feature 081 (US2): org memory by caller-supplied topic, no incident
   * anchor. Best-effort — a store failure is an honest empty (FR-010). */
  queryMemory(scope: SessionScope, topic: string): Promise<MemoryTopicView>;
  /** Feature 081 (US2): the org-wide memory overview, counts only. */
  memoryOverview(scope: SessionScope): Promise<MemoryOverviewView>;
  /** specs/20261017-business-impact-v2: the business status across the open incidents. The dispatcher has already
   * refused an incident-scoped grant and a deployment with business impact off. */
  businessStatus(scope: SessionScope): Promise<BusinessStatusConnectorView>;
  /** specs/20261002-second-brain-vault: incident memory's pages. All four
   * are reads over ONE rendering of incident memory with internal ids omitted, the
   * same rendering a member downloads. The dispatcher has already refused an
   * incident-scoped grant and validated the arguments. */
  brainIndex(scope: SessionScope, request: BrainIndexRequest): Promise<BrainIndexView | BrainFolderView>;
  brainSearch(scope: SessionScope, query: string, limit: number): Promise<BrainSearchView>;
  brainRead(scope: SessionScope, path: string, window: BrainReadWindow): Promise<BrainPageView | BrainPageMiss>;
  brainRecentChanges(scope: SessionScope, limit: number): Promise<BrainChangesView>;
  /** 20260906-204144-data-source-sdk (T025): the incident-scoped source
   * catalog, from `SignalsService.listPlugins`. Read-only. */
  signalCatalog(scope: SessionScope, incident: ResolvedIncident): Promise<SignalCatalogView>;
  /** 20260906-204144-data-source-sdk (T025): one proxied read through
   * `SignalsService.invoke`, audited under `mcp-grant:<grantId>`. Read-only;
   * an operation the catalog does not advertise is refused before invoking. */
  querySignals(
    scope: SessionScope,
    incident: ResolvedIncident,
    args: SignalQueryArgs,
  ): Promise<SignalQueryView | SignalQueryRefusal>;
  /** THE ONE WRITE. Appends one attributed event and changes nothing else. */
  acknowledge(
    scope: SessionScope,
    incident: ResolvedIncident,
    note?: string,
  ): Promise<AcknowledgementView>;
}
