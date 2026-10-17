// postmortem.ts — the postmortem draft PROJECTION (feature 008). Pure + total: a
// fold of the incident timeline into a structured, attributed draft. Deterministic
// (same events → same draft), reconstructable (IV), and it never fabricates content
// when data is absent. Reads the vocabularies of 004 (findings/hypotheses), 005
// (agent.widget.*), 006 (edge.*), and 007 (remediation.*).

import {
  buildConsideredNotAdmitted,
  buildDecisions,
  buildMainContextSection,
  buildWrongContextSummary,
  deriveEngagementOpen,
  displayOf,
  isClaimEvent,
  isProposalEvent,
  isVettingEvent,
  onAuthorsSide,
  projectClaims,
  projectGovernance,
  projectProposals,
  projectVetting,
  type AdmissionPolicy,
  type Claim,
  type ClaimsProjection,
  type GateMode,
  type GovernanceRosterInput,
  type VettingProjection,
} from '@landfall/vetting';
// Landfall Edge T182/T183: the `ruledOut` and `ownership` section builders live
// in the lib that owns `line.*`/`LineClaim`, exactly as the vetting sections
// above live in the lib that owns claims. This file FOLDS them; it never
// re-derives who held a line or what was ruled out — a second fold would be a
// second answer to a question the arbitration exists to have one answer to.
import {
  buildOwnershipSection,
  buildRuledOutSection,
  LINE_EVENT_TYPES,
} from '@landfall/edge-consolidation';
// feature 113: reuse @landfall/artifacts' existing projection verbatim rather
// than re-deriving a second one — same cross-lib-reuse pattern as the
// @landfall/vetting import above.
import { projectArtifacts, type ArtifactView } from '@landfall/artifacts';
import {
  SCRIBE_EVENT_TYPES,
  type BusinessImpactRecordSection,
  type Hypothesis,
  type OnCallSection,
  type ParticipantSection,
  type PostmortemDraft,
  type RemediationLedgerEntry,
  type EstablishedFinding,
  type ScribeEvent,
  type TimelineEntry,
  type VoiceSpeakerRollup,
  type VoiceSummarySection,
  type WidgetEntry,
  type ConsideredNotAdmittedSection,
  type WrongContextSection,
  type DecisionsSection,
  type OwnershipSection,
  type RuledOutSection,
  type MainContextSection,
  type PinnedEntry,
  BEACON_NAME,
  PINNED_GATED_TEXT,
  UNNAMED_ACTOR,
} from './types';
import {
  alertSourceName,
  actorLine,
  declarationText,
  describeSeverityChange,
  describeStatusChange,
  describeTimelineKind,
  readerName,
} from './readable';

function s(v: unknown): string {
  return v == null ? '' : String(v);
}

/** A trimmed non-empty string, or undefined. */
function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/** A person's name as the record prints it ({@link readerName}: a bare email
 * reads as its local part), or undefined when there is none. Every display
 * name the fold takes from a payload goes through this or `readerName`. */
function personName(v: unknown): string | undefined {
  return readerName(v) || undefined;
}

// ── 2026-09-28 readable record: who acted, as a reader knows them ──────────
//
// The timeline used to carry `actor: humanActorId` for every responder's entry
// and the page printed it, so a reader saw a user id where a name belonged.
// Every entry now also carries `actorName` (and `agentLabel` when a person's
// agent acted), resolved from the names the timeline itself carries. The fold
// stays pure: no roster lookup, the same index T186's ledger already reads.

/** The actor fields an event payload may carry (edge-consolidation's `ActorRef`). */
interface ActorFields {
  humanActorId?: string;
  agentInstanceId?: string;
  displayName?: string;
  edgeAgentLabel?: string;
  kind?: string;
}

const DIAGNOSIS_AGENT_ID = 'diagnosis-agent';
/** `@landfall/vetting`'s `VERIFICATION_ACTOR`: the platform re-checking data. */
const VERIFICATION_AGENT_ID = 'verification-service';
/** Where the platform, not a person, moved the record: an automatic admission,
 * a status change a system process made. */
const PLATFORM_NAME = 'Landfall';

function actorFieldsOf(p: Record<string, unknown> | undefined): ActorFields {
  const q = p ?? {};
  const out: ActorFields = {};
  const h = str(q['humanActorId']);
  const a = str(q['agentInstanceId']);
  // One person, one name: the chat and status stamps carry a member's full
  // email where their edge events carry its local part (see `readerName`).
  const d = personName(q['displayName']);
  const l = str(q['edgeAgentLabel']);
  const k = str(q['kind']);
  if (h) out.humanActorId = h;
  if (a) out.agentInstanceId = a;
  if (d) out.displayName = d;
  if (l) out.edgeAgentLabel = l;
  if (k) out.kind = k;
  return out;
}

function isParticipantKind(k: string | undefined): k is 'member' | 'guest' | 'agent' {
  return k === 'member' || k === 'guest' || k === 'agent';
}

/**
 * The reader-facing name for an actor, never a raw id: "Beacon" for the
 * diagnosis agent; a person's display name; and, when a person's coding agent
 * acted, that agent's label beside it.
 *
 * An agent actor (a vote or claim a responder's agent made, `kind: 'agent'`)
 * carries the person's display name in production but the agent's own label in
 * some callers, so the name the rest of the timeline gave the person wins, and
 * a display name equal to the agent label is never taken for a person.
 */
function readerActor(
  a: ActorFields | undefined,
  names: ReadonlyMap<string, string>,
): { actorName?: string; agentLabel?: string } {
  if (!a) return {};
  if (a.humanActorId === DIAGNOSIS_AGENT_ID || (!a.humanActorId && a.agentInstanceId === DIAGNOSIS_AGENT_ID)) {
    return { actorName: BEACON_NAME };
  }
  if (!a.humanActorId && a.agentInstanceId === VERIFICATION_AGENT_ID) return { actorName: PLATFORM_NAME };
  const indexed = a.humanActorId ? names.get(a.humanActorId) : undefined;
  const label = a.edgeAgentLabel;
  let name: string | undefined;
  let agentLabel: string | undefined;
  if (a.kind === 'agent') {
    name = indexed || (a.displayName && a.displayName !== label ? a.displayName : undefined);
    agentLabel = label || (a.displayName && a.displayName !== name ? a.displayName : undefined);
  } else {
    name = a.displayName || indexed;
    // An edge contribution: the person's agent (their agentInstanceId) posted it.
    agentLabel = a.agentInstanceId ? label : undefined;
  }
  return {
    ...(name ? { actorName: name } : {}),
    ...(agentLabel && agentLabel !== name ? { agentLabel } : {}),
  };
}

/** Who suggested a fix a configured lifecycle step proposed, as the war
 * room's suggestion card names it. */
const WORKFLOW_SUGGESTER = 'A workflow step';

/**
 * The ledger key for a suggestion from a responder's own coding agent
 * (`edge.action.proposed`, the CLI's `propose_action`). Those never had a
 * `remediationId`; the record that one was applied names its seq instead.
 */
export function agentSuggestionKey(seq: number): string {
  return `agent-suggestion-${seq}`;
}

/** A ledger row's suggestion fields only (who suggested what, when), for a
 * record that names this exact version later. */
function suggestionSnapshot(row: RemediationLedgerEntry): RemediationLedgerEntry {
  return {
    remediationId: row.remediationId,
    ...(row.description ? { description: row.description } : {}),
    status: 'proposed',
    ...(row.sourceSeq !== undefined ? { sourceSeq: row.sourceSeq } : {}),
    ...(row.origin ? { origin: row.origin } : {}),
    ...(row.suggestedBy ? { suggestedBy: row.suggestedBy } : {}),
    ...(row.suggestedByActorId ? { suggestedByActorId: row.suggestedByActorId } : {}),
    ...(row.suggestedAt ? { suggestedAt: row.suggestedAt } : {}),
    ...(row.track ? { track: row.track } : {}),
  };
}

/** A Beacon lane with nothing evidence-backed in it (the dual-track `none`
 * proposal). Nothing was suggested, so it is not a ledger row. */
function isNoActionSuggestion(p: Record<string, unknown>): boolean {
  return p.insufficientEvidence === true || p.kind === 'none' || p.dryRunPreview === '(no action)';
}

/**
 * Research R15 / feature 20260921-101054-war-room-chat-context: fold
 * `chat.reaction {kind: 'pin', remove?}` into `targetSeq → who still holds a
 * pin on it`, mirroring `libs/warroom-ui/src/lib/projections/reactions.ts`'s
 * `projectReactions` narrowed to the one kind this record needs. A target
 * with no remaining pinner is dropped, exactly as the live fold drops it.
 */
function foldLivePins(events: ScribeEvent[]): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  const ordered = events
    .filter((e) => e.type === 'chat.reaction' && typeof e.seq === 'number')
    .sort((a, b) => (a.seq as number) - (b.seq as number));
  for (const e of ordered) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const target = p['targetSeq'];
    if (typeof target !== 'number' || p['kind'] !== 'pin') continue;
    const actor =
      (typeof e.actorId === 'string' && e.actorId) ||
      (typeof p['humanActorId'] === 'string' ? (p['humanActorId'] as string) : '');
    if (!actor) continue;
    if (p['remove'] === true) {
      const set = out.get(target);
      set?.delete(actor);
      if (set && set.size === 0) out.delete(target);
      continue;
    }
    (out.get(target) ?? (out.set(target, new Set()), out.get(target)!)).add(actor);
  }
  return out;
}

const PINNED_TEXT_KEYS = ['text', 'summary', 'headline', 'statement', 'hypothesis', 'title'] as const;

/** The pinned row's own words — the same field-priority order the live
 * Context-tab entry reads (`pinnedText` in `pinned.ts`), unshortened here
 * because this is the permanent record, not a one-line pill. */
