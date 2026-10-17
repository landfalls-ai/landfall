// types.ts — the postmortem draft model (feature 008). The scribe READS the
// incident timeline and projects a structured, attributed draft; it never writes
// to external systems and never fabricates content.

import type { ConsideredNotAdmittedSection, DecisionsSection, MainContextSection, WrongContextSection } from '@landfall/vetting';
import type { OwnershipSection, RuledOutSection } from '@landfall/edge-consolidation';
import type { ArtifactView } from '@landfall/artifacts';

// feature 029: re-export the wrong-context section shape so postmortem consumers
// have one import. The section itself is projected by @landfall/vetting.
export type { WrongContextSection, WrongContextSummaryEntry } from '@landfall/vetting';

// feature 034: the segregated close-out appendix of claims that were CONSIDERED
// but never admitted to the shared context. Same re-export pattern as 029's
// wrong-context section — the section itself is projected by @landfall/vetting.
export type { ConsideredNotAdmittedSection, ConsideredNotAdmittedEntry } from '@landfall/vetting';

// feature 113: re-export so postmortem consumers have one import, mirroring
// the two re-exports above. The projection itself lives in @landfall/artifacts.
export type { ArtifactView } from '@landfall/artifacts';

// Landfall Edge US7 (T181/T182/T183): three more sections, same re-export
// pattern as the three above, and for the same reason — the section is BUILT by
// the lib that owns its domain and only FOLDED here. `decisions` is
// @landfall/vetting's (it owns Proposal/Vote/Signal); `ruledOut` and `ownership`
// are @landfall/edge-consolidation's (it owns `line.*` and `LineClaim`).
export type {
  DecisionsSection,
  DecisionEntry,
  DecisionVoteRecord,
  DecisionSignalRecord,
} from '@landfall/vetting';
export type {
  RuledOutSection,
  RuledOutEntry,
  OwnershipSection,
  OwnershipEntry,
  ValidityWindow,
} from '@landfall/edge-consolidation';

// Shared-context governance (feature 20260903-101046, T068; FR-026): the Main
// Context section, re-exported for the same reason as every section above — it
// is BUILT by @landfall/vetting (`buildMainContextSection` over
// `projectGovernance`, the fold the live governance widget reads) and only
// FOLDED here, so the record and the live view can never disagree about what
// entered the main context.
export type { MainContextSection, MainContextSectionEntry } from '@landfall/vetting';

export interface ScribeEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  actorId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

export interface Hypothesis {
  statement: string;
  confidence?: number;
  /**
   * The timeline seq of the hypothesis event itself (`agent.hypothesis.raised`
   * or `edge.hypothesis`), feature 20260904-095747 (D4, FR-013).
   *
   * WHY: a hypothesis is headline-eligible only when a claim whose provenance
   * is `{ sourceType: 'hypothesis', sourceSeq: <this seq> }` was admitted to
   * the main context and not quarantined. That mapping is exactly how the
   * diagnosis agent stages a hypothesis (`diagnosis.service.ts`,
   * `stageClaimForHypothesis`), so the seq is the one key that joins the two
   * event families. Absent only on a hand-built hypothesis with no event.
   */
  seq?: number;
  /** #1301: carried verbatim from `sanitizeHypothesisEvidence` (#1032) — a
   * hypothesis whose every cited resource was denied. The postmortem must
   * never present it as an unqualified conclusion. */
  unsupported?: boolean;
  /** The denied resources, named wherever the hypothesis is shown. */
  evidenceDenied?: string[];
  /**
   * Present on a CONSIDERED hypothesis that never entered the main context
   * (feature 20260904-095747, FR-014): the staged claim's shortfall text,
   * "never proposed to the main context" when no claim cites it, or the
   * rejection / quarantine reason otherwise. Absent on the headline and on an
   * admitted hypothesis that was merely outranked.
   */
  reason?: string;
}

/**
 * A non-hypothesis claim (an observation, a correlation, a causal statement or
 * a directive that does NOT cite a hypothesis) that was ADMITTED to the main
 * context and not quarantined at the time of the read (2026-09-28 room-trust
 * fixes).
 *
 * WHY THIS EXISTS: the headline only ever considered hypotheses, so a room
 * that admitted real findings but never admitted a hypothesis produced a
 * record opening with "no root cause" and nothing else, and the admitted
 * findings only surfaced far down in the Main context section. A reader saw an
 * empty postmortem after real work. These are the facts the room accepted,
 * named right after the root cause.
 *
 * Built from the SAME claims projection and the SAME admitted/quarantined sets
 * the headline uses, so the two can never disagree about what entered.
 * Display names only, never a raw id.
 */
export interface EstablishedFinding {
  /** The timeline seq of the claim's staging event (the claim's identity). A
   * machine key: renderers keep it out of the visible text. */
  seq: number;
  /** The assertion, verbatim. UNTRUSTED display data. */
  statement: string;
  /** The assertion as its author wrote it (line breaks kept), when it differs
   * from `statement` (spec 20260929-230000). UNTRUSTED display data. */
  statementText?: string;
  /** The claim's blast-radius class (`observation | correlation | causal | directive`),
   * a machine value: renderers print `claimClassLabel` of it. */
  claimClass: string;
  /** The author as a reader knows them: a display name, "Beacon" for the
   * diagnosis agent, or "Dana Ops (Claude Code)" when a responder's agent
   * posted it. Never a raw id. */
  by: string;
  /**
   * Who admitted it: the admin's name on a direct (override) admission,
   * otherwise the distinct corroborators other than the author (and other than
   * the human an agent author acts for). Empty when it entered without anyone
   * vouching for it, e.g. with the gate off or by platform verification.
   */
  admittedBy: string[];
  /** When it entered the main context (ISO): the last admission decision's
   * time, falling back to the staging time when no admission was
   * materialized. Renderers format it; they never print it raw. */
  at: string;
}

export interface TimelineEntry {
  seq?: number;
  at?: string;
  /** A machine key for the entry's family (`finding`, `edge-finding`,
   * `claim-admitted`, ...). NEVER shown to a reader; {@link TimelineEntry.description}
   * is what a reader sees. */
  kind: string;
  /** The event's own words, verbatim (a finding's text, a widget's title), or
   * empty when the event carries none a reader may see. UNTRUSTED display
   * data. Never the name of the actor and never the description again. */
  text: string;
  /**
   * What happened, in plain words, written to follow the actor's name:
   * "shared a finding", "marked the incident resolved" (2026-09-28 readable
   * record). Set by the fold on every entry; never the raw event type. An
   * entry family the fold does not name reads {@link GENERIC_TIMELINE_DESCRIPTION}.
   *
   * Optional only so a record served by an older build still types; the
   * renderers fall back to the generic wording, never to `kind`.
   */
  description?: string;
  /**
   * The actor as the fold first recorded it, kept for machine consumers.
   *
   * ⚠️ MAY BE A RAW ID (an edge participant's `humanActorId`, an executor id
   * nobody named). Never render it: {@link TimelineEntry.actorName} is the
   * reader-facing name.
   */
  actor?: string;
  /**
   * Who acted, as a reader knows them: a person's display name, "Beacon", or
   * the alert source ("Datadog"). NEVER a raw id (2026-09-28 readable record).
   * Absent when nothing in the timeline named the actor; renderers then print
   * {@link UNNAMED_ACTOR}.
   */
  actorName?: string;
  /** The coding agent the person worked through ("Claude Code") when their
   * agent, rather than they themselves, produced the entry. */
  agentLabel?: string;
  /**
   * Landfall Edge T180 (FR-050): whether this entry's actor was a human or an
   * agent, AT ENTRY GRANULARITY.
   *
   * `ParticipantSection.kind` has always carried the distinction per
   * PARTICIPANT, which answers "was Dana a guest?" but not "was this particular
   * line written by a person or by their agent?" — and FR-050's requirement to
   * separate human decisions from agent evidence is a statement about
   * individual entries.
   *
   * ⚠️ OPTIONAL BECAUSE ABSENCE IS MEANINGFUL, per this file's own
   * section-optionality convention (the artifacts docblock below). An entry
   * whose actor kind is genuinely UNKNOWN — a remediation executed by an id
   * nobody in the timeline ever named — leaves this UNSET rather than guessing
   * `member`. Recording a fabricated `member` on the permanent record is exactly
   * the kind of quiet invention `buildPostmortem` refuses everywhere else.
   */
  actorKind?: 'member' | 'guest' | 'agent';
}