function pinnedTargetText(e: ScribeEvent): string {
  const p = e.payload ?? {};
  for (const k of PINNED_TEXT_KEYS) {
    const v = p[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return e.type;
}

/** Who wrote the pinned row — the SAME resolution `@landfall/vetting`'s
 * `resolveActor` uses (`claims.ts`'s `fallbackName`): an explicit display
 * name, an edge agent label, the `diagnosis-agent` special case, then a role
 * label. Never a raw id (invariant 16). */
function resolveTargetAuthor(e: ScribeEvent): string {
  const p = e.payload ?? {};
  // A chat message's stamp may be the sender's full email (see `readerName`).
  const explicitName = readerName(p['displayName']);
  const edgeAgentLabel = typeof p['edgeAgentLabel'] === 'string' ? (p['edgeAgentLabel'] as string).trim() : '';
  const isAgentActor = e.actorType === 'system' || p['kind'] === 'agent' || e.type.startsWith('agent.');
  return (
    explicitName ||
    edgeAgentLabel ||
    (e.actorId === 'diagnosis-agent' ? BEACON_NAME : '') ||
    (isAgentActor ? 'Agent' : 'Participant')
  );
}

/**
 * The postmortem-side half of BLOCKING 2 (2026-09-21 review, research R15):
 * every row still pinned as of this timeline read, with the SAME admission
 * gating `libs/warroom-ui/src/governance/pinned.ts`'s `projectPinned`
 * enforces on the live Context tab — an un-admitted `claim.staged` target
 * never contributes its raw text (or its author) to this record.
 * `admittedClaimSeqs` is the fold's own `admittedSeqs` (built from the same
 * `@landfall/vetting` projection the headline and the appendix already use),
 * so the record can never disagree with itself about what was admitted.
 */
function buildPinnedEntries(
  events: ScribeEvent[],
  admittedClaimSeqs: ReadonlySet<number>,
): PinnedEntry[] {
  const pinners = foldLivePins(events);
  if (pinners.size === 0) return [];
  const bySeq = new Map<number, ScribeEvent>();
  for (const e of events) if (typeof e.seq === 'number') bySeq.set(e.seq, e);
  const out: PinnedEntry[] = [];
  for (const [targetSeq, actors] of pinners) {
    const target = bySeq.get(targetSeq);
    if (!target) continue;
    // The most recent still-live pin by one of the actors still holding one —
    // a re-pin is what the room now sees as "pinned by", not whoever pinned
    // it first (same "latest live pin wins" rule as `pinned.ts`).
    const pin = events
      .filter((e) => {
        if (e.type !== 'chat.reaction' || typeof e.seq !== 'number') return false;
        const p = (e.payload ?? {}) as Record<string, unknown>;
        const actor =
          (typeof e.actorId === 'string' && e.actorId) ||
          (typeof p['humanActorId'] === 'string' ? (p['humanActorId'] as string) : '');
        return p['targetSeq'] === targetSeq && p['kind'] === 'pin' && p['remove'] !== true && actors.has(actor);
      })
      .sort((a, b) => (b.seq as number) - (a.seq as number))[0];
    if (!pin) continue;
    const pp = (pin.payload ?? {}) as Record<string, unknown>;
    // `chat.reaction` is human-only: its stamp may be the full email.
    const pinnedBy = readerName(pp['displayName']) || 'Someone';
    const gated = target.type === 'claim.staged' && !admittedClaimSeqs.has(targetSeq);
    out.push({
      targetSeq,
      text: gated ? PINNED_GATED_TEXT : pinnedTargetText(target),
      ...(gated ? {} : { author: resolveTargetAuthor(target) }),
      pinnedBy,
      ...(pin.occurredAt ? { pinnedAt: pin.occurredAt } : {}),
      gated,
    });
  }
  return out.sort((a, b) => a.targetSeq - b.targetSeq);
}

/**
 * One admitted, non-hypothesis claim as the record names it (2026-09-28
 * room-trust fixes). "Admitted by" follows the same rules the Main context
 * section's entry trail uses (`@landfall/vetting`'s `findingItem`): an admin's
 * direct admission names the admin; otherwise the corroborators, excluding the
 * author and the human an agent author acts for, since neither counted toward
 * the bar. Display names only, via the same `displayOf` fallback.
 */
function toEstablishedFinding(c: Claim, names: ReadonlyMap<string, string>): EstablishedFinding {
  // 2026-09-28 readable record: the same reader-facing names the timeline
  // uses ("Beacon", "Dana Ops (Claude Code)"), falling back to the vetting
  // lib's role word rather than to an id when the timeline named nobody.
  const nameOf = (ref: Claim['author']): string => {
    const who = readerActor(actorFieldsOf(ref as unknown as Record<string, unknown>), names);
    return who.actorName || who.agentLabel ? actorLine(who) : readerName(displayOf(ref).displayName);
  };
  const admissions = c.history.filter((h) => h.state === 'admitted');
  const last = admissions.length ? admissions[admissions.length - 1] : undefined;
  let admittedBy: string[];
  if (last?.decidedBy) {
    admittedBy = [nameOf(last.decidedBy)];
  } else {
    const vouchers = (c.positions ?? [])
      .filter((p) => p.position === 'corroborate')
      .filter((p) => !onAuthorsSide(p.actor, c.author))
      .map((p) => nameOf(p.actor));
    admittedBy = [...new Set(vouchers)];
  }
  return {
    seq: c.seq,
    statement: c.statement,
    // Spec 20260929-230000: the words as written, for the page's brief; the
    // record's sentences keep reading `statement`. Redacted with the rest of
    // the record (scribe.service.ts serializeCapture).
    ...(c.statementText ? { statementText: c.statementText } : {}),
    claimClass: c.class,
    by: nameOf(c.author),
    admittedBy,
    at: last?.at || c.at,
  };
}

/**
 * What the `mainContext` section needs that the timeline does not carry
 * (shared-context governance T068).
 *
 * `projectGovernance` reads the tenant's gate mode (to name a gate-off entry as
 * such, FR-011/FR-028) and the joined-humans roster (FR-030's denominator for
 * an open proposal's bar). Neither is timeline data — the gate is a tenant
 * setting and the roster is a lease fold over "now" — so they are taken as
 * arguments, exactly as `displayId` is, rather than looked up. Defaults keep
 * the fold pure and deterministic: gate `on` (the release default, FR-027) and
 * an empty roster. `now` is likewise only ever supplied; the fold never reads
 * the clock, so an absent `now` derives nothing time-based.
 */
export interface PostmortemGovernanceOptions {
  /** `policy` added by feature 20260904-095747 (FR-016): the organization's
   * effective admission policy, so the record's entry reasons and bars are
   * computed against the same bars the live Context tab uses. */
  gate?: { mode: GateMode; gateEnabledAt?: string; policy?: AdmissionPolicy };
  roster?: GovernanceRosterInput;
  now?: string;
}

/**
 * What the headline and the "considered, not admitted" appendix need that the
 * timeline does not carry (feature 20260904-095747, D4, FR-013/FR-016).
 *
 * The same shape `projectClaims` takes in core-api (`AdmissionService`, the
 * org-memory extraction reactor): the EFFECTIVE gate (product switch AND tenant
 * mode), the tenant's policy, when the gate was switched on (grandfathering),
 * and the injected clock for decay. Absent, the fold uses `projectClaims`'s own
 * defaults (gate on, base policy, no decay), which is the conservative reading:
 * only a materialized `claim.admitted` counts. `GovernanceService.optionsFor`
 * supplies the real values, so the record and the Context tab never disagree
 * about what was in the main context.
 */
export interface PostmortemAdmissionOptions {
  gateEnabled: boolean;
  policy?: AdmissionPolicy;
  gateEnabledAt?: string;
  now?: string;
}

export interface BuildPostmortemOptions {
  governance?: PostmortemGovernanceOptions;
  admission?: PostmortemAdmissionOptions;
  /** specs/20261017-business-impact-v2 slice 3: copied into the record unchanged when present and non-empty. */
  businessImpact?: BusinessImpactRecordSection | null;
}

/** The three `reason` texts a considered hypothesis can carry when no claim
 * explains it in its own words (FR-014). Exported so the renderers and the
 * specs pin the same strings. */
export const HEADLINE_REASONS = {
  neverProposed: 'never proposed to the shared context',
  withdrawn: 'withdrawn from the shared context by its author',
  removed: 'removed from the shared context',
} as const;

/**
 * Build the current postmortem draft from an incident's timeline events.
 *
 * `displayId` is the incident's human-readable id (`"{organization} {number}"`,
 * feature 031) and is the ONLY identifier any presentation of this draft shows.
 * It is a PARAMETER rather than something folded out of the events because the
 * org name is current tenant state, not timeline data — taking it in keeps this
 * a pure, replayable fold (Principle IV) instead of adding a lookup. Omitting it
 * yields a draft with no display id, and the renderer degrades to a neutral
 * label; it never degrades to `incidentId`.
 */
export function buildPostmortem(
  incidentId: string,
  events: ScribeEvent[],
  displayId?: string,
  options?: BuildPostmortemOptions,
): PostmortemDraft {
  const hypotheses: Hypothesis[] = [];
  const timeline: TimelineEntry[] = [];
  // 2026-09-28 readable record: an entry's actor, resolved to a reader-facing
  // name AFTER the fold (a name can arrive later on the timeline than the
  // entry that needs it, the same reason T186 resolves the ledger at the end).
  const pendingActors = new Map<TimelineEntry, ActorFields>();
  // Corroborations, disputes and admissions: their words and noun come from
  // the claims projection, which exists only after the fold.
  const claimRows = new Map<
    TimelineEntry,
    { claimSeq: number; event: 'corroborated' | 'contested' | 'admitted'; trigger: string }
  >();
  // A remediation row's words name the suggestion, whose description may
  // arrive on a later event than the row; filled in after the fold.
  const remediationRows = new Map<
    TimelineEntry,
    { id: string; aside?: string; reason?: string }
  >();
  // A record of a suggestion applied outside Landfall: the suggestion it names
  // (by seq, else by id), its words when the fold already knew them, and what
  // was done. Its words are filled in after the fold when they were not.
  const appliedRows = new Map<
    TimelineEntry,
    { sourceSeq?: number; remediationId?: string; description?: string; aside?: string }
  >();
  // Every widget built in the room, Beacon's (`agent.widget.*`, keyed by
  // widgetId) and each responder's agent's (`edge.widget`, keyed by person and
  // title), with who built it; the first finished render of each of the
  // former, for its timeline row; and the seq each of the latter was last
  // shared at, so the latest share wins whatever the arrival order.
  const widgetBuilders = new Map<string, ActorFields>();
  const widgetFirstBuilt = new Map<string, { seq?: number; at?: string }>();
  const edgeWidgetSeq = new Map<string, number>();
  const widgets = new Map<string, WidgetEntry>();
  const participants = new Map<string, ParticipantSection>();
  // Each participant's display name AS THE PAYLOAD CARRIED IT, lowercased. A
  // participant's section now prints `readerName` of it (a bare email reads as
  // its local part), but the on-call section's "engaged" match compared the
  // raw value against a responder's email, and a normalized name alone would
  // stop matching there. Matching only; never printed.
  const participantRawNames = new Set<string>();
  const remediations = new Map<string, RemediationLedgerEntry>();
  // 2026-09-28: suggestion seq → its ledger key, so a record of a suggestion
  // applied outside Landfall that names only the suggestion's seq (every agent
  // suggestion, and any record whose client left `remediationId` out) still
  // lands on its row instead of being dropped.
  const ledgerKeyBySeq = new Map<number, string>();
  // suggestion seq → the ledger row as that suggestion first read, so a record
  // naming a version of a Beacon lane that a re-proposal has since replaced is
  // described by ITS words, never by the lane's current ones.
  const suggestionBySeq = new Map<number, RemediationLedgerEntry>();
  // ledger key → earlier versions of that lane someone recorded as applied.
  // Beacon keeps one remediationId per lane and a re-proposal only bumps the
  // version, so without these a re-proposal would overwrite the row and the
  // record would lose the fix a person actually applied. Rendered just before
  // the lane's current row.
  const appliedEarlier = new Map<string, RemediationLedgerEntry[]>();
  // suggestion seqs already recorded as applied: the first record wins.
  const appliedSeqs = new Set<number>();
  // suggestion seq → who suggested it, as the event carried them (a member's
  // or a responder's agent's), named after the fold by the same rules the
  // timeline uses (`readerActor`), so the ledger never prints a raw id.
  const suggesterBySeq = new Map<number, ActorFields>();
  const keepAppliedEarlier = (key: string, row: RemediationLedgerEntry): void => {
    const list = appliedEarlier.get(key) ?? [];
    list.push(row);
    appliedEarlier.set(key, list);
  };
  const voiceSegments: Array<{
    speaker: string;
    startMs: number;
    endMs: number;
    text: string;
    lang: string;
  }> = [];
  // feature 029: detect whether any wrong-context vetting events exist so the
  // wrong-context section is folded in ONLY when there was vetting activity
  // (mirrors the optional `voice?` section). The section itself is projected by
  // @landfall/vetting from the full timeline (needed to resolve each poster).
  let hasVetting = false;
  let hasClaims = false;
  // Landfall Edge T181/T182/T183: the same "note that the family occurred, let
  // the owning lib project it" pattern, for three more sections.
  let hasProposals = false;
  let hasRuledOut = false;
  let hasLineClaims = false;
  // Shared-context governance T068: any `claim.*`, `proposal.*` or
  // `governance.*` event. A `context.*` vote on a main-context anchor
  // (`claim.staged` / `proposal.decided`) counts too, per data-model §8 — but an
  // anchor's own event is always in the same timeline and already trips this
  // flag, so no separate anchor lookup is needed to honor that clause.
  let hasGovernance = false;
  // T186: display names, resolved from the timeline itself so the fold stays
  // PURE — no roster lookup, no I/O, nothing that could answer differently on a
  // replay. Every event family that stamps a `displayName` beside an actor id
  // contributes; `remediation.*` (which stamps neither) reads out of it.
  const displayNames = new Map<string, string>();
  const noteName = (actorId: unknown, displayName: unknown): void => {
    const id = s(actorId);
    // 2026-09-28 readable record: normalized on the way IN, so the first name
    // filed for a person is the same whichever event filed it. `chat.message`
    // and the human-only events carry a member's full email where their edge
    // events carry its local part (see `readerName`).
    const name = readerName(displayName);
    // First name wins. A rename mid-incident is not a thing this timeline can
    // express, and latest-wins would make the ledger's names depend on where in
    // the fold you looked.
    if (id && name && !displayNames.has(id)) displayNames.set(id, name);
  };
  /** The display name for an actor id, or the id itself when nobody named it.
   * See `RemediationLedgerEntry.approvedBy` for why the id is the fallback
   * rather than a generic placeholder. */
  const resolveName = (actorId: string | undefined): string | undefined =>
    actorId ? (displayNames.get(actorId) ?? actorId) : actorId;
  // feature 028: fold the on-call roster + paging/channel-mirror ledger so the
  // postmortem records who was paged and who engaged. Latest resolution wins.
  let onCallLatest:
    | {
        outcome: string;
        responders: Array<{
          responderId: string;
          displayName: string;
          role: string;
          email?: string;
          slackHandle?: string;
        }>;
      }
    | undefined;
  const pagedResponderIds = new Set<string>();
  let channelMirroredCount = 0;
  let onCallChannelRef: string | undefined;

  // The central diagnosis agent is a participant too (022): its findings and
  // hypotheses get a section exactly like every edge participant's, so the
  // postmortem's participant summary covers ALL investigators — human or agent.
  const AGENT_KEY = 'diagnosis-agent::';
  const agentSection = (): ParticipantSection => {
    const cur = participants.get(AGENT_KEY) ?? {
      humanActorId: 'diagnosis-agent',
      // Named as the war room names it (2026-09-28 readable record), with its
      // role beside the name where a participant's agent label goes.
      edgeAgentLabel: 'Diagnosis Agent',
      displayName: BEACON_NAME,
      kind: 'agent' as const,
      contributions: 0,
      items: [],
    };
    participants.set(AGENT_KEY, cur);
    return cur;
  };

  /** Who built a widget from one of its `agent.widget.*` events: the human
   * whose agent's finding produced it (a code-finding widget, appended under
   * that person's id), otherwise Beacon. */
  const agentWidgetBuilder = (e: ScribeEvent): ActorFields => {
    const actorId = s(e.actorId).trim();
    return actorId && actorId !== DIAGNOSIS_AGENT_ID && e.actorType !== 'system'
      ? { humanActorId: actorId }
      : { agentInstanceId: DIAGNOSIS_AGENT_ID };
  };

  for (const e of events) {
    const p = e.payload ?? {};
    // Vetting-built events carry their time in the payload only.
    const at = e.occurredAt ?? str(p['at']);
    switch (e.type) {
      case 'agent.finding': {
        const sec = agentSection();
        sec.contributions += 1;
        sec.items.push(`finding: ${s(p.text)}`);
        timeline.push({
          seq: e.seq,
          at,
          kind: 'finding',
          text: s(p.text),
          description: describeTimelineKind('finding'),
          actor: 'diagnosis-agent',
          actorName: BEACON_NAME,
          actorKind: 'agent',
        });
        break;
      }
      case 'agent.hypothesis.raised': {
        const h: Hypothesis = {
          statement: s(p.statement),
          confidence: typeof p.confidence === 'number' ? p.confidence : undefined,
          // feature 20260904-095747 (D4): the seq is the join key to the claim
          // that cites this hypothesis; without it nothing can headline.
          ...(typeof e.seq === 'number' ? { seq: e.seq } : {}),
          // #1301: carry #1032's self-flag through instead of dropping it.
          ...(p.unsupported === true ? { unsupported: true } : {}),
          ...(Array.isArray(p.evidenceDenied)
            ? {
                evidenceDenied: (p.evidenceDenied as unknown[]).filter(
                  (d): d is string => typeof d === 'string',
                ),
              }
            : {}),
        };
        hypotheses.push(h);
        const sec = agentSection();
        sec.contributions += 1;
        sec.items.push(`hypothesis: ${h.statement}`);
        timeline.push({
          seq: e.seq,
          at,
          kind: 'hypothesis',
          text: h.statement,
          description: describeTimelineKind('hypothesis'),
          actor: 'diagnosis-agent',
          actorName: BEACON_NAME,
          actorKind: 'agent',
        });
        break;
      }
      case 'agent.remediation.proposed': {
        const sec = agentSection();
        sec.contributions += 1;
        sec.items.push(`suggested: ${s(p.description)}`);
        break;
      }
      case 'agent.widget.requested': {
        const id = s(p.widgetId);
        if (!id) break;
        const cur = widgets.get(id) ?? {
          widgetId: id,
          title: s(p.title) || id,
          type: s(p.widgetType) || 'chart',
          status: 'requested',
        };
        cur.title = s(p.title) || cur.title;
        cur.type = s(p.widgetType) || cur.type;
        widgets.set(id, cur);
        if (!widgetBuilders.has(id)) widgetBuilders.set(id, agentWidgetBuilder(e));
        break;
      }
      case 'agent.widget.executed': {
        const id = s(p.widgetId);
        if (!id) break;
        const cur = widgets.get(id) ?? {
          widgetId: id,
          title: id,
          type: s(p.type) || 'chart',
          status: 'rendered',
        };
        cur.status = p.status === 'no-data' ? 'no-data' : 'rendered';
        cur.type = s(p.type) || cur.type;
        widgets.set(id, cur);
        if (!widgetBuilders.has(id)) widgetBuilders.set(id, agentWidgetBuilder(e));
        // One "built a widget" row per widget, at its FIRST finished render
        // (a re-render appends another `executed`); the lowest seq wins so
        // the row does not depend on the order the events arrived in.
        const prev = widgetFirstBuilt.get(id);
        if (!prev || (typeof e.seq === 'number' && (prev.seq === undefined || e.seq < prev.seq))) {
          widgetFirstBuilt.set(id, { seq: e.seq, at });
        }
        break;
      }
      case 'agent.widget.failed': {
        const id = s(p.widgetId);
        if (!id) break;
        const cur = widgets.get(id) ?? { widgetId: id, title: id, type: 'chart', status: 'failed' };
        cur.status = 'failed';
        widgets.set(id, cur);
        if (!widgetBuilders.has(id)) widgetBuilders.set(id, agentWidgetBuilder(e));
        break;
      }
      case 'edge.finding':
      case 'edge.query':
      case 'edge.hypothesis':
      case 'edge.widget':
      case 'edge.action.proposed': {
        const human = s(p.humanActorId);
        if (!human) break;
        const key = `${human}::${s(p.agentInstanceId)}`;
        const sec = participants.get(key) ?? {
          humanActorId: human,
          agentInstanceId: s(p.agentInstanceId) || undefined,
          edgeAgentLabel: (p.edgeAgentLabel as string) || undefined,
          displayName: personName(p.displayName),
          kind: (p.kind as ParticipantSection['kind']) || undefined,
          contributions: 0,
          items: [],
        };
        if (!sec.displayName) sec.displayName = personName(p.displayName);
        if (!sec.kind && p.kind) sec.kind = p.kind as ParticipantSection['kind'];
        const rawName = str(p.displayName);
        if (rawName) participantRawNames.add(rawName.toLowerCase());
        noteName(human, p.displayName);
        sec.contributions += 1;
        const label =
          e.type === 'edge.finding'
            ? `finding: ${s(p.text)}`
            : e.type === 'edge.query'
              ? `queried ${s(p.source)}/${s(p.operation)} ${s(p.resource)}`
              : e.type === 'edge.hypothesis'
                ? `hypothesis: ${s(p.statement)}`
                : e.type === 'edge.widget'
                  ? `widget: ${s(p.title)}`
                  : `suggested: ${s(p.description)}`;
        sec.items.push(label);
        participants.set(key, sec);
        // 2026-09-28 readable record: the entry's text is the contribution's
        // own words; what happened is its description ("shared a finding"),
        // and who did it is resolved after the fold. `label` above stays the
        // participant section's item, where the prefix is the only verb.
        const entryKind = e.type.replace('edge.', 'edge-');
        const entry: TimelineEntry = {
          seq: e.seq,
          at,
          kind: entryKind,
          text:
            e.type === 'edge.finding'
              ? s(p.text)
              : e.type === 'edge.query'
                ? `${s(p.source)}/${s(p.operation)} ${s(p.resource)}`.trim()
                : e.type === 'edge.hypothesis'
                  ? s(p.statement)
                  : e.type === 'edge.widget'
                    ? s(p.title)
                    : s(p.description),
          description:
            e.type === 'edge.finding' && p.contributionKind === 'note'
              ? 'shared a note'
              : describeTimelineKind(entryKind),
          actor: human,
          ...(sec.kind ? { actorKind: sec.kind } : {}),
        };
        timeline.push(entry);
        pendingActors.set(entry, actorFieldsOf(p));
        // (c) of the same fix: a responder's agent's widget is a widget built
        // in this room, counted and attributed beside Beacon's. Same identity
        // the canvas uses (`projectEdgeWidgets`): one person + one title is
        // one widget, the latest share its current state.
        if (e.type === 'edge.widget') {
          const title = s(p.title) || 'Untitled widget';
          const wkey = `edge::${human}::${title}`;
          const seq = typeof e.seq === 'number' ? e.seq : -1;
          const known = edgeWidgetSeq.get(wkey);
          if (known === undefined || seq >= known) {
            const data = p.data && typeof p.data === 'object' ? (p.data as Record<string, unknown>) : {};
            widgets.set(wkey, {
              widgetId: `edge-widget-${typeof e.seq === 'number' ? e.seq : ''}`,
              title,
              type: s(p.widgetType) || 'stat',
              status: Object.keys(data).length ? 'rendered' : 'no-data',
            });
            edgeWidgetSeq.set(wkey, seq);
            widgetBuilders.set(wkey, actorFieldsOf(p));
          }
        }
        // 2026-09-28: a responder's agent suggestion is a ledger row like
        // Beacon's, so recording it as applied outside Landfall shows up in the
        // record instead of vanishing.
        if (e.type === 'edge.action.proposed' && typeof e.seq === 'number') {
          const ledgerKey = agentSuggestionKey(e.seq);
          const row: RemediationLedgerEntry = {
            remediationId: ledgerKey,
            ...(s(p.description) ? { description: s(p.description) } : {}),
            status: 'proposed',
            sourceSeq: e.seq,
            origin: 'agent',
            suggestedByActorId: human,
            ...(at ? { suggestedAt: at } : {}),
          };
          remediations.set(ledgerKey, row);
          ledgerKeyBySeq.set(e.seq, ledgerKey);
          suggestionBySeq.set(e.seq, { ...row });
          // Named after the fold by the same rules as the timeline row above.
          suggesterBySeq.set(e.seq, actorFieldsOf(p));
        }
        // An edge agent's hypothesis competes for the headline root cause too —
        // not just the central Diagnosis Agent's — so the executive summary can
        // promote the best-supported explanation regardless of who found it.
        if (e.type === 'edge.hypothesis') {
          hypotheses.push({
            statement: s(p.statement),
            confidence: typeof p.confidence === 'number' ? p.confidence : undefined,
            ...(typeof e.seq === 'number' ? { seq: e.seq } : {}),
          });
        }
        break;
      }
      case 'remediation.proposed': {
        const id = s(p.remediationId);
        if (!id) break;
        // 2026-09-28: an empty lane ("nothing evidence-backed to suggest yet")
        // suggested nothing, so it is not a row in the record, and it never
        // overwrites a real suggestion already on that row.
        if (isNoActionSuggestion(p)) break;
        const existing = remediations.get(id);
        // 2026-09-28: a new version of a lane someone already recorded as
        // applied keeps that applied version as its own row, and starts a
        // fresh one: the record says both what was applied and what Beacon
        // suggested next.
        const replacesApplied =
          existing?.status === 'applied-externally' && typeof e.seq === 'number' && existing.sourceSeq !== e.seq;
        if (replacesApplied && existing) keepAppliedEarlier(id, existing);
        const cur: RemediationLedgerEntry =
          existing && !replacesApplied ? existing : { remediationId: id, status: 'proposed' };
        cur.description = s(p.description) || cur.description;
        cur.status = 'proposed';
        // feature 027: tag the ledger entry with its track (fast fix vs durable fix).
        if (p.track === 'fast-stabilization' || p.track === 'production-mitigation')
          cur.track = p.track;
        // 2026-09-28: who suggested it, and when. Same three-way split the war
        // room's own suggestion line draws (a workflow step, a member, Beacon).
        const origin: RemediationLedgerEntry['origin'] =
          p.origin === 'workflow' ? 'workflow' : s(p.humanActorId) ? 'member' : 'beacon';
        cur.origin = origin;
        if (origin === 'member') {
          cur.suggestedByActorId = s(p.humanActorId);
          // Named after the fold (a member's name can arrive later).
          delete cur.suggestedBy;
        } else {
          cur.suggestedBy = origin === 'workflow' ? WORKFLOW_SUGGESTER : BEACON_NAME;
          delete cur.suggestedByActorId;
        }
        if (at) cur.suggestedAt = at;
        if (typeof e.seq === 'number') {
          cur.sourceSeq = e.seq;
          ledgerKeyBySeq.set(e.seq, id);
          suggestionBySeq.set(e.seq, suggestionSnapshot(cur));
          if (origin === 'member') suggesterBySeq.set(e.seq, actorFieldsOf(p));
        }
        remediations.set(id, cur);
        // Readable record: "Beacon suggested a fix: roll back origin". The
        // text is the suggestion's own words, never its id.
        const suggested: TimelineEntry = {
          seq: e.seq,
          at,
          kind: 'remediation-suggested',
          text: cur.description ?? '',
          description: describeTimelineKind('remediation-suggested'),
          actor: origin === 'member' ? cur.suggestedByActorId : cur.suggestedBy,
          ...(origin === 'member' ? {} : { actorName: cur.suggestedBy }),
          ...(origin === 'beacon' ? { actorKind: 'agent' as const } : {}),
        };
        timeline.push(suggested);
        if (origin === 'member') pendingActors.set(suggested, actorFieldsOf(p));
        break;
      }
      case 'remediation.approved': {
        const id = s(p.remediationId);
        if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'approved' };
        cur.status = 'approved';
        cur.approvedByActorId = s(p.approvedBy) || cur.approvedByActorId;
        remediations.set(id, cur);
        break;
      }
      case 'remediation.executed': {
        const id = s(p.remediationId);
        if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'executed' };
        cur.status = 'executed';
        cur.executorActorId = s(p.executor) || cur.executorActorId;
        cur.simulated = Boolean(p.simulated);
        remediations.set(id, cur);
        const executed: TimelineEntry = {
          seq: e.seq,
          at,
          kind: 'remediation-executed',
          text: '',
          description: describeTimelineKind('remediation-executed'),
          actor: cur.executorActorId,
        };
        timeline.push(executed);
        remediationRows.set(executed, { id, ...(cur.simulated ? { aside: 'simulated' } : {}) });
        break;
      }
      case 'remediation.applied-externally': {
        // Suggest-only remediation (20260903-223324): the only live terminal
        // state. 2026-09-28: found by the suggestion's own seq first, which is
        // the ONLY key a responder's agent suggestion has and the only one
        // that tells two versions of a Beacon lane apart (they share a
        // `remediationId`); by `remediationId` when the record has no seq the
        // fold knows. The first record for a suggestion wins, the same way the
        // war room folds it. The person who RECORDED it is who the server
        // knows; they may be writing down someone else's work.
        const sourceSeq = typeof p.sourceSeq === 'number' ? p.sourceSeq : undefined;
        const remediationId = s(p.remediationId) || undefined;
        const id = (sourceSeq !== undefined ? ledgerKeyBySeq.get(sourceSeq) : undefined) ?? remediationId;
        const existing = id ? remediations.get(id) : undefined;
        // The suggestion this record is about, in its own words.
        const named = sourceSeq !== undefined ? suggestionBySeq.get(sourceSeq) : undefined;
        const recorderId = s((e as { actorId?: unknown }).actorId) || undefined;
        noteName(recorderId, p.displayName);
        // Human-only: the server's stamp may be the full email (`readerName`).
        const recordedBy = personName(p.displayName);
        const action = s(p.action).trim() || undefined;
        const note = s(p.note).trim() || undefined;
        const how = [action, note].filter(Boolean).join('; ');
        // On the timeline whatever the ledger does with it below. Readable
        // record: "Dana recorded a suggestion as applied outside Landfall:
        // drain the pool (drained it with kubectl)". The suggestion's words
        // are the version this record names when the fold already knows it,
        // otherwise looked up after the fold (it may arrive later).
        const applied: TimelineEntry = {
          seq: e.seq,
          at,
          kind: 'remediation-applied-externally',
          text: '',
          description: describeTimelineKind('remediation-applied-externally'),
          actor: recordedBy ?? recorderId,
        };
        timeline.push(applied);
        const knownWords = (named ?? existing)?.description;
        appliedRows.set(applied, {
          ...(sourceSeq !== undefined ? { sourceSeq } : {}),
          ...(remediationId ? { remediationId } : {}),
          ...(knownWords ? { description: knownWords } : {}),
          ...(how ? { aside: how } : {}),
        });
        pendingActors.set(applied, {
          ...(recorderId ? { humanActorId: recorderId } : {}),
          ...(recordedBy ? { displayName: recordedBy } : {}),
        });
        if (!id) break;
        if (sourceSeq !== undefined && appliedSeqs.has(sourceSeq)) break;
        const record = (row: RemediationLedgerEntry): RemediationLedgerEntry => {
          row.status = 'applied-externally';
          row.appliedByActorId = recorderId ?? row.appliedByActorId;
          row.appliedBy = recordedBy ?? row.appliedBy;
          if (at) row.appliedAt = at;
          if (action) row.appliedAction = action;
          if (note) row.appliedNote = note;
          if (sourceSeq !== undefined) appliedSeqs.add(sourceSeq);
          return row;
        };
        // A record naming a version of a lane that a re-proposal has since
        // replaced (the append route refuses these now; an older timeline can
        // still hold one) is about THAT version: its own row, never the lane's
        // current suggestion.
        const namesEarlierVersion =
          existing !== undefined &&
          sourceSeq !== undefined &&
          existing.sourceSeq !== undefined &&
          existing.sourceSeq !== sourceSeq;
        if (namesEarlierVersion) {
          if (named) keepAppliedEarlier(id, record({ ...named }));
          break;
        }
        if (existing?.status === 'applied-externally') break;
        remediations.set(id, record(existing ?? { remediationId: id, status: 'applied-externally' }));
        break;
      }
      case 'remediation.failed': {
        const id = s(p.remediationId);
        if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'failed' };
        cur.status = 'failed';
        cur.executorActorId = s(p.executor) || cur.executorActorId;
        remediations.set(id, cur);
        const failed: TimelineEntry = {
          seq: e.seq,
          at,
          kind: 'remediation-failed',
          text: '',
          description: describeTimelineKind('remediation-failed'),
          actor: cur.executorActorId,
        };
        timeline.push(failed);
        remediationRows.set(failed, { id, ...(s(p.reason).trim() ? { reason: s(p.reason).trim() } : {}) });
        break;
      }
      case 'oncall.resolved': {
        const responders = Array.isArray(p.responders)
          ? (p.responders as Array<Record<string, unknown>>).map((r) => ({
              responderId: s(r.responderId),
              displayName: s(r.displayName) || s(r.responderId),
              role: s(r.role) || 'other',
              email: r.email ? s(r.email) : undefined,
              slackHandle: r.slackHandle ? s(r.slackHandle) : undefined,
            }))
          : [];
        for (const r of responders) noteName(r.responderId, r.displayName);
        onCallLatest = { outcome: s(p.outcome) || 'no-oncall', responders }; // latest wins
        break;
      }
      case 'comms.message.drafted': {
        // A paging notification carries a responderId (kind:'page', feature 028).
        if (p.kind === 'page' && p.responderId) pagedResponderIds.add(s(p.responderId));
        break;
      }
      case 'oncall.channel.bound': {
        onCallChannelRef = s(p.channelRef) || onCallChannelRef;
        break;
      }
      case 'oncall.channel.mirrored': {
        channelMirroredCount += 1;
        onCallChannelRef = s(p.channelRef) || onCallChannelRef;
        break;
      }
      // feature 113: an uploaded artifact is a contribution just like a
      // finding or a query — attributed via the SAME participant key the
      // edge.* case above already uses, so one contributor sharing both a
      // finding and an artifact accumulates under one ParticipantSection,
      // never two (FR-002). A malformed event (no humanActorId) is skipped
      // for ATTRIBUTION purposes only — it still appears in the `artifacts`
      // list itself via projectArtifacts's own honest-placeholder fallback
      // (see the post-loop call below), matching every other case's
      // `if (!x) break;` degrade-honestly pattern in this switch.
      case 'artifact.shared': {
        const human = s(p.humanActorId);
        if (!human) break;
        const key = `${human}::${s(p.agentInstanceId)}`;
        const sec = participants.get(key) ?? {
          humanActorId: human,
          agentInstanceId: s(p.agentInstanceId) || undefined,
          edgeAgentLabel: (p.edgeAgentLabel as string) || undefined,
          displayName: personName(p.displayName),
          kind: (p.kind as ParticipantSection['kind']) || undefined,
          contributions: 0,
          items: [],
        };
        if (!sec.displayName) sec.displayName = personName(p.displayName);
        if (!sec.kind && p.kind) sec.kind = p.kind as ParticipantSection['kind'];
        const rawName = str(p.displayName);
        if (rawName) participantRawNames.add(rawName.toLowerCase());
        noteName(human, p.displayName);
        sec.contributions += 1;
        const label = `shared artifact: ${s(p.filename)}`;
        sec.items.push(label);
        participants.set(key, sec);
        const shared: TimelineEntry = {
          seq: e.seq,
          at,
          kind: 'artifact-shared',
          text: s(p.filename),
          description: describeTimelineKind('artifact-shared'),
          actor: human,
          ...(sec.kind ? { actorKind: sec.kind } : {}),
        };
        timeline.push(shared);
        pendingActors.set(shared, actorFieldsOf(p));
        break;
      }
      case 'voice.segment': {
        voiceSegments.push({
          // The war room prints a speaker the same way (`friendlyName`).
          speaker: readerName(p.speaker) || 'unknown',
          startMs: typeof p.startMs === 'number' ? p.startMs : 0,
          endMs: typeof p.endMs === 'number' ? p.endMs : 0,
          text: s(p.text),
          lang: s(p.lang) || 'en',
        });
        break;
      }
      // 20260904-090804 (alert dedup and recovery): a provider's repeat or
      // recovery on an already-open room, as timeline entries with the provider
      // as actor. Neither changes status; resolution stays a human decision.
      case 'trigger.repeated': {
        const provider = s(p.source) || 'alert source';
        timeline.push({
          seq: e.seq,
          at,
          kind: 'alert-repeated',
          text: s(p.message),
          description: p.kind === 'no-data' ? 'reported no data' : describeTimelineKind('alert-repeated'),
          actor: provider,
          actorName: str(p.source) ? alertSourceName(s(p.source)) : 'The alert source',
          actorKind: 'agent',
        });
        break;
      }
      case 'trigger.recovered': {
        const provider = s(p.source) || 'alert source';
        timeline.push({
          seq: e.seq,
          at,
          kind: 'alert-recovered',
          text: s(p.message),
          description: describeTimelineKind('alert-recovered'),
          actor: provider,
          actorName: str(p.source) ? alertSourceName(s(p.source)) : 'The alert source',
          actorKind: 'agent',
        });
        break;
      }
      // 2026-09-28 readable record: resolving, reopening and any other status
      // change is part of the story a postmortem tells. Human-only on the
      // server, which stamps the member's display name on the payload; the
      // resolve note, when one was written, is the entry's text.
      case 'status.changed': {
        const status = s(p.status).trim();
        if (!status) break;
        const actorId = s(e.actorId).trim();
        noteName(actorId, p.displayName);
        const changed: TimelineEntry = {
          seq: e.seq,
          at,
          kind: 'status-changed',
          text: s(p.note).trim(),
          description: describeStatusChange(status),
        };
        timeline.push(changed);
        if (e.actorType === 'system') changed.actorName = PLATFORM_NAME;
        else
          pendingActors.set(changed, {
            ...(actorId ? { humanActorId: actorId } : {}),
            ...(personName(p.displayName) ? { displayName: personName(p.displayName) } : {}),
          });
        break;
      }
      // 2026-09-28 (merge review): who declared the incident, and every time a
      // person set its severity of record, are part of the story the record
      // tells; the room shows both as lines. Only the declaration (seq 0, the
      // event the server writes when the incident is created) reads as
      // "declared the incident", the same rule as the room's
      // `isDeclarationRow`: a later `incident.opened` is somebody re-titling
      // the room through the raw API, and a bare legacy declaration that
      // named nothing stays out of the record as it stays out of the room.
      // Both types are human-only, so the server stamps the acting member's
      // `displayName`; it feeds the name index, so a later row that carries
      // only their id still names them the same way.
      case 'incident.opened':
      case 'severity.changed': {
        const actorId = s(e.actorId).trim();
        const human = e.actorType !== 'system';
        if (human) noteName(actorId, p.displayName);
        let row: TimelineEntry;
        if (e.type === 'incident.opened') {
          if (e.seq !== 0) break;
          const text = declarationText(p.title, p.severity);
          if (!text && !str(p.displayName)) break;
          row = { seq: e.seq, at, kind: 'incident-declared', text, description: describeTimelineKind('incident-declared') };
        } else {
          const severity = s(p.severity).trim();
          if (!severity) break;
          row = { seq: e.seq, at, kind: 'severity-changed', text: '', description: describeSeverityChange(severity, p.previous) };
        }
        timeline.push(row);
        if (!human) row.actorName = PLATFORM_NAME;
        else
          pendingActors.set(row, {
            ...(actorId ? { humanActorId: actorId } : {}),
            ...(personName(p.displayName) ? { displayName: personName(p.displayName) } : {}),
          });
        break;
      }
      default:
        // feature 029: fold the vetting event family. The quorum/summary logic
        // lives in @landfall/vetting (single source of truth); here we only note
        // that vetting activity occurred so the section is produced below.
        if (isVettingEvent(e)) hasVetting = true;
        // feature 034: same pattern for the claim/admission event family. The
        // admission logic lives in @landfall/vetting (single source of truth);
        // here we only note that claims existed so the appendix is produced.
        if (isClaimEvent(e)) hasClaims = true;
        // Landfall Edge T181/T182/T183. Same discipline: note that the family
        // occurred; the owning lib projects it below. A `proposal.*` or `line.*`
        // event also carries the actor's display name, which T186's remediation
        // ledger reads — so the name index is fed here even though the section
        // itself is built elsewhere.
        if (isProposalEvent(e)) {
          hasProposals = true;
          noteName(p.humanActorId, p.displayName);
        }
        if (
          e.type.startsWith('claim.') ||
          e.type.startsWith('proposal.') ||
          e.type.startsWith('governance.')
        )
          hasGovernance = true;
        if (e.type === LINE_EVENT_TYPES.claimed) {
          hasLineClaims = true;
          noteName(p.humanActorId, p.displayName);
        }
        if (e.type === LINE_EVENT_TYPES.ruledOut) {
          hasRuledOut = true;
          noteName(p.humanActorId, p.displayName);
        }
        if (e.type === LINE_EVENT_TYPES.transferred) noteName(p.toHumanActorId, p.toDisplayName);
        // 2026-09-28 readable record: more places the timeline names a
        // person, so an entry that carries only an id still reads as a name.
        // An agent actor's payload is skipped: its displayName may be the
        // agent's label, and filing that under the person would misname them.
        if (e.type === 'chat.message') noteName(e.actorId, p.displayName);
        if (
          (e.type === 'edge.participant.joined' || isClaimEvent(e) || isVettingEvent(e)) &&
          p.kind !== 'agent'
        )
          noteName(p.humanActorId, p.displayName);
        // Corroborations, disputes and admissions are timeline entries too.
        // Their words are filled in after the fold, and only for a claim that
        // is in the main context: a still-staged claim's text is exactly what
        // the admission gate holds back (FR-036), here as everywhere.
        if (
          (e.type === 'claim.corroborated' || e.type === 'claim.contested' || e.type === 'claim.admitted') &&
          typeof p.claimSeq === 'number'
        ) {
          const event =
            e.type === 'claim.admitted' ? 'admitted' : e.type === 'claim.contested' ? 'contested' : 'corroborated';
          const kind = `claim-${event}`;
          const row: TimelineEntry = { seq: e.seq, at, kind, text: '', description: describeTimelineKind(kind) };
          const fields = actorFieldsOf(p);
          if (isParticipantKind(fields.kind)) row.actorKind = fields.kind;
          timeline.push(row);
          if (fields.humanActorId || fields.agentInstanceId || fields.displayName) pendingActors.set(row, fields);
          claimRows.set(row, { claimSeq: p.claimSeq, event, trigger: s(p.trigger) });
        }
        break;
    }
  }

  // ── feature 20260904-095747 (D4, FR-013/FR-014): ONE claims projection ──
  //
  // Built here, once, with the organization's real gate (`options.admission`),
  // and shared by the headline mapping below AND the "considered, not admitted"
  // appendix further down. Before this the appendix ran its own `projectClaims`
  // with the default gate, so in a report-only or gate-off organization it
  // could disagree with what the Context tab (and now the headline) said was
  // in the main context. Frozen for the draft (`engagementOpen: false`) exactly
  // as 034's appendix always was; the flag is informational to the fold and
  // changes no admission state.
  const claimsProjection: ClaimsProjection | undefined = hasClaims
    ? projectClaims(events, {
        engagementOpen: false,
        ...(options?.admission
          ? {
              gateEnabled: options.admission.gateEnabled,
              ...(options.admission.policy ? { policy: options.admission.policy } : {}),
              ...(options.admission.gateEnabledAt
                ? { gateEnabledAt: options.admission.gateEnabledAt }
                : {}),
              ...(options.admission.now ? { now: options.admission.now } : {}),
            }
          : {}),
      })
    : undefined;
  // The vetting projection is likewise built once: 029's wrong-context section
  // reads it below, and the headline needs its quarantine set and reasons.
  const vettingProjection: VettingProjection | undefined = hasVetting
    ? projectVetting(events, { incidentOpen: false })
    : undefined;
  const admittedSeqs = new Set(claimsProjection?.admittedSeqs ?? []);
  const quarantinedSeqs = new Set(vettingProjection?.quarantinedSeqs ?? []);
  // hypothesis seq → every claim whose provenance cites it. The diagnosis agent
  // stages exactly one such claim per hypothesis and reuses it on re-proposal,
  // but a human may stage another citing the same hypothesis, so this is a
  // list, and eligibility is "any of them is in the main context".
  const claimsByHypothesisSeq = new Map<number, Claim[]>();
  for (const c of claimsProjection?.claims ?? []) {
    for (const r of c.provenance ?? []) {
      if (r.sourceType !== 'hypothesis' || typeof r.sourceSeq !== 'number') continue;
      const list = claimsByHypothesisSeq.get(r.sourceSeq) ?? [];
      list.push(c);
      claimsByHypothesisSeq.set(r.sourceSeq, list);
    }
  }
  const inContext = (c: Claim): boolean => admittedSeqs.has(c.seq) && !quarantinedSeqs.has(c.seq);
  /** Headline-eligible: a claim citing this hypothesis is admitted and not
   * quarantined, under the organization's real gate. */
  const headlineEligible = (seq: number | undefined): boolean =>
    typeof seq === 'number' && (claimsByHypothesisSeq.get(seq) ?? []).some(inContext);
  /** Why a hypothesis never entered (FR-014): the staged claim's shortfall in
   * its own words, the quarantine's rejection reason, the author's withdrawal,
   * or the plain fact that nobody ever proposed it. */
  const reasonFor = (seq: number | undefined): string => {
    const claims = typeof seq === 'number' ? (claimsByHypothesisSeq.get(seq) ?? []) : [];
    if (claims.length === 0) return HEADLINE_REASONS.neverProposed;
    // Prefer the claim that got furthest: a quarantined admission over a
    // staged one over a withdrawal, so the reason names the last thing that
    // happened to the strongest attempt.
    const quarantined = claims.find((c) => quarantinedSeqs.has(c.seq));
    if (quarantined) {
      const item = vettingProjection?.items.find((i) => i.targetSeq === quarantined.seq);
      return item?.rejectionReason
        ? `${HEADLINE_REASONS.removed}: ${item.rejectionReason}`
        : HEADLINE_REASONS.removed;
    }
    const staged = claims.find((c) => c.state === 'staged');
    if (staged) return staged.outcome?.shortfall?.text || 'waiting for the shared context';
    const withdrawn = claims.find((c) => c.state === 'withdrawn');
    if (withdrawn) return HEADLINE_REASONS.withdrawn;
    return HEADLINE_REASONS.neverProposed;
  };

  // root cause = highest-confidence SUPPORTED hypothesis AMONG THOSE IN THE
  // MAIN CONTEXT; the rest are "considered". #1301: an unsupported hypothesis
  // (all cited evidence denied, per #1032's sanitizer) never outranks a
  // supported one on raw self-assigned confidence — an unsupported guess must
  // not win the headline over honest silence or a weaker-but-evidenced
  // explanation. Feature 20260904-095747 (D4): admission is the gate BEFORE
  // ranking — Landfall 150's record called an unadmitted agent hypothesis the
  // root cause at 70% confidence; a hypothesis the room never accepted is not
  // a finding, however confident its author was.
  const ranked = [...hypotheses].sort(
    (a, b) =>
      Number(a.unsupported === true) - Number(b.unsupported === true) ||
      (b.confidence ?? 0) - (a.confidence ?? 0),
  );
  const rootCause = ranked.find((h) => headlineEligible(h.seq));
  const rootCauseEstablished = rootCause !== undefined;
  // 2026-09-28 room-trust fixes: the admitted NON-hypothesis claims, read off
  // the same projection and the same `inContext` test the headline just used.
  // A claim is a hypothesis's claim exactly when its provenance cites one
  // (`claimsByHypothesisSeq` above), so the two sets never overlap.
  const hypothesisClaimSeqs = new Set<number>();
  for (const list of claimsByHypothesisSeq.values()) for (const c of list) hypothesisClaimSeqs.add(c.seq);
  const establishedFindings: EstablishedFinding[] = (claimsProjection?.claims ?? [])
    .filter((c) => inContext(c) && !hypothesisClaimSeqs.has(c.seq))
    .sort((a, b) => a.seq - b.seq)
    .map((c) => toEstablishedFinding(c, displayNames));
  const considered: Hypothesis[] = ranked
    .filter((h) => h !== rootCause)
    .map((h) => (headlineEligible(h.seq) ? h : { ...h, reason: reasonFor(h.seq) }));
  // The SAME fold @landfall/vetting freezes admission on (latest `status.changed`
  // wins), so the summary's tense can never disagree with the gate's open/closed.
  const incidentClosed = !deriveEngagementOpen(events);

  const widgetList = [...widgets.values()];
  const participantList = [...participants.values()];
  // 2026-09-28: an earlier version of a lane that was recorded as applied sits
  // just before the lane's current row, oldest first.
  const remediationList: RemediationLedgerEntry[] = [];
  for (const [key, row] of remediations) {
    const earlier = appliedEarlier.get(key);
    if (earlier) remediationList.push(...[...earlier].sort((a, b) => (a.sourceSeq ?? 0) - (b.sourceSeq ?? 0)));
    remediationList.push(row);
  }

  // ── T186: raw actor ids → display names, AFTER the fold, never during it ──
  //
  // The resolution has to happen here rather than at the `remediation.*` cases
  // because a name can arrive LATER on the timeline than the approval that used
  // the id: a responder who approves at seq 9 and posts their first finding at
  // seq 40 would resolve to their raw id in a single pass and to their name on a
  // replay that happened to be ordered differently. Resolving once, at the end,
  // over the whole index makes the output a function of the event SET rather
  // than of the traversal — which is what Principle IV's determinism means.
  const kindByActorId = new Map<string, ParticipantSection['kind']>();
  for (const pt of participantList) {
    if (pt.humanActorId && pt.kind && !kindByActorId.has(pt.humanActorId))
      kindByActorId.set(pt.humanActorId, pt.kind);
  }
  for (const r of remediationList) {
    if (r.approvedByActorId) r.approvedBy = resolveName(r.approvedByActorId);
    if (r.executorActorId) r.executor = resolveName(r.executorActorId);
    // 2026-09-28 (suggestions applied outside Landfall + readable record):
    // who suggested a fix and who recorded it as applied are read by the same
    // rules as the timeline's names. A name, never an id; a bare email reads
    // as its local part; left unset when nobody named the recorder, and the
    // renderers then print `UNNAMED_ACTOR`. (`approvedBy`/`executor` above
    // exist only on records from before suggest-only remediation and keep
    // their documented raw-id fallback.)
    if (!r.appliedBy && r.appliedByActorId) {
      const named = displayNames.get(r.appliedByActorId);
      if (named) r.appliedBy = named;
    }
    if (r.origin === 'member' || r.origin === 'agent') {
      const fields: ActorFields | undefined =
        (r.sourceSeq !== undefined ? suggesterBySeq.get(r.sourceSeq) : undefined) ??
        (r.suggestedByActorId ? { humanActorId: r.suggestedByActorId } : undefined);
      // The same reader-facing name AND agent label the timeline row for this
      // suggestion carries (`readerActor` over the same fields), so the page
      // and the file print "Ravi IC (Claude Code)" in both places.
      const who = readerActor(fields, displayNames);
      r.suggestedBy = who.actorName || UNNAMED_ACTOR;
      if (who.agentLabel) r.suggestedByAgentLabel = who.agentLabel;
      else delete r.suggestedByAgentLabel;
    }
  }
  for (const entry of timeline) {
    if (
      entry.kind !== 'remediation-executed' &&
      entry.kind !== 'remediation-failed' &&
      !(entry.kind === 'remediation-suggested' && entry.actorKind !== 'agent')
    )
      continue;
    const actorId = entry.actor;
    if (!actorId) continue;
    entry.actor = resolveName(actorId);
    // The reader-facing name is the NAME only: where nobody named the id, the
    // ledger keeps the id (see `approvedBy`), but a reader sees "a teammate".
    const named = displayNames.get(actorId);
    if (named) entry.actorName = named;
    const kind = kindByActorId.get(actorId);
    // Left UNSET when nobody in this incident's timeline ever established what
    // kind of actor that id belonged to. See `TimelineEntry.actorKind`.
    if (kind) entry.actorKind = kind;
  }

  // ── 2026-09-28 readable record: names, claim words, widget builders ──────
  //
  // Resolved here, over the whole name index, for the same reason as T186
  // above: the output is a function of the event set, not of the traversal.
  for (const [entry, fields] of pendingActors) {
    const who = readerActor(fields, displayNames);
    if (!entry.actorName && who.actorName) entry.actorName = who.actorName;
    if (!entry.agentLabel && who.agentLabel) entry.agentLabel = who.agentLabel;
  }
  const claimBySeq = new Map((claimsProjection?.claims ?? []).map((c) => [c.seq, c] as const));
  const hypothesisBySeq = new Map<number, Hypothesis>();
  for (const h of hypotheses) if (typeof h.seq === 'number') hypothesisBySeq.set(h.seq, h);
  for (const [entry, row] of claimRows) {
    const claim = claimBySeq.get(row.claimSeq);
    const hypothesisSeq = claim?.provenance?.find(
      (r) => r.sourceType === 'hypothesis' && typeof r.sourceSeq === 'number',
    )?.sourceSeq;
    const noun = hypothesisSeq !== undefined ? 'hypothesis' : 'finding';
    entry.description =
      row.event === 'admitted'
        ? `admitted a ${noun}${row.trigger === 'human-override' ? ' directly' : ''}`
        : row.event === 'contested'
          ? `disputed a ${noun}`
          : `corroborated a ${noun}`;
    // Words only for a claim in the main context: a staged, withdrawn or
    // removed claim's text is not the room's to forward (FR-036).
    if (claim && inContext(claim)) {
      entry.text =
        (hypothesisSeq !== undefined ? hypothesisBySeq.get(hypothesisSeq)?.statement : undefined) ||
        claim.statement;
    }
    // An admission nobody made by hand (verification, grandfathering, a
    // derived admission that recorded no actor) is the platform's.
    if (row.event === 'admitted' && !entry.actorName && !pendingActors.has(entry)) {
      entry.actorName = PLATFORM_NAME;
    }
  }
  // "roll back origin (via the deploy CLI)", "restart the cache: adapter
  // timeout"; the aside or reason alone when the suggestion had no words.
  const remediationText = (description: string, aside?: string, reason?: string): string => {
    const main = description && aside ? `${description} (${aside})` : description || aside || '';
    return main && reason ? `${main}: ${reason}` : main || reason || '';
  };
  for (const [entry, row] of remediationRows) {
    entry.text = remediationText(remediations.get(row.id)?.description ?? '', row.aside, row.reason);
  }
  // A record of a suggestion applied outside Landfall names the suggestion in
  // ITS words: the version it names by seq, else the row it names by id.
  for (const [entry, row] of appliedRows) {
    const description =
      row.description ??
      (row.sourceSeq !== undefined ? suggestionBySeq.get(row.sourceSeq)?.description : undefined) ??
      (row.remediationId ? remediations.get(row.remediationId)?.description : undefined) ??
      '';
    entry.text = remediationText(description, row.aside);
  }
  for (const [key, w] of widgets) {
    const who = readerActor(widgetBuilders.get(key), displayNames);
    if (who.actorName) w.builtBy = who.actorName;
    if (who.agentLabel) w.agentLabel = who.agentLabel;
  }
  for (const [id, first] of widgetFirstBuilt) {
    const w = widgets.get(id);
    if (!w) continue;
    timeline.push({
      seq: first.seq,
      at: first.at,
      kind: 'widget-built',
      text: w.title,
      description: describeTimelineKind('widget-built'),
      ...(w.builtBy ? { actorName: w.builtBy } : {}),
      ...(w.agentLabel ? { agentLabel: w.agentLabel } : {}),
      ...(w.builtBy === BEACON_NAME ? { actorKind: 'agent' as const } : {}),
    });
  }
  // In timeline order, whatever order the rows were gathered in.
  const seqKey = (t: TimelineEntry): number => (typeof t.seq === 'number' ? t.seq : Number.MAX_SAFE_INTEGER);
  timeline.sort((a, b) => seqKey(a) - seqKey(b));

  // 2026-09-13: with nothing admitted, the strongest hypothesis the room did
  // discuss is named beside the "no root cause" sentence, with the reason it
  // never entered — read live beside a 95%-confidence concluded hypothesis,
  // the bare sentence looked like the record had lost the investigation.
  const leading = rootCause ? undefined : considered[0];
  const summary = buildSummary(
    rootCause,
    widgetList.length,
    participantList.length,
    remediationList,
    incidentClosed,
    leading,
    establishedFindings,
  );
  const voice = voiceSegments.length ? buildVoiceSection(voiceSegments) : undefined;
  const onCall = onCallLatest
    ? buildOnCallSection(
        onCallLatest,
        participantList,
        participantRawNames,
        pagedResponderIds,
        channelMirroredCount,
        onCallChannelRef,
      )
    : undefined;
  // feature 029: at close (or any draft) the wrong-context section lists every
  // flagged/down-voted item with poster, outcome, and rejection reason. Present
  // only when the timeline carried vetting events. Vetting is frozen for the
  // draft (incidentOpen:false) — the summary is an end-of-incident projection.
  const wrongContext: WrongContextSection | undefined = vettingProjection
    ? buildWrongContextSummary(vettingProjection)
    : undefined;
  // feature 034: the SEGREGATED "considered, not admitted" appendix — 100% of
  // the claims that never earned admission, by content, plus a count of the
  // author-withdrawn ones. Produced only when the timeline carried claim events,
  // and frozen for the draft (engagementOpen:false) exactly as 029's section is.
  // Feature 20260904-095747: built from the SAME projection the headline used,
  // so the two agree under a report-only or gate-off organization's real gate.
  //
  // Note what is NOT here: this section is not folded into `timeline`,
  // `rootCause` or `consideredHypotheses`. Laundering an unadmitted claim into
  // the findings is precisely the thing the gate exists to prevent, and it is
  // never included in any agent-context assembly (FR-036).
  const consideredNotAdmitted: ConsideredNotAdmittedSection | undefined = claimsProjection
    ? buildConsideredNotAdmitted(claimsProjection)
    : undefined;
  // feature 113: the artifact LISTING itself reuses @landfall/artifacts'
  // existing projectArtifacts verbatim (already dedupe- and disambiguation-
  // correct — the war room's own source of truth), unconditionally — unlike
  // voice/onCall/wrongContext, an empty artifacts list is the ordinary case,
  // not a distinct "kind" of incident worth being silent about (data-model.md).
  const artifacts: ArtifactView[] = projectArtifacts(events);
  // Landfall Edge T181/T182/T183 — three sections, each built by the lib that
  // owns its domain and folded here conditionally, mirroring `hasVetting`/
  // `hasClaims` above. Their ABSENCE is meaningful: an incident with no
  // `decisions` section decided nothing by vote, which is a different fact from
  // an incident whose proposals all stayed open.
  const decisions: DecisionsSection | undefined = hasProposals
    ? buildDecisions(projectProposals(events))
    : undefined;
  const ruledOut: RuledOutSection | undefined = hasRuledOut
    ? buildRuledOutSection(events)
    : undefined;
  const ownership: OwnershipSection | undefined = hasLineClaims
    ? buildOwnershipSection(events)
    : undefined;
  // Shared-context governance T068 (FR-026): the Main Context section, built by
  // the SAME fold the live governance view reads (`projectGovernance`), so the
  // record's entry/pull/removal trails are the widget's, not a second account.
  // Gate and roster come from the caller (see `PostmortemGovernanceOptions`);
  // their defaults keep this a pure replay.
  const mainContext: MainContextSection | undefined = hasGovernance
    ? buildMainContextSection(
        projectGovernance(events, {
          // FR-016: mode, policy and enabled-at all come from the caller, so a
          // report-only org's entries read `gate-shadow` here as they do live.
          gate: options?.governance?.gate ?? { mode: 'on' },
          roster: options?.governance?.roster ?? { members: [], joinedHumanCount: 0 },
          ...(options?.governance?.now ? { now: options.governance.now } : {}),
        }),
      )
    : undefined;
  // Research R15 / feature 20260921-101054-war-room-chat-context: every row
  // still pinned, gated against the SAME `admittedSeqs` the headline and the
  // "considered, not admitted" appendix above already computed. Present only
  // when non-empty (an un-pinned or never-pinned incident gets no section).
  const pinnedList = buildPinnedEntries(events, admittedSeqs);

  return {
    incidentId,
    // Absent rather than empty when the caller had none, matching the optional
    // sections below: an absent display id is a fact the renderer reacts to,
    // and an empty string would read as "resolved to nothing".
    ...(displayId && displayId.trim() ? { displayId: displayId.trim() } : {}),
    summary,
    rootCauseEstablished,
    // Absent, not `undefined`-valued, when nothing headlines: the serialized
    // record then has no `rootCause` key, matching the contract.
    ...(rootCause ? { rootCause } : {}),
    establishedFindings,
    consideredHypotheses: considered,
    timeline,
    widgets: widgetList,
    participants: participantList,
    remediations: remediationList,
    artifacts,
    ...(voice ? { voice } : {}),
    ...(onCall ? { onCall } : {}),
    ...(businessImpactSection(options?.businessImpact) ? { businessImpact: options!.businessImpact! } : {}),
    ...(wrongContext ? { wrongContext } : {}),
    ...(consideredNotAdmitted ? { consideredNotAdmitted } : {}),
    ...(decisions ? { decisions } : {}),
    ...(ruledOut ? { ruledOut } : {}),
    ...(ownership ? { ownership } : {}),
    ...(mainContext ? { mainContext } : {}),
    ...(pinnedList.length ? { pinned: { entries: pinnedList } } : {}),
  };
}