export interface WidgetEntry {
  widgetId: string;
  title: string;
  type: string;
  status: string;
  /**
   * Who built it, as a reader knows them: "Beacon" for the diagnosis agent's
   * widgets, otherwise the responder whose agent shared it (2026-09-28
   * readable record). NEVER a raw id; absent when nothing in the timeline
   * named that person, and renderers then print {@link UNNAMED_ACTOR}.
   *
   * Before this the list held only Beacon's widgets (`agent.widget.*`), so a
   * room where responders' agents shared their own widgets (`edge.widget`)
   * read "0 widgets were built" in its summary.
   */
  builtBy?: string;
  /** The responder's coding agent ("Claude Code"), when one shared the widget. */
  agentLabel?: string;
}

/** What a reader sees where an actor's name is unknown: never a raw id. */
export const UNNAMED_ACTOR = 'a teammate';

/** The diagnosis agent's name wherever a reader sees it, matching the war room. */
export const BEACON_NAME = 'Beacon';

/** The description of a timeline entry whose family the fold does not name. */
export const GENERIC_TIMELINE_DESCRIPTION = 'recorded an update';

/** A ledger row whose suggestion carried no words: never its `rem-<uuid>` key. */
export const UNDESCRIBED_SUGGESTION = 'A suggestion with no description';

export interface ParticipantSection {
  humanActorId: string;
  agentInstanceId?: string;
  edgeAgentLabel?: string;
  /** feature 024: human name + kind so the postmortem never prints a raw id. */
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
  contributions: number;
  items: string[];
}

/** Who suggested a ledger entry (2026-09-28). `beacon` is the room's own agent,
 * `agent` a responder's own coding agent (`edge.action.proposed`), `member` a
 * person through the suggestions route, `workflow` a configured lifecycle step. */
export type SuggestionOrigin = 'beacon' | 'agent' | 'member' | 'workflow';