/**
 * Build the on-call section (feature 028): the resolved roster, whether each
 * responder was paged, and whether they engaged (their identity appears among the
 * incident participants), plus the paging/channel-mirror ledger. Never fabricates —
 * an empty/failed resolution yields an empty responder list.
 */
function buildOnCallSection(
  resolution: {
    outcome: string;
    responders: Array<{
      responderId: string;
      displayName: string;
      role: string;
      email?: string;
      slackHandle?: string;
    }>;
  },
  participants: ParticipantSection[],
  participantRawNames: ReadonlySet<string>,
  pagedResponderIds: Set<string>,
  channelMirrored: number,
  channelRef: string | undefined,
): OnCallSection {
  const participantKeys = new Set<string>(participantRawNames);
  for (const pt of participants) {
    if (pt.humanActorId) participantKeys.add(pt.humanActorId.toLowerCase());
    if (pt.displayName) participantKeys.add(pt.displayName.toLowerCase());
  }
  const engaged = (r: {
    responderId: string;
    displayName: string;
    email?: string;
    slackHandle?: string;
  }): boolean =>
    [r.responderId, r.displayName, r.email, r.slackHandle]
      .filter(Boolean)
      .some((k) => participantKeys.has(String(k).toLowerCase()));

  return {
    outcome: resolution.outcome,
    responders: resolution.responders.map((r) => ({
      responderId: r.responderId,
      // Printed as every other name in the record is (`readerName`); the
      // "engaged" match above keeps comparing the value the roster carried.
      displayName: readerName(r.displayName) || r.responderId,
      role: r.role,
      engaged: engaged(r),
      paged: pagedResponderIds.has(r.responderId),
    })),
    pagedCount: pagedResponderIds.size,
    channelMirrored,
    ...(channelRef ? { channelRef } : {}),
  };
}