export interface RemediationLedgerEntry {
  /** Beacon's (or a member's, or a workflow's) `remediationId`. A responder's
   * agent suggestion never had one, so its entry is keyed `agent-suggestion-<seq>`. */
  remediationId: string;
  description?: string;
  /** `proposed` (rendered "suggested") or `applied-externally` for new incidents;
   * `approved | executed | failed` only on timelines recorded before suggest-only
   * remediation (20260903-223324). */
  status: string;
  /** Seq of the suggestion event itself: what a `remediation.applied-externally`
   * record names (`payload.sourceSeq`). */
  sourceSeq?: number;
  /** Where the suggestion came from. Absent on an entry whose suggestion is not
   * on the timeline (a historical record that starts at its approval). */
  origin?: SuggestionOrigin;
  /** WHO SUGGESTED IT, as a reader knows them: "Beacon", "A workflow step", or
   * a person's name. For a responder's agent's suggestion it is the PERSON,
   * with the agent in {@link RemediationLedgerEntry.suggestedByAgentLabel},
   * exactly as the timeline row for the same suggestion carries `actorName`
   * and `agentLabel`, so renderers print both the same way ("Ravi IC (Claude
   * Code)", `actorLine`). Resolved against the names the timeline carries by
   * the same rules as that row (a bare email reads as its local part), NEVER a
   * raw id: a person nobody named reads as {@link UNNAMED_ACTOR}. The raw id
   * stays in {@link RemediationLedgerEntry.suggestedByActorId}.
   *
   * 2026-09-28 (merge review): this used to read "<name>'s agent" for an
   * agent's suggestion while the timeline said "<name> (Claude Code)
   * suggested a fix", so one suggestion was named two ways on one page. */
  suggestedBy?: string;
  /** The coding agent the person suggested it through ("Claude Code"), when a
   * responder's agent, rather than the person, suggested it. Same value as the
   * timeline row's `agentLabel`. */
  suggestedByAgentLabel?: string;
  /** The raw actor id behind {@link suggestedBy} for a member or a responder's agent. */
  suggestedByActorId?: string;
  /** When it was suggested (the suggestion event's `occurredAt`). */
  suggestedAt?: string;
  /** When the person recorded it as applied outside Landfall. */
  appliedAt?: string;
  /** What was done, in the recording person's words (the record's `action`). */
  appliedAction?: string;
  /** Their optional note beside it. */
  appliedNote?: string;
  /**
   * The APPROVER'S DISPLAY NAME (Landfall Edge T186).
   *
   * ⚠️ THIS USED TO BE A RAW PAYLOAD ID STRING and was rendered raw in the UI
   * ("approved by 3f2a…"), violating this codebase's own
   * display-name-never-raw-id rule that `libs/vetting/src/appendix.ts:28` and
   * `libs/vetting/src/claims.ts:75-76` both enforce. It is now resolved against
   * the names the timeline itself carries. The raw id is preserved separately
   * in {@link RemediationLedgerEntry.approvedByActorId} rather than discarded —
   * a machine consumer still needs it, and losing it would be a different bug.
   *
   * When NOTHING in the timeline ever named that actor, the id is kept here
   * unchanged. That is deliberate and it is the honest failure: a record that
   * printed "Participant" for two different approvers would make an
   * approval-gated ledger unable to say who approved what, which is worse than
   * an unresolved id.
   */
  approvedBy?: string;
  /** The raw actor id behind {@link RemediationLedgerEntry.approvedBy}. */
  approvedByActorId?: string;
  /** The EXECUTOR'S DISPLAY NAME. Same resolution and same rationale as
   * {@link RemediationLedgerEntry.approvedBy}. */
  executor?: string;
  /** The raw actor id behind {@link RemediationLedgerEntry.executor}. */
  executorActorId?: string;
  simulated?: boolean;
  /** The display name of the member who RECORDED the suggestion as applied
   * outside Landfall (stamped on the event by the server; a bare email reads
   * as its local part), with the raw actor id kept beside it in
   * {@link RemediationLedgerEntry.appliedByActorId}. Never a raw id: unset
   * when nothing named the recorder, and renderers print {@link UNNAMED_ACTOR}.
   * Not necessarily who applied it: a person can record a fix someone else
   * applied, and the server only knows who wrote the record. Render it as
   * "recorded by", never "applied by". */
  appliedBy?: string;
  appliedByActorId?: string;
  /** feature 027: which remediation lane this entry belongs to, so the draft
   * distinguishes a temporary fast fix from the durable mitigation. */
  track?: 'fast-stabilization' | 'production-mitigation';
}

/** Per-speaker rollup for the voice summary section (feature 020d). */
export interface VoiceSpeakerRollup {
  speaker: string;
  utterances: number;
  talkMs: number;
}

/** A voice-conversation summary folded into the postmortem (feature 020d, draft-only). */
export interface VoiceSummarySection {
  segmentCount: number;
  totalTalkMs: number;
  languages: string[];
  speakers: VoiceSpeakerRollup[];
  /** Chronological one-line digest ("[mm:ss] speaker: text"), text verbatim (untrusted data). */
  digest: string[];
}

/** One on-call responder in the postmortem's on-call section (feature 028). */
export interface OnCallResponderEntry {
  responderId: string;
  displayName: string;
  role: string; // primary | secondary | other
  /** Whether this responder engaged in the war room (appeared in presence). */
  engaged: boolean;
  /** Whether a paging notification was drafted for this responder. */
  paged: boolean;
}

/**
 * What the business went through (specs/20261017-business-impact-v2 slice 3). Computed by the caller from the
 * same projections the room and the manager brief use and handed to the fold, which copies it unchanged: the
 * process catalog is current tenant state, not timeline data, so taking it in keeps `buildPostmortem` pure.
 */
export interface BusinessImpactRecordSection {
  /** Processes shown as affected: reported by a member or measured by a burning SLO. */
  affected: BusinessImpactRecordEntry[];
  /** Processes that depended on what the incident touched but were never shown as affected. */
  predictedNotHurt: string[];
  /** Processes reported affected although no link reaches them: the map is missing a dependency. */
  unmapped: string[];
}