/** ms → "m:ss" (or "h:mm:ss") for the voice digest. */
function voiceClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const sec = total % 60;
  const min = Math.floor(total / 60) % 60;
  const hr = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return hr > 0 ? `${hr}:${pad(min)}:${pad(sec)}` : `${min}:${pad(sec)}`;
}

/**
 * Deterministic voice summary section from the incident's voice.segment events
 * (feature 020d). Per-speaker utterance/talk-time rollup, distinct languages
 * (first-seen), and a chronological digest. Text is copied verbatim — untrusted
 * conversation data folded into the draft, never interpreted (constitution V).
 */
function buildVoiceSection(
  segments: Array<{ speaker: string; startMs: number; endMs: number; text: string; lang: string }>,
): VoiceSummarySection {
  const bySpeaker = new Map<string, VoiceSpeakerRollup>();
  const languages: string[] = [];
  let totalTalkMs = 0;
  for (const seg of segments) {
    const span = Math.max(0, seg.endMs - seg.startMs);
    totalTalkMs += span;
    const stat = bySpeaker.get(seg.speaker) ?? { speaker: seg.speaker, utterances: 0, talkMs: 0 };
    stat.utterances += 1;
    stat.talkMs += span;
    bySpeaker.set(seg.speaker, stat);
    if (!languages.includes(seg.lang)) languages.push(seg.lang);
  }
  return {
    segmentCount: segments.length,
    totalTalkMs,
    languages,
    speakers: [...bySpeaker.values()],
    digest: segments.map((seg) => `[${voiceClock(seg.startMs)}] ${seg.speaker}: ${seg.text}`),
  };
}

/** The two sentences an unestablished root cause prints (FR-015), by tense:
 * a closed incident's record is final, an open draft may still change. */
export const NO_ROOT_CAUSE_SENTENCE = {
  closed: 'No root cause was established.',
  open: 'No root cause has been established yet.',
} as const;

/** The sentence that follows an unestablished root cause when the room did
 * discuss a hypothesis: names it, its confidence, and why it is not in the
 * main context — so the record and the room's own view agree in one place. */
export function leadingHypothesisSentence(h: Hypothesis): string {
  const confidence = h.confidence != null ? ` (${Math.round(h.confidence * 100)}% confidence)` : '';
  // A shortfall is a sentence of its own; drop its stop so the line ends once.
  const reason = h.reason ? `: ${h.reason.trim().replace(/\.+$/, '')}` : '';
  return `The leading hypothesis, "${h.statement}"${confidence}, is not in the shared context${reason}.`;
}

/** How long a finding's statement may run inside the executive summary before
 * it is cut; the full text is in the Established findings section. */
export const SUMMARY_FINDING_MAX_CHARS = 120;

/** A statement shortened for the one-paragraph summary: whitespace collapsed,
 * trailing stops dropped (the sentence adds its own), cut with an ellipsis. */
function summaryStatement(statement: string): string {
  const flat = statement.replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
  return flat.length > SUMMARY_FINDING_MAX_CHARS
    ? `${flat.slice(0, SUMMARY_FINDING_MAX_CHARS - 1).trimEnd()}…`
    : flat;
}