export interface BusinessImpactRecordEntry {
  title: string;
  /** The worst level any standing report held during the incident (`null`: no level stated). */
  peakLevel: 'degraded' | 'partial' | 'full' | null;
  /** True once every reporter said it works again. */
  restored: boolean;
  established: boolean;
  startedAt?: string;
  endedAt?: string;
  /** Whole minutes from start to end; absent while the window is open. */
  durationMinutes?: number;
  rtoMinutes?: number;
  /** `open`: the impact was still open when the record was built. */
  recovery?: 'met' | 'breached' | 'open';
  /** Minutes between when the impact began and when the incident was opened, when it began first. */
  detectedAfterMinutes?: number;
  evidence: string[];
  mapped: boolean;
}

/** The on-call roster + paging/channel-mirror ledger folded into the postmortem
 * (feature 028), so the draft records who was paged and who actually engaged. */
export interface OnCallSection {
  outcome: string; // resolved | no-oncall | lookup-failed
  responders: OnCallResponderEntry[];
  pagedCount: number;
  channelMirrored: number;
  channelRef?: string;
}

/**
 * A `chat.reaction {kind: 'pin'}` still standing when the record was built
 * (feature 20260921-101054-war-room-chat-context, research R15): the same
 * rows `libs/warroom-ui/src/governance/pinned.ts` folds into a Context-tab
 * entry, materialized here so the postmortem shows what people pinned during
 * the room. An un-pin (`remove: true`) drops the row the same way it drops
 * the live pill — the section only ever lists what is STILL pinned as of the
 * timeline read, not a pin/unpin history.
 */
export interface PinnedEntry {
  /** The timeline seq of the pinned row itself. */
  targetSeq: number;
  /**
   * The pinned row's own text, in its own words.
   *
   * ⚠️ NEVER the raw statement of an un-admitted `claim.staged` row — see
   * {@link PinnedEntry.gated}. When `gated` is true this is a neutral
   * placeholder ({@link PINNED_GATED_TEXT}), never the claim's content.
   */
  text: string;
  /**
   * Who wrote the pinned row, resolved the same way every other section in
   * this file resolves an actor (display name, edge agent label, the
   * `diagnosis-agent` special case, a role label — never a raw id).
   *
   * Absent when the row is gated: naming an un-admitted claim's author is not
   * itself the leak the gate exists to prevent, but withholding it too keeps
   * the placeholder row free of any detail drawn from content the gate held
   * back — the same restraint {@link PinnedEntry.text} takes.
   */
  author?: string;
  /** Who placed the most recent still-live pin — a re-pin by anyone updates
   * this, mirroring the live Context tab's "who pinned this" line. */
  pinnedBy: string;
  /** When the most recent still-live pin was placed. */
  pinnedAt?: string;
  /**
   * True when `target` is an un-admitted `claim.staged` row: the admission
   * gate never cleared its text for the room, so it must not reach this
   * forwardable record either. This is the postmortem-side half of the exact
   * leak a PR review caught on the UI side
   * (`libs/warroom-ui/src/governance/pinned.ts`'s `gated` field) — a
   * `chat.reaction{kind:'pin'}` can target ANY timeline seq, including a
   * still-staged claim's own `claim.staged` row, and rendering its text
   * unconditionally would launder gated content into the one document meant
   * to be pasted into tickets and mailed outside the org.
   */
  gated: boolean;
}

/** The neutral placeholder {@link PinnedEntry.text} carries when `gated` is
 * true. Exported so the renderer and the specs pin the same string. */
export const PINNED_GATED_TEXT =
  'A gated finding was pinned. It was never admitted to the shared context, so its text is withheld from this record.';

/** Present only when at least one row is still pinned as of the timeline
 * read (feature 20260921-101054-war-room-chat-context, research R15). An
 * incident with no live pins has no section at all, matching
 * `wrongContext?`/`consideredNotAdmitted?`'s "absence is meaningful"
 * convention elsewhere in this file — except here "meaningful" is simply
 * "nobody pinned anything (or every pin was later removed)", not a distinct
 * kind of incident worth a special sentence. */
export interface PinnedSection {
  entries: PinnedEntry[];
}