/**
 * The summary sentence that follows an unestablished root cause when the room
 * DID admit findings (2026-09-28 room-trust fixes): without it the record read
 * as empty after real work. Names the earliest finding, shortened; the full
 * list is the Established findings section.
 */
export function establishedFindingsSentence(findings: readonly EstablishedFinding[]): string {
  if (!findings.length) return '';
  const first = `"${summaryStatement(findings[0].statement)}"`;
  return findings.length === 1
    ? `One finding was established: ${first}.`
    : `${findings.length} findings were established, starting with ${first}.`;
}

function buildSummary(
  rootCause: Hypothesis | undefined,
  widgets: number,
  participants: number,
  remediations: RemediationLedgerEntry[],
  incidentClosed: boolean,
  leading?: Hypothesis,
  findings: readonly EstablishedFinding[] = [],
): string {
  if (!rootCause && !widgets && !participants && remediations.length === 0 && findings.length === 0) {
    return 'No incident activity recorded yet.';
  }
  const parts: string[] = [];
  // #1301: an unsupported hypothesis is reported as exactly that — never as an
  // unqualified "likely root cause (N% confidence)". The denied resources are
  // named so a reader who never saw the room knows what the claim rests on.
  // Feature 20260904-095747 (FR-015): with no hypothesis in the main context
  // the record says so in words, in the tense the incident's status warrants.
  parts.push(
    !rootCause
      ? [
          incidentClosed ? NO_ROOT_CAUSE_SENTENCE.closed : NO_ROOT_CAUSE_SENTENCE.open,
          // 2026-09-28: what the room DID establish comes before what it
          // did not, so the first thing a reader meets is the accepted work.
          ...(findings.length ? [establishedFindingsSentence(findings)] : []),
          ...(leading ? [leadingHypothesisSentence(leading)] : []),
        ].join(' ')
      : rootCause.unsupported === true
        ? `Root cause not established — the leading hypothesis ("${rootCause.statement}") is unsupported: its cited evidence was denied${rootCause.evidenceDenied?.length ? ` (${rootCause.evidenceDenied.join(', ')})` : ''}.`
        : `Likely root cause: ${rootCause.statement}${rootCause.confidence != null ? ` (${Math.round(rootCause.confidence * 100)}% confidence)` : ''}.`,
  );
  // 2026-09-28 readable record: `widgets` counts every widget built in the
  // room, Beacon's and each responder's agent's, not only Beacon's.
  parts.push(
    `${participants} participant${participants === 1 ? '' : 's'} contributed; ${widgets} widget${widgets === 1 ? ' was' : 's were'} built.`,
  );
  if (remediations.length) parts.push(remediationSentence(remediations));
  return parts.join(' ');
}

/**
 * The executive summary's one sentence about fixes (2026-09-28). Landfall
 * suggests and a person applies outside it, so the sentence counts what was
 * suggested and what someone recorded as applied. A timeline recorded before
 * suggest-only remediation can still hold executed/failed records; those are
 * named as older records rather than silently dropped.
 */
export function remediationSentence(remediations: readonly RemediationLedgerEntry[]): string {
  const n = remediations.length;
  const applied = remediations.filter((r) => r.status === 'applied-externally').length;
  const executed = remediations.filter((r) => r.status === 'executed').length;
  const failed = remediations.filter((r) => r.status === 'failed').length;
  const suggested = n === 1 ? 'One fix was suggested' : `${n} fixes were suggested`;
  const older = executed || failed ? ` Older records: ${executed} executed, ${failed} failed.` : '';
  if (applied === 0) return older ? `${suggested}.${older}` : `${suggested}; none was recorded as applied yet.`;
  const who = applied === n ? (n === 1 ? 'it was' : 'all were') : `${applied} ${applied === 1 ? 'was' : 'were'}`;
  return `${suggested}; ${who} recorded as applied outside Landfall.${older}`;
}

/** Build the saved-draft snapshot event. */
export function draftedEvent(
  author: string,
  at: string,
  summary: string,
): { type: string; payload: Record<string, unknown> } {
  return { type: SCRIBE_EVENT_TYPES.drafted, payload: { author, at, summary } };
}

/** A business section is shown only when it has something to say. */
function businessImpactSection(b: BusinessImpactRecordSection | null | undefined): boolean {
  return !!b && (b.affected.length > 0 || b.predictedNotHurt.length > 0 || b.unmapped.length > 0);
}