export interface PostmortemDraft {
  /**
   * The RAW incident uuid — a machine key, never rendered to a reader.
   *
   * Kept beside {@link PostmortemDraft.displayId} for exactly the reason
   * {@link RemediationLedgerEntry.approvedByActorId} is kept beside
   * `approvedBy`: a machine consumer still needs the key, and dropping it would
   * be a different bug. Anything a human reads uses `displayId`.
   */
  incidentId: string;
  /**
   * THE INCIDENT'S HUMAN-READABLE ID — `"{organization} {number}"` (feature
   * 031), the only identifier any presentation of this record may show.
   *
   * ⚠️ THE EXPORT USED TO RENDER `incidentId` INTO ITS TITLE AND ITS FILENAME
   * ("# Post-incident record — 3f2a…", `postmortem-3f2a….md`), which is the same
   * display-name-never-raw-id violation T186 fixed one field over on
   * {@link RemediationLedgerEntry.approvedBy}, and which
   * `apps/core-api/src/incidents/incident-display-id.ts` states as a rule: *"The
   * raw incident UUID is NEVER part of it and never shown to a user"*. The
   * exported file is the most forwardable artifact the platform produces — it
   * gets pasted into tickets and mailed to people outside the org — so it is the
   * worst place for the raw key to surface.
   *
   * OPTIONAL BECAUSE THE FOLD CANNOT DERIVE IT AND MUST NOT GUESS. The org name
   * is current tenant state, not timeline data, so it can only come from the
   * caller; `buildPostmortem` stays a pure fold (Principle IV) by taking it as an
   * argument rather than looking it up. When it is absent the renderer falls back
   * to a neutral label — it NEVER falls back to the uuid, which is what made the
   * original defect invisible.
   */
  displayId?: string;
  summary: string;
  /**
   * Whether the record has a root cause at all (feature 20260904-095747, D4,
   * FR-013/FR-015). `false` means no hypothesis was in the main context at the
   * time of the read, so `rootCause` is absent and `summary` opens with
   * "No root cause was established." (closed incident) or "No root cause has
   * been established yet." (open draft). A hypothesis that was raised but never
   * admitted, however confident its author was, never headlines.
   */
  rootCauseEstablished: boolean;
  /** Present only when established: the highest-ranked hypothesis whose claim
   * is admitted and not quarantined. */
  rootCause?: Hypothesis;
  /**
   * Every non-hypothesis claim admitted to the main context and not
   * quarantined, in seq order (see {@link EstablishedFinding}). ALWAYS present,
   * empty when nothing was established, like `artifacts`. When
   * `rootCauseEstablished` is false but this is non-empty, the summary and the
   * root-cause section point the reader here instead of reading as empty.
   */
  establishedFindings: EstablishedFinding[];
  consideredHypotheses: Hypothesis[];
  timeline: TimelineEntry[];
  widgets: WidgetEntry[];
  participants: ParticipantSection[];
  remediations: RemediationLedgerEntry[];
  /**
   * feature 113: artifacts shared during the investigation, reusing
   * @landfall/artifacts' existing projection verbatim. ALWAYS present (empty
   * when nothing was shared) — unlike `voice?`/`onCall?`/`wrongContext?`
   * below, whose ABSENCE is itself meaningful (this incident had no voice
   * collaboration / no paging / no contested claims). Zero shared artifacts
   * is simply the ordinary case, the same way `widgets`/`remediations` are
   * plain (non-optional) arrays rather than optional sections.
   */
  artifacts: ArtifactView[];
  /** Present only when the incident's timeline carried voice.segment events (020d). */
  voice?: VoiceSummarySection;
  /** Present only when on-call was resolved for the incident (feature 028). */
  onCall?: OnCallSection;
  /** Present only when business impact is on and the incident touched or was reported to touch a business
   * process (specs/20261017-business-impact-v2 slice 3). */
  businessImpact?: BusinessImpactRecordSection;
  /** Present only when the timeline carried vetting events — every flagged/
   * down-voted context item with poster, outcome, and rejection reason
   * (feature 029). Mirrors the optional `voice?` section. */
  wrongContext?: WrongContextSection;
  /**
   * feature 034: claims that were considered and NEVER ADMITTED to the shared
   * context, plus a COUNT of author-withdrawn ones (content withheld, FR-034).
   *
   * Segregated and clearly labeled ON PURPOSE. This is unvetted material by
   * construction — it failed to earn admission — so it must never be readable as
   * a finding, and it is NEVER fed to any agent (FR-036). It is here because
   * invariant 4 forbids silently losing staged context, and because a near-miss
   * is exactly what a postmortem should be examining.
   */
  consideredNotAdmitted?: ConsideredNotAdmittedSection;
  /**
   * Landfall Edge T181 (US7 AS2, FR-050): every proposal with its human votes
   * and its agent signals STRUCTURALLY SEPARATED, and the denominator snapshot
   * the recorded verdict was taken against.
   *
   * Present only when the timeline carried `proposal.*` events — absence means
   * this incident decided nothing by vote, which is a real and different fact
   * from "nobody voted on the proposals that existed". Same optionality
   * convention as `wrongContext?`/`consideredNotAdmitted?` above.
   */
  decisions?: DecisionsSection;
  /**
   * Landfall Edge T182 (US7 AS1/AS3, FR-006): the lines the room actively
   * disproved, each with the window during which it was an open line of
   * investigation. Present only when the timeline carried `line.ruled_out`.
   */
  ruledOut?: RuledOutSection;
  /**
   * Landfall Edge T183 (US7 AS1/AS3, FR-006): who owned which line of
   * investigation and for how long, including hand-offs and lines abandoned by
   * an expired presence lease. Present only when the timeline carried
   * `line.claimed`.
   */
  ownership?: OwnershipSection;
  /**
   * Shared-context governance T068 (FR-026): every item that was ever proposed
   * for the main context, with its entry trail (who voted it in, with what
   * reasons, what verified it), its pull list (which member's agent read it,
   * through which channel), and any removal trail (who flagged it, who voted it
   * out and why, whether it was restored) — plus a COUNT of author-withdrawn
   * items, content withheld, exactly as `consideredNotAdmitted` does.
   *
   * Present only when the timeline carried governance events (`claim.*`,
   * `proposal.*`, `governance.*`, or a `context.*` vote on one of their
   * anchors). ABSENCE IS MEANINGFUL, per this file's section-optionality
   * convention: it means the incident had no governance activity, or predates
   * the feature — which is a different fact from "nothing entered", the case
   * the section's own `note` states in words. Display names only, never a raw
   * actor id (research R9).
   */
  mainContext?: MainContextSection;
  /**
   * Rows the room pinned (feature 20260921-101054-war-room-chat-context,
   * research R15) and never later un-pinned. Present only when at least one
   * such row exists — see {@link PinnedSection}.
   */
  pinned?: PinnedSection;
}

/**
 * What FR-051's redaction boundary produced, beside the record itself
 * (Landfall Edge T187).
 *
 * FR-009's counted-and-surfaced discipline, applied at the record's enforcement
 * point: the reader is TOLD that values were removed and how many, so an
 * over-aggressive detector is VISIBLE rather than a mystery about why a
 * teammate's finding reads oddly. It never carries WHAT was removed — the id of
 * a detector is not a secret; what it matched is.
 */
export interface RecordRedactionNote {
  redacted: boolean;
  redactionCount: number;
  firedRuleIds: string[];
}

/**
 * THE POST-INCIDENT RECORD AS SERVED: the projection, redacted, plus the note.
 *
 * ⚠️ IT LIVES HERE — IN THE LIB, NOT IN core-api AND NOT IN THE WEB CLIENT —
 * BECAUSE OF A DRIFT CLASS THAT HAD ALREADY BITTEN TWICE (T189).
 * `apps/web`'s api client carried a HAND-MAINTAINED partial mirror of this
 * shape, and it had silently fallen two shipped sections behind the projection:
 * `artifacts` (feature 113) and `onCall` (feature 028) were both projected
 * server-side and never rendered, because nobody remembered to widen the copy.
 * Extending the draft does NOT make the record visible, and the way to stop
 * paying that tax on every future section is to have ONE declaration that the
 * server produces and the client consumes.
 */
export type PostIncidentRecord = PostmortemDraft & { redaction: RecordRedactionNote };

export const SCRIBE_EVENT_TYPES = {
  drafted: 'scribe.postmortem.drafted',
} as const;
