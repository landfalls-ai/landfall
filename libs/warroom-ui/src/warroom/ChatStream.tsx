// The scrolling incident-channel stream: central agent chat + every member's
// edge contributions + remediation lifecycle + human chat messages. The
// sub-tab narrows it to one member's own trail (US3). Auto-scrolls on append.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME } from '../lib/format';
import { projectRuns, type Run } from '../lib/projections/runs';
import { projectThreads } from '../lib/projections/threads';
import { projectReactions, REACTION_KINDS, type ReactionKind, type ReactionsByKind } from '../lib/projections/reactions';
import { firstUnreadSeq, readLastSeen, writeLastSeen } from '../lib/projections/unread';
import { FOLLOW_UP_EVENT_TYPES, isDeclarationRow, renderMessage, renderQueryGroup, type RenderContext } from './messageRenderers';
import { isRoomLinkRow } from './roomLinks';
import type { MemoryDecisionInfo } from './cards/MemoryProposalCard';
import type { RelatedJudgeInput, RelatedJudgmentInfo } from './cards/RelatedIncidentsCard';
import type { ConfirmMappingInput, RepoMappingConfirmedInfo } from './cards/ChangeCard';
import { deriveAppliedExternally, deriveRemediationStatus } from './remediationStatus';
import { deriveSuggestions, suggestionDescriptions, suggestionStates as foldSuggestionStates } from './suggestions';
import type { MarkAppliedHandler } from './hooks/useMarkApplied';
import { useWarroomStore } from './state/warroomStore';
import { groupChatRows, isQueryGroup, type ChatRow } from './coalesceQueries';
import { continuationFlags } from './authorKey';
import { answersFor, attachAutoReplies } from './answers';
import { WidgetBuildIndicator } from './WidgetBuildIndicator';
import { deriveWidgetBuild, type WidgetBuild } from './widgetBuild';
import { useStableSet } from './hooks/useStableSet';
import { RunProgressRow } from './RunProgressRow';
import { CLAIM_SOURCE_ROW_TYPES, claimsBySourceSeq, sourcedClaims, type SourceClaim } from './stagedBadge';
import { friendlyName } from './messageRenderers';
import { uninvolveCluster } from '../api/warroom';
import './stream.css';
import './cards.css';

// 20260903-223324 (US2): `edge.widget` left this list — a companion's widget is
// folded into the one widget-build indicator, not rendered as a chat row.
const EDGE_STREAM = [
  'edge.participant.joined',
  'edge.finding',
  'edge.query',
  'edge.hypothesis',
  'edge.action.proposed',
];

// 2026-09-13: what the humans SAID in the voice room is conversation, and a
// recording's start and stop are moments the room should see in the feed
// rather than only inside the voice modal. Partial (in-flight) transcripts are
// never timeline rows, so only finals arrive here.
export const VOICE_ROWS = ['voice.recording_started', 'voice.recording_stopped', 'voice.segment'];

// 20260921-101054 (FR-028..FR-030): the three card-proposing types — see
// `filterChatEvents`'s `isCard`.
// 20261002-second-brain-learning-cycle: plus `memory.learned`, the one
// informational card incident memory posts after a close. `memory.proposed`
// is no longer emitted; it stays here so a past room's card still renders,
// read-only.
const CARD_TYPES: ReadonlySet<string> = new Set([
  'memory.proposed',
  'memory.learned',
  'related.suggested',
  'changes.observed',
  // specs/20261003-020000-k8s-cluster-agent (S9): a Kubernetes cluster is part of this
  // investigation. Its removal (`cluster.uninvolved`) folds into the card, never a row.
  'cluster.involved',
  // specs/20261017-103618-handoff-brief: the resolve summary card, plus the system
  // line recording each handoff brief sent, skipped or failed.
  'catchup.sent',
  // specs/20261017-120818-jira-follow-ups: the six follow-up events, each a system line.
  ...FOLLOW_UP_EVENT_TYPES,
  // specs/20261017-130858-native-oncall: an escalation step passed over because nobody was on call.
  'oncall.escalation.skipped',
  // specs/20261017-oncall-routing-autopage: what routing decided for the incident.
  'oncall.routing.decided',
]);

/**
 * feature 034: a claim reaches the MAIN FEED only once it has been ADMITTED.
 * `claim.staged` rows are otherwise invisible here — they live in the opt-in
 * governance widget (formerly the StagingPanel) until they earn shared context. Re-projecting the same event
 * stream against `admittedClaimSeqs` is what makes `claim.admitted` move an item
 * INTO the feed and `claim.demoted` return it to staging, both within the
 * realtime window and with no separate list to keep in sync.
 */
/**
 * Feature 20260818-202035 (US3, T017): which `humanActorId` a plain human
 * `chat.message` belongs to. **Not** `payload.humanActorId` — verified by
 * direct re-read of `incidents.service.ts`'s `appendEvent()` that a
 * web-composer chat message never gets that field set at all (only
 * edge-authored events do, via a separate append path in `edge.service.ts`).
 * The real, always-populated field for a plain human message is the event's
 * own top-level `actorId` (`toTimelineDto`, `incidents.service.ts:915`) —
 * confirmed to live in the SAME identity space edge join's `humanActorId`
 * does (`edge-share.service.ts:176`: `humanActorId: sub`, the same JWT
 * subject `incidents.controller.ts`'s `appendEvent` passes as `actorId`).
 */
function chatMessageHumanActorId(e: IncidentEvent): string {
  return String(e.actorId ?? '');
}

/**
 * Which `humanActorId` an `agent.message` reply belongs to, for sub-tab
 * filtering — resolved via its `inReplyToSeq` link to the human `chat.message`
 * that asked it, NOT a new field on the reply's own payload (the reply's
 * payload shape stays exactly what US1 already ships; see
 * contracts/agent-message-real-reply.md's "zero new fields" decision). A
 * reply with no resolvable source question (e.g. the FR-003 over-budget
 * deferral notice, which still carries `inReplyToSeq` pointing at the message
 * that triggered it) resolves the same way.
 */
function humanActorIdForSeq(events: readonly IncidentEvent[], seq: number | undefined): string {
  if (typeof seq !== 'number') return '';
  const source = events.find((e) => e.seq === seq && e.type === 'chat.message');
  return source ? chatMessageHumanActorId(source) : '';
}

/**
 * What the stream makes of the room's events: the rows it may show, the runs folded into
 * progress rows, the widget-build counts, and whether that leaves the stream empty. Computing
 * it is a linear pass (filter, project the runs, fold their steps, derive the widget build)
 * over every event, so it is computed ONCE per change of the event list (`RoomPanel` memoises
 * it and hands it to the stream; the stream memoises its own when it is given none), never once
 * for the stream and again for each thing that needs to know whether it is empty.
 */
export interface ChatFold {
  /** The events that survive the sub-tab, quarantine and claim rules. */
  visibleEvents: IncidentEvent[];
  runs: Run[];
  /** `visibleEvents` minus the rows folded into a run's progress row: what the stream lists. */
  chatEvents: IncidentEvent[];
  widgetBuild: WidgetBuild;
  /** Nothing in the stream but the room's own declaration line, and no widget being built. */
  empty: boolean;
}

export function foldChat(
  events: IncidentEvent[],
  subTab: string,
  admittedClaimSeqs?: Set<number>,
  quarantinedSeqs?: ReadonlySet<number>,
): ChatFold {
  const visibleEvents = filterChatEvents(events, subTab, admittedClaimSeqs, quarantinedSeqs);
  // 20260921-101054 (FR-009, R5): one RunProgressRow per run, at the position
  // of its `agent.run.started`; the steps and the terminal row fold into it.
  // Projected over the VISIBLE events so a sub-tab never shows a run it
  // cannot see the start of.
  const runs = projectRuns(visibleEvents);
  const folded = foldedRunSeqs(visibleEvents, runs);
  const chatEvents = visibleEvents.filter((e) => !folded.has(e.seq ?? -1));
  // 20260903-223324 (US2): the widget-build indicator counts as content for the empty state.
  const widgetBuild = deriveWidgetBuild(events, subTab);
  const empty = chatEvents.every(isDeclarationRow) && widgetBuild.building + widgetBuild.added + widgetBuild.failed === 0;
  return { visibleEvents, runs, chatEvents, widgetBuild, empty };
}

/**
 * Is the stream empty: nothing in it but the room's own declaration line, and no widget being built
 * (specs/20261018-ui-overhaul, T042). The stream's own empty line uses the same decision (`foldChat`),
 * so the two cannot disagree about whether the room has said anything yet. The composer's "try"
 * suggestion and the bar's search follow it.
 */
export function isStreamEmpty(
  events: IncidentEvent[],
  subTab: string,
  admittedClaimSeqs?: Set<number>,
  quarantinedSeqs?: ReadonlySet<number>,
): boolean {
  return foldChat(events, subTab, admittedClaimSeqs, quarantinedSeqs).empty;
}

export function filterChatEvents(
  events: IncidentEvent[],
  subTab: string,
  admittedClaimSeqs?: Set<number>,
  /** Feature 029: rows hidden from the main feed (voted wrong). Applied
   * BEFORE the fold below, so a claim never folds onto a row nobody sees. */
  quarantinedSeqs?: ReadonlySet<number>,
): IncidentEvent[] {
  // `admittedClaimSeqs` is no longer used to decide VISIBILITY here — a
  // `claim.staged` row now always reaches the feed (20260921-101054, FR-031):
  // an admitted one renders its full row, an un-admitted one renders the
  // muted `StagedPlaceholder` (both in `renderMessage`, which reads the same
  // set from `RenderContext.admittedClaimSeqs`). It stays a parameter here
  // only for call-site compatibility; sub-tab scoping is unchanged.
  void admittedClaimSeqs;
  // 2026-09-28 (room-trust fixes): an edge agent's share is ONE row. Its
  // `claim.staged` cites the `edge.finding`/`edge.hypothesis` it was proposed
  // from; when that source row is in the stream the claim folds onto it (the
  // source row carries the claim's state, see `claimsBySourceSeq`) and the
  // claim's own row is dropped. A claim with no source row here (Beacon's,
  // one staged by hand) keeps its row exactly as before.
  //
  // The fold runs over the rows that SURVIVE every other filter (sub-tab and
  // quarantine), never the raw list: a claim whose source row is quarantined
  // or out of this viewer's sub-tab keeps its own row, otherwise both would
  // vanish and an admitted claim would show nowhere (review finding 6).
  const shown = visibleBeforeFold(events, subTab).filter((e) => !(quarantinedSeqs?.has(e.seq ?? -1) ?? false));
  const folded = sourcedClaims(shown);
  return shown.filter((e) => !(e.type === 'claim.staged' && typeof e.seq === 'number' && folded.has(e.seq)));
}

/** `filterChatEvents` minus the claim fold: the sub-tab and type rules. */
function visibleBeforeFold(events: IncidentEvent[], subTab: string): IncidentEvent[] {
  return events.filter((e) => {
    if (e.type === 'claim.staged') {
      return (
        subTab === 'all' ||
        String((e.payload as { humanActorId?: string }).humanActorId ?? '') === subTab
      );
    }
    // 20260903-223324 (US2): no `agent.widget.*` row is a chat item any more —
    // feature 024's "being built" narration and the "✦ Added" chip are folded
    // into the single WidgetBuildIndicator below the rows.
    // 20260903-223324 (US1): `agent.remediation.proposed` is not a row either;
    // the promoted `remediation.proposed` is the one suggestion line.
    const isAgentChat =
      e.type.startsWith('agent.') &&
      !e.type.startsWith('agent.widget.') &&
      e.type !== 'agent.remediation.proposed';
    const isEdge = EDGE_STREAM.includes(e.type);
    // 20260903-223324 (US1): only a suggestion and the record that it was applied
    // outside Landfall are rows; approved/executing/executed/failed are historical.
    const isRemediation =
      e.type === 'remediation.proposed' || e.type === 'remediation.applied-externally';
    const isChat = e.type === 'chat.message';
    // Feature 20260817-095429: pin/unpin system lines (FR-014).
    const isPin = e.type === 'widget.pinned' || e.type === 'widget.unpinned';
    // FR-009: resolution / reopen show in the feed as system lines.
    // 2026-09-28 (room copy and declare): so do a declaration that says
    // something (who, what) and a person setting the severity.
    const isStatus =
      e.type === 'status.changed' || e.type === 'severity.changed' || isDeclarationRow(e);
    // Feature 20260818 (incident-lifecycle-workflows, senior review M4): a
    // stage advance and a workflow-configured query step's finding are
    // otherwise silently dropped from the feed — this allowlist is opt-in,
    // not opt-out. `remediation.proposed` from a workflow action step
    // already passes via `isRemediation` above (same event type, just a new
    // `origin`), so nothing extra is needed for that half.
    const isWorkflow = e.type === 'stage.changed' || e.type === 'workflow.finding';
    // 20260904-090804: a provider's repeat / recovery on an already-open room.
    const isTriggerFollowUp = e.type === 'trigger.repeated' || e.type === 'trigger.recovered';
    // The room's links outside Landfall: the opening alert's, and views linked since.
    const isLink = isRoomLinkRow(e);
    const isVoice = VOICE_ROWS.includes(e.type);
    // 20260921-101054 (FR-009/R5): `agent.step` and the `agent.run.*` trio
    // already pass through `isAgentChat`; ChatStream folds them into one
    // RunProgressRow per run. The roster's listening toggle is a system line.
    const isListening = e.type === 'beacon.listening.changed';
    // 20260921-101054 (FR-028..FR-030, contracts/events.md "Chat feed
    // rendering"): the three card-proposing types render; their own decision/
    // judgment/confirmation types (`memory.proposal.decided`, `related.judged`,
    // `repo.mapping.confirmed`) and the derived `claim.admitted` do NOT — they
    // update their parent card in place via `RenderContext`'s projections
    // (computed over the FULL, unfiltered `events`), never a row of their own.
    const isCard = CARD_TYPES.has(e.type);
    if (
      !isAgentChat &&
      !isEdge &&
      !isRemediation &&
      !isChat &&
      !isPin &&
      !isStatus &&
      !isWorkflow &&
      !isTriggerFollowUp &&
      !isLink &&
      !isVoice &&
      !isListening &&
      !isCard
    )
      return false;
    if (subTab !== 'all') {
      // The voice room is the whole room's; it belongs to no sub-investigation.
      if (isVoice) return false;
      if (isListening) return false;
      // Org/incident-wide, like the voice room and the listening toggle — not
      // attributable to one member's sub-investigation trail.
      if (isCard) return false;
      if (isLink) return false;
      if (isEdge || isRemediation) {
        return String((e.payload as { humanActorId?: string }).humanActorId ?? '') === subTab;
      }
      // Feature 20260818-202035 (US3, T017, senior-review finding 6): a
      // sub-investigation tab used to admit NEITHER a human's own chat
      // messages NOR Beacon's replies to them — confirmed by direct re-read
      // that only isEdge/isRemediation rows passed here, so a directed
      // question asked from within a sub-investigation, and its real reply,
      // both rendered nowhere. `chat.message` rows resolve their own
      // humanActorId directly; `agent.message`(-shaped, i.e. isAgentChat)
      // replies resolve it via `inReplyToSeq`.
      if (isChat) {
        return chatMessageHumanActorId(e) === subTab;
      }
      if (e.type === 'agent.message') {
        const inReplyToSeq = (e.payload as { inReplyToSeq?: number } | undefined)?.inReplyToSeq;
        return humanActorIdForSeq(events, inReplyToSeq) === subTab;
      }
      return false;
    }
    return true;
  });
}

/** Feature 029: which feed events a participant can flag as wrong context
 * (chat messages, findings, and hypotheses — telemetry query results are
 * re-derivable). #1033: without hypotheses here, a wrong root-cause guess had
 * no way to ever be flagged, so the widgets echoing it (w-status,
 * w-remediation) kept showing it as current forever. */
const FLAGGABLE = new Set([
  'chat.message',
  'agent.message',
  'agent.finding',
  'edge.finding',
  'agent.hypothesis.raised',
]);
function flagKindOf(type: string): 'chat.message' | 'finding' {
  return type === 'chat.message' || type === 'agent.message' ? 'chat.message' : 'finding';
}

/** FR-010: a template-built ("no model") reply, i.e. an automatic failure line. */
export function isAutoReplyFailure(e: IncidentEvent): boolean {
  return e.type === 'agent.message' && e.payload?.disclosedAsTemplated === true;
}

/** A run of consecutive identical auto-reply failures, rendered once with a count. */
export interface AutoReplyRun {
  kind: 'autoreply-run';
  events: IncidentEvent[];
}

export type StreamRow = ChatRow<IncidentEvent> | AutoReplyRun;

export function isAutoReplyRun(row: StreamRow): row is AutoReplyRun {
  return (row as AutoReplyRun).kind === 'autoreply-run';
}

/**
 * FR-010: consecutive `disclosedAsTemplated` replies with identical text
 * become one row. Only runs of two or more collapse; a lone failure renders
 * exactly as before. Pure, so it is testable without React.
 */
export function collapseAutoReplyFailures(rows: readonly ChatRow<IncidentEvent>[]): StreamRow[] {
  const out: StreamRow[] = [];
  for (const row of rows) {
    if (!isQueryGroup(row) && isAutoReplyFailure(row)) {
      const prev = out[out.length - 1];
      const text = String(row.payload?.text ?? '');
      if (prev && !isAutoReplyRun(prev) && !isQueryGroup(prev) && isAutoReplyFailure(prev)) {
        if (String(prev.payload?.text ?? '') === text) {
          out[out.length - 1] = { kind: 'autoreply-run', events: [prev, row] };
          continue;
        }
      } else if (prev && isAutoReplyRun(prev)) {
        const last = prev.events[prev.events.length - 1];
        if (String(last.payload?.text ?? '') === text) {
          prev.events.push(row);
          continue;
        }
      }
    }
    out.push(row);
  }
  return out;
}

/**
 * FR-009: which visible rows are folded into a RunProgressRow and must not
 * render on their own — every `agent.step`, and the terminal
 * `agent.run.concluded|gaveup` of a run that has a visible start. A terminal
 * with no run open (history from before the start was visible) keeps its
 * old system-line rendering.
 */
export function foldedRunSeqs(events: readonly IncidentEvent[], runs: readonly Run[]): Set<number> {
  const hidden = new Set<number>();
  for (const run of runs) {
    for (const s of run.steps) hidden.add(s.seq);
    if (run.endedSeq != null) hidden.add(run.endedSeq);
  }
  for (const e of events) {
    if (e.type === 'agent.step' && typeof e.seq === 'number') hidden.add(e.seq);
  }
  return hidden;
}

/** specs/20261017-120818-jira-follow-ups: followUpId to its latest description, for the update lines. */
export function followUpTextsById(events: readonly IncidentEvent[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of events) {
    if (e.type !== 'followup.created' && e.type !== 'followup.updated') continue;
    const p = (e.payload ?? {}) as { followUpId?: unknown; description?: unknown };
    if (typeof p.followUpId === 'string' && typeof p.description === 'string' && p.description.trim()) {
      out.set(p.followUpId, p.description.trim());
    }
  }
  return out;
}

/**
 * 2026-09-28 (room copy and declare): every `edge.widget` event's seq → its
 * title. A pin (`widget.pinned {sourceSeq}`) points at one of these seqs, and
 * the room line names the widget by it rather than printing "#<seq>". A pin
 * whose widget is older than the loaded page falls back to "a widget".
 */
export function widgetTitlesBySeq(events: readonly IncidentEvent[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const e of events) {
    if (e.type !== 'edge.widget' || typeof e.seq !== 'number') continue;
    const title = (e.payload as { title?: unknown } | undefined)?.title;
    if (typeof title === 'string' && title.trim()) out.set(e.seq, title.trim());
  }
  return out;
}

function listeningLine(e: IncidentEvent): string {
  const p = e.payload ?? {};
  const who =
    typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : 'Someone';
  return `${who} turned ${AGENT_NAME} listening ${p.listening === false ? 'off' : 'on'}`;
}


// ── 20260921-101054 (FR-015..FR-017, FR-019; T030) ─────────────────────────
// Pure pieces of the stream's new anatomy, exported for tests: thread runs,
// reaction pills, the unread divider, day separators, the jump control.

/** Rows a member can react to (FR-016) and reply to (FR-015). */
export const REACTABLE: ReadonlySet<string> = new Set([
  'chat.message',
  'agent.finding',
  'edge.finding',
  'agent.hypothesis.raised',
]);

/** The four reactions, and nothing else (FR-016). */
export const REACTION_LABEL: Record<ReactionKind, { emoji: string; label: string }> = {
  on_it: { emoji: '👀', label: 'on it' },
  confirmed: { emoji: '✅', label: 'confirmed' },
  ruled_out: { emoji: '❌', label: 'ruled out' },
  pin: { emoji: '📌', label: 'pinned' },
};

/** A thread folds after this many replies; the rest sit in a `<details>`. */
export const THREAD_FOLD = 5;

/** The stream is "scrolled up" past this many px from the bottom (FR-017). */
export const JUMP_THRESHOLD_PX = 400;

/** The seq a stream row answers to: the event's own, a query group's first,
 * a collapsed auto-reply run's last. */
export function rowSeq(row: StreamRow): number | undefined {
  if (isAutoReplyRun(row)) return row.events[row.events.length - 1]?.seq;
  if (isQueryGroup(row)) return row.firstSeq;
  return row.seq;
}

/** When the row happened (its first event's `occurredAt`). */
export function rowTime(row: StreamRow): string | undefined {
  if (isAutoReplyRun(row)) return row.events[0]?.occurredAt;
  if (isQueryGroup(row)) return row.events[0]?.occurredAt;
  return row.occurredAt;
}

export interface ThreadBlock {
  row: StreamRow;
  /** Replies pulled under this root, in seq order; empty for a plain row. */
  replies: StreamRow[];
}

/**
 * FR-015: group the stream rows into thread blocks. A `chat.message` reply
 * (per `projectThreads`) whose root row is in `rows` moves out of its
 * chronological slot and under its root; every other row, and a reply whose
 * root is not visible here, stays where it is. Only human chat rows thread —
 * Beacon's `agent.message` replies keep the answer-line treatment
 * (`answers.ts`), which already points them at their question.
 */
export function threadRuns(rows: readonly StreamRow[], threads: Map<number, number[]>): ThreadBlock[] {
  const rootOfReply = new Map<number, number>();
  for (const [root, replies] of threads) for (const r of replies) rootOfReply.set(r, root);
  const blocks: ThreadBlock[] = [];
  const blockByRoot = new Map<number, ThreadBlock>();
  for (const row of rows) {
    const seq = rowSeq(row);
    const isChatEvent = !isAutoReplyRun(row) && !isQueryGroup(row) && row.type === 'chat.message';
    if (isChatEvent && typeof seq === 'number') {
      const root = rootOfReply.get(seq);
      const block = root !== undefined ? blockByRoot.get(root) : undefined;
      if (block) {
        block.replies.push(row);
        continue;
      }
    }
    const block: ThreadBlock = { row, replies: [] };
    blocks.push(block);
    if (isChatEvent && typeof seq === 'number') blockByRoot.set(seq, block);
  }
  return blocks;
}

function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "Today", "Yesterday", else a short local date (with the year when it differs). */
export function dayLabel(d: Date, now: Date = new Date()): string {
  const key = localDayKey(d);
  if (key === localDayKey(now)) return 'Today';
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (key === localDayKey(y)) return 'Yesterday';
  const opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

/**
 * FR-017: where a day separator goes — render index → label — whenever the
 * local calendar day changes between consecutive rows (the first dated row
 * gets one too). Rows without a time neither get nor reset a separator.
 */
export function daySeparators(rows: readonly { occurredAt?: string }[], now: Date = new Date()): Map<number, string> {
  const out = new Map<number, string>();
  let prev: string | null = null;
  rows.forEach((r, i) => {
    if (!r.occurredAt) return;
    const d = new Date(r.occurredAt);
    if (Number.isNaN(d.getTime())) return;
    const key = localDayKey(d);
    if (key !== prev) out.set(i, dayLabel(d, now));
    prev = key;
  });
  return out;
}

/** Whether the viewer currently holds `kind` on row `seq`. */
export function viewerReacted(
  reactions: Map<number, ReactionsByKind>,
  seq: number,
  kind: ReactionKind,
  viewerId: string | undefined,
): boolean {
  if (!viewerId) return false;
  return reactions.get(seq)?.[kind]?.has(viewerId) ?? false;
}

/** Rows the room ruled out by reaction: their confidence chip reads "ruled out". */
export function ruledOutFromReactions(reactions: Map<number, ReactionsByKind>): Set<number> {
  const out = new Set<number>();
  for (const [seq, byKind] of reactions) if (byKind.ruled_out && byKind.ruled_out.size > 0) out.add(seq);
  return out;
}

/** actorId → display name, from every row that stamps one (the server stamps
 * `displayName` on human-only events, so a reaction names its own actor). */
export function actorNames(events: readonly IncidentEvent[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const name = typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : null;
    if (!name) continue;
    if (typeof e.actorId === 'string' && e.actorId) out.set(e.actorId, name);
    if (typeof p.humanActorId === 'string' && p.humanActorId) out.set(p.humanActorId, name);
  }
  return out;
}

/** The name a reply qualifier shows for its parent row. */
export function authorNameOf(e: IncidentEvent, names: Map<string, string>): string {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  if (typeof p.displayName === 'string' && p.displayName.trim()) return p.displayName.trim();
  if (e.type.startsWith('agent.')) return AGENT_NAME;
  const id = typeof e.actorId === 'string' && e.actorId ? e.actorId : typeof p.humanActorId === 'string' ? p.humanActorId : '';
  return (id && names.get(id)) || 'a member';
}

/** FR-017: the "jump to latest" control shows once the viewer is more than
 * `JUMP_THRESHOLD_PX` above the bottom. */
export function jumpVisible(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight > JUMP_THRESHOLD_PX;
}

// ── 20260921-101054 (FR-028..FR-031, T053/T056): folds over the FULL event
// list for the four card kinds — a decision/judgment/confirmation/admission
// can arrive well after (and outside the sub-tab of) the row it updates, so
// each of these is computed once, over `events`, and handed to `renderMessage`
// via `RenderContext` rather than re-derived per row.

/** `proposedSeq` → `factKey` → the decision recorded for it (FR-028). A
 * concurrent double-decide (two members accept the same fact) yields ONE
 * entry here too — the later event in the timeline simply overwrites the
 * earlier map entry, same "last write wins" shape the server enforces. */
export function projectMemoryDecisions(
  events: readonly IncidentEvent[],
): Map<number, Map<string, MemoryDecisionInfo>> {
  const out = new Map<number, Map<string, MemoryDecisionInfo>>();
  for (const e of events) {
    if (e.type !== 'memory.proposal.decided') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const proposedSeq = typeof p.proposedSeq === 'number' ? p.proposedSeq : undefined;
    const factKey = typeof p.factKey === 'string' ? p.factKey : undefined;
    const decision = p.decision;
    if (
      proposedSeq === undefined ||
      !factKey ||
      (decision !== 'accepted' && decision !== 'edited' && decision !== 'rejected')
    )
      continue;
    let byFact = out.get(proposedSeq);
    if (!byFact) {
      byFact = new Map();
      out.set(proposedSeq, byFact);
    }
    byFact.set(factKey, {
      decision,
      displayName: typeof p.displayName === 'string' ? p.displayName : undefined,
      expiresAt: typeof p.expiresAt === 'string' ? p.expiresAt : undefined,
      edited:
        p.edited && typeof p.edited === 'object'
          ? (p.edited as { title?: string; summary?: string })
          : undefined,
    });
  }
  return out;
}

/** `suggestedSeq` → `incidentId` → the judgment recorded for it (FR-029). */
export function projectRelatedJudgments(
  events: readonly IncidentEvent[],
): Map<number, Map<string, RelatedJudgmentInfo>> {
  const out = new Map<number, Map<string, RelatedJudgmentInfo>>();
  for (const e of events) {
    if (e.type !== 'related.judged') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const suggestedSeq = typeof p.suggestedSeq === 'number' ? p.suggestedSeq : undefined;
    const incidentId = typeof p.incidentId === 'string' ? p.incidentId : undefined;
    const verdict = p.verdict;
    if (suggestedSeq === undefined || !incidentId || (verdict !== 'related' && verdict !== 'not_related'))
      continue;
    let byIncident = out.get(suggestedSeq);
    if (!byIncident) {
      byIncident = new Map();
      out.set(suggestedSeq, byIncident);
    }
    byIncident.set(incidentId, {
      verdict,
      displayName: typeof p.displayName === 'string' ? p.displayName : undefined,
    });
  }
  return out;
}

/**
 * specs/20261003-020000-k8s-cluster-agent (S9): `cluster.involved` seq to who took that
 * cluster out of the investigation, for the card's "Removed" line. A `cluster.uninvolved`
 * closes the live involvement of its connection; an involvement added again later is a new
 * card with its own seq.
 */
export function projectClusterRemovals(events: readonly IncidentEvent[]): Map<number, { by?: string }> {
  const out = new Map<number, { by?: string }>();
  const live = new Map<string, number>();
  const rows = [...events].filter((e) => typeof e.seq === 'number').sort((a, b) => (a.seq as number) - (b.seq as number));
  for (const e of rows) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const connectionId = typeof p.connectionId === 'string' ? p.connectionId : undefined;
    if (!connectionId) continue;
    // A MySQL agent and a cluster may share a connection id; absent means a cluster.
    const key = `${typeof p.integrationId === 'string' ? p.integrationId : 'kubernetes'}/${connectionId}`;
    if (e.type === 'cluster.involved' && !live.has(key)) live.set(key, e.seq as number);
    if (e.type === 'cluster.uninvolved') {
      const seq = live.get(key);
      if (seq === undefined) continue;
      live.delete(key);
      out.set(seq, typeof p.displayName === 'string' ? { by: p.displayName } : {});
    }
  }
  return out;
}

/** Every `repo.mapping.confirmed` seen so far (FR-030). */
export function projectMappingConfirmations(
  events: readonly IncidentEvent[],
): RepoMappingConfirmedInfo[] {
  const out: RepoMappingConfirmedInfo[] = [];
  for (const e of events) {
    if (e.type !== 'repo.mapping.confirmed') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (typeof p.owner !== 'string' || typeof p.repo !== 'string') continue;
    out.push({
      service: typeof p.service === 'string' ? p.service : undefined,
      owner: p.owner,
      repo: p.repo,
      displayName: typeof p.displayName === 'string' ? p.displayName : undefined,
    });
  }
  return out;
}

/** A `claim.staged`'s own seq → the admitter's display name, from
 * `claim.admitted` (present only when the admission carried a human/agent
 * actor — a quorum-crossed admission with no single actor leaves the claim
 * without an "admitted by" tag, which is the correct read: nobody in
 * particular did it). */
export function admittedByFrom(events: readonly IncidentEvent[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const e of events) {
    if (e.type !== 'claim.admitted') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const claimSeq = typeof p.claimSeq === 'number' ? p.claimSeq : undefined;
    const name = typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : undefined;
    if (claimSeq === undefined || !name) continue;
    out.set(claimSeq, name);
  }
  return out;
}

function shortName(id: string, names: Map<string, string>): string {
  return names.get(id) ?? (/^[0-9a-f-]{20,}$/i.test(id) ? `member ${id.slice(0, 8)}` : id);
}

function ReactionPills({
  byKind,
  names,
  viewerId,
}: {
  byKind: ReactionsByKind;
  names: Map<string, string>;
  viewerId?: string;
}): React.ReactElement | null {
  const kinds = REACTION_KINDS.filter((k) => (byKind[k]?.size ?? 0) > 0);
  if (kinds.length === 0) return null;
  return (
    <div className="wr-reactions" data-testid="reactions">
      {kinds.map((k) => {
        const who = [...(byKind[k] as Set<string>)];
        const mine = !!viewerId && who.includes(viewerId);
        return (
          <span
            key={k}
            className={`wr-reaction-pill${mine ? ' wr-reaction-pill--mine' : ''}`}
            data-kind={k}
            title={`${REACTION_LABEL[k].label}: ${who.map((id) => shortName(id, names)).join(', ')}`}
          >
            <span aria-hidden="true">{REACTION_LABEL[k].emoji}</span> {REACTION_LABEL[k].label} · {who.length}
          </span>
        );
      })}
    </div>
  );
}

interface ChatStreamProps {
  events: IncidentEvent[];
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
  /** #1132: archived room — the empty feed says the room is archived. */
  archived?: boolean;
  /** 20260822-beacon-core-loop-hardening (Story 4): threaded into renderMessage's
   * RenderContext — gates the "not directed at Beacon" chat indicator. */
  incidentOpen?: boolean;
  /** Feature 029: seqs quarantined (voted-wrong) — hidden from the main feed. */
  quarantinedSeqs?: Set<number>;
  /** Feature 029: flag a specific feed event as wrong/misleading context. */
  onFlag?: (targetSeq: number, kind: 'chat.message' | 'finding') => void;
  /** Feature 034: claims that have EARNED admission. Staged claims are absent
   * from the main feed entirely — they are not "collapsed", they are not here. */
  admittedClaimSeqs?: Set<number>;
  /** #253 shadow mode: claims an ENABLED gate would have held in staging. In
   * shadow every claim is admitted, so these rows are all present in the feed —
   * this only badges them. Empty in every mode but shadow. */
  shadowExcludedSeqs?: Set<number>;
  /** Feature 20260904-095747 (D1): edge rows that are sources of a still-staged
   * claim — in the members' feed, waiting for the room. */
  stagedSourceSeqs?: Set<number>;
  /** 20260903-223324 (US2): host override for the widget-build indicator's
   * "show" — a host whose Context tab unmounts the canvas returns to it first. */
  onShowWidget?: (widgetId: string) => void;
  /** 20260921-101054 (FR-010): retry the question behind a collapsed run of
   * failed auto-replies. Receives the seq of the LATEST failed `agent.message`
   * in the run; its `payload.inReplyToSeq` names the question to re-ask. */
  onRetry?: (seq: number) => void;
  /** 20260921-101054 (FR-034): a read-only viewer sees every row and none of
   * the controls (flag, retry, reactions, reply). */
  readOnly?: boolean;
  /** 20260921-101054 (FR-017): the incident id keys the per-browser last-seen
   * seq (`projections/unread.ts`). Without it there is no unread divider. */
  incident?: string;
  /** 20260921-101054 (FR-016): the viewer's actorId — the `actorId` a
   * `chat.reaction` of theirs carries — so their own reaction toggles off. */
  viewerId?: string;
  /** 20260921-101054 (FR-016): append a `chat.reaction`. The stream never
   * talks to the API itself; RoomPanel wires this to `useAppendRoomEvent`. */
  onReact?: (payload: { targetSeq: number; kind: ReactionKind; remove?: true }) => void;
  /** 20260921-101054 (FR-015): the viewer chose "reply" on a row. */
  onReply?: (seq: number) => void;
  /** 20260921-101054 (FR-020): older history exists beyond the loaded window;
   * scrolling to the top (or the "load earlier" line) calls `onLoadOlder`. */
  hasOlder?: boolean;
  onLoadOlder?: () => void;
  /** 20260921-101054 (T053/T054, research R8): the current org's slug, so a
   * `RelatedIncidentsCard` row can link to a candidate's own room. */
  slug?: string;
  /** 20260921-101054 (FR-029): judge a `related.suggested` candidate. */
  onJudgeRelated?: (input: { suggestedSeq: number } & RelatedJudgeInput) => void;
  /** 20260921-101054 (FR-030): confirm a pending repository mapping from a
   * `ChangeCard`. */
  onConfirmMapping?: (input: ConfirmMappingInput) => void;
  /** 20260921-101054 (FR-031): the `StagedPlaceholder`'s "review" control —
   * opens the Context tab, on the claim when its seq is known (spec
   * 20260929-201526, FR-028). Absent (or `readOnly`) renders "review" as
   * plain text, per FR-034. */
  onReviewStaged?: (claimSeq?: number) => void;
  /** 2026-09-28: record a suggestion as applied outside Landfall from its own
   * row. Absent (or `readOnly`) drops the "Record as applied" control. */
  onMarkApplied?: MarkAppliedHandler;
  /**
   * The fold of `events` for this sub-tab (`foldChat`), when the parent already computed it for its
   * own use (`RoomPanel` needs `empty`). Absent, the stream folds the events itself. It must be the
   * fold of the same `events`, `admittedClaimSeqs` and `quarantinedSeqs` the stream is given.
   */
  fold?: ChatFold;
}

export function ChatStream({
  events,
  investigation,
  archived = false,
  incidentOpen,
  quarantinedSeqs,
  onFlag,
  admittedClaimSeqs,
  shadowExcludedSeqs,
  stagedSourceSeqs,
  onShowWidget,
  onRetry,
  readOnly = false,
  incident,
  viewerId,
  onReact,
  onReply,
  hasOlder = false,
  onLoadOlder,
  slug,
  onJudgeRelated,
  onConfirmMapping,
  onReviewStaged,
  onMarkApplied,
  fold: foldProp,
}: ChatStreamProps): React.ReactElement {
  const subTab = useWarroomStore((s) => s.subTab);
  const flashWidget = useWarroomStore((s) => s.flashWidget);
  const streamRef = useRef<HTMLDivElement>(null);
  // #1034: over the FULL event list, not the subTab-filtered feed — approval
  // is incident-wide, not per-member, so a proposal's status must resolve the
  // same regardless of which sub-investigation trail is currently in view.
  // Feature 20260817-095429: applied-externally records (FR-018) and
  // question → answer links (FR-022), both folds over the FULL list.
  const appliedExternally = useMemo(() => deriveAppliedExternally(events), [events]);
  // 2026-09-28: the record line names the suggestion it is about, and only a
  // suggestion that is still current (the canvas Suggestions list) offers
  // "Record as applied".
  const suggestionText = useMemo(() => suggestionDescriptions(events), [events]);
  const suggestionStates = useMemo(
    () => foldSuggestionStates(deriveSuggestions(events, appliedExternally, deriveRemediationStatus(events), AGENT_NAME)),
    [events, appliedExternally],
  );
  const answers = useMemo(() => answersFor(events), [events]);
  // 20260921-101054: threads, reactions and names are folds over the FULL
  // list too — a reply's root or a reaction's target may sit outside the
  // current sub-tab, and the pills must still count it.
  const threads = useMemo(() => projectThreads(events), [events]);
  const reactions = useMemo(() => projectReactions(events), [events]);
  // 2026-09-28: the claim folded onto each edge finding/hypothesis row (one
  // row per share), and the rows whose claim the room demoted, which read
  // "ruled out" exactly like a row ruled out by reaction.
  const sourceClaims = useMemo(() => claimsBySourceSeq(events, admittedClaimSeqs), [events, admittedClaimSeqs]);
  const ruledOutSeqs = useMemo(() => {
    const out = ruledOutFromReactions(reactions);
    for (const [src, c] of sourceClaims) if (c.state === 'ruled-out') out.add(src);
    return out;
  }, [reactions, sourceClaims]);
  const names = useMemo(() => actorNames(events), [events]);
  // 20260921-101054 (FR-028..FR-031): folds over the FULL list — a decision,
  // judgment, confirmation or admission may sit outside the current sub-tab
  // or well after the row it updates.
  const memoryDecisions = useMemo(() => projectMemoryDecisions(events), [events]);
  const clusterRemovals = useMemo(() => projectClusterRemovals(events), [events]);
  const relatedJudgments = useMemo(() => projectRelatedJudgments(events), [events]);
  const mappingConfirmations = useMemo(() => projectMappingConfirmations(events), [events]);
  const admittedBy = useMemo(() => admittedByFrom(events), [events]);
  // 2026-09-28 (room copy and declare): a pin line names the widget by title.
  const widgetTitles = useMemo(() => widgetTitlesBySeq(events), [events]);
  const followUpTexts = useMemo(() => followUpTextsById(events), [events]);
  const bySeq = useMemo(() => {
    const m = new Map<number, IncidentEvent>();
    for (const e of events) if (typeof e.seq === 'number') m.set(e.seq, e);
    return m;
  }, [events]);
  // FR-017: the last-seen seq is read ONCE, on mount — the divider marks
  // "since you last looked", and stays put for the whole visit even as the
  // value is advanced underneath it.
  const [lastSeen] = useState<number | null>(() => (incident ? readLastSeen(incident) : null));
  const [scrolledUp, setScrolledUp] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const scrolledUpRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const prevHeightRef = useRef<number | null>(null);
  const maxSeqRef = useRef(-1);
  const jumpTo = (seq: number): void => {
    const el = streamRef.current?.querySelector(`[data-seq="${seq}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('wr-row--flash');
    setTimeout(() => el.classList.remove('wr-row--flash'), 1200);
  };
  // Feature 20260921-092354: the widget info panel's "depends on timeline #N"
  // asks for the same jump from outside the stream, through the store.
  const jumpRequest = useWarroomStore((s) => s.jumpToSeq);
  const clearJump = useWarroomStore((s) => s.clearJump);
  useEffect(() => {
    if (!jumpRequest) return;
    jumpTo(jumpRequest.seq);
    clearJump();
  }, [jumpRequest]);
  // feature 029: quarantined items leave the MAIN feed (hide-not-delete; they
  // live in the "under review" area of the VettingPanel) so wrong context can no
  // longer mislead the room.
  // Two independent exclusions, both hide-not-delete:
  //   029 — quarantined (voted-wrong) items leave the feed for the
  //         VettingPanel's "under review" area;
  //   034 — claims that have not earned admission never enter the feed at all;
  //         they live in the governance widget until they do.
  // The hosts build `admittedClaimSeqs` and `quarantinedSeqs` anew on every render, so they are held
  // steady for the memo; with a fold from the parent nothing is computed here at all.
  const admittedSet = useStableSet(admittedClaimSeqs);
  const quarantinedSet = useStableSet(quarantinedSeqs);
  const fold = useMemo(
    () => foldProp ?? foldChat(events, subTab, admittedSet, quarantinedSet),
    [foldProp, events, subTab, admittedSet, quarantinedSet],
  );
  const { visibleEvents, runs, chatEvents, widgetBuild } = fold;
  const runByStart = useMemo(() => new Map(runs.map((r) => [r.startedSeq, r])), [runs]);
  // The live step count scrolls the stream like a new row would.
  const liveSteps = runs.reduce((n, r) => n + r.steps.length, 0);
  for (const e of events) if (typeof e.seq === 'number' && e.seq > maxSeqRef.current) maxSeqRef.current = e.seq;
  const unreadSeq = incident ? firstUnreadSeq(chatEvents, lastSeen) : null;

  const writeSeen = (): void => {
    if (incident && maxSeqRef.current >= 0) writeLastSeen(incident, maxSeqRef.current);
  };

  useEffect(() => {
    const el = streamRef.current;
    if (!el) return;
    // FR-020: older rows were prepended — keep the viewer's place instead of
    // yanking them to the bottom.
    if (prevHeightRef.current !== null) {
      el.scrollTop = el.scrollHeight - prevHeightRef.current;
      prevHeightRef.current = null;
      loadingOlderRef.current = false;
      setLoadingOlder(false);
      return;
    }
    // A reader who scrolled up keeps their place; the jump control says
    // there is more below.
    if (scrolledUpRef.current) return;
    el.scrollTop = el.scrollHeight;
    writeSeen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatEvents.length, liveSteps, widgetBuild.building, widgetBuild.added]);

  // FR-020: nothing older arrived (or nothing older exists any more).
  useEffect(() => {
    if (!hasOlder && loadingOlderRef.current) {
      loadingOlderRef.current = false;
      prevHeightRef.current = null;
      setLoadingOlder(false);
    }
  }, [hasOlder]);

  // FR-017: leaving the room records what was seen.
  useEffect(
    () => () => {
      writeSeen();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [incident],
  );

  const loadOlder = (): void => {
    const el = streamRef.current;
    if (!hasOlder || !onLoadOlder || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    prevHeightRef.current = el ? el.scrollHeight : 0;
    setLoadingOlder(true);
    onLoadOlder();
  };

  const onScroll = (): void => {
    const el = streamRef.current;
    if (!el) return;
    const up = jumpVisible(el.scrollTop, el.scrollHeight, el.clientHeight);
    if (up !== scrolledUpRef.current) {
      scrolledUpRef.current = up;
      setScrolledUp(up);
    }
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 8) writeSeen();
    if (el.scrollTop <= 0) loadOlder();
  };

  const jumpToLatest = (): void => {
    const el = streamRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    scrolledUpRef.current = false;
    setScrolledUp(false);
    writeSeen();
  };

  const ctx: RenderContext = {
    onFlashWidget: flashWidget,
    appliedExternally,
    answers,
    onJumpTo: jumpTo,
    incidentOpen,
    ruledOutSeqs,
    // 20260921-101054 (FR-028..FR-031, FR-034): every card control is
    // undefined for a read-only viewer, so `renderMessage` drops the buttons
    // without each card needing its own readOnly plumbing beyond that.
    orgSlug: slug,
    incidentId: incident,
    // 20261002-second-brain-learning-cycle: a proposal card is read-only, so
    // only the decisions recorded at the time travel; there is no write path.
    memoryDecisions,
    relatedJudgments,
    onJudgeRelated: !readOnly && onJudgeRelated ? onJudgeRelated : undefined,
    mappingConfirmations,
    onConfirmMapping: !readOnly && onConfirmMapping ? onConfirmMapping : undefined,
    admittedClaimSeqs,
    admittedBy,
    onReviewStaged: !readOnly && onReviewStaged ? onReviewStaged : undefined,
    // 2026-09-28: a suggestion row's "Record as applied" (human-only; the
    // server refuses it from an agent or guest session regardless).
    onMarkApplied: !readOnly && onMarkApplied ? onMarkApplied : undefined,
    suggestionText,
    suggestionStates,
    widgetTitles,
    followUpTexts,
    // specs/20261003-020000-k8s-cluster-agent (S9): taking a cluster out of the investigation
    // is a person's call; a read-only viewer or a closed room gets the card without the control.
    clusterRemovals,
    onRemoveCluster:
      !readOnly && slug && incident && incidentOpen !== false
        ? (connectionId: string, integrationId?: string) => uninvolveCluster(slug, incident, connectionId, integrationId)
        : undefined,
  };

  /** One row's controls (FR-016 reactions, FR-015 reply, 029 flag) — never
   * for a read-only viewer (FR-034). */
  const renderActions = (e: IncidentEvent, flaggable: boolean): React.ReactElement | null => {
    if (readOnly || e.seq == null) return null;
    const seq = e.seq;
    const reactable = REACTABLE.has(e.type);
    const showReact = reactable && !!onReact;
    const showReply = reactable && !!onReply;
    if (!showReact && !showReply && !flaggable) return null;
    return (
      <div className="wr-row-actions" role="toolbar" aria-label="Message actions" data-testid="row-actions">
        {showReact &&
          REACTION_KINDS.map((k) => {
            const mine = viewerReacted(reactions, seq, k, viewerId);
            const { emoji, label } = REACTION_LABEL[k];
            return (
              <button
                key={k}
                type="button"
                className={`wr-react-btn${mine ? ' wr-react-btn--on' : ''}`}
                data-kind={k}
                aria-pressed={mine}
                title={mine ? `Remove "${label}"` : k === 'pin' ? 'Pin to the timeline' : label}
                onClick={() => onReact?.({ targetSeq: seq, kind: k, ...(mine ? { remove: true as const } : {}) })}
              >
                <span aria-hidden="true">{emoji}</span>
                <span className="wr-react-label">{k === 'pin' ? 'pin' : label}</span>
              </button>
            );
          })}
        {showReply && (
          <button type="button" className="wr-reply-btn" title="Reply to this message" onClick={() => onReply?.(seq)}>
            ↩ reply
          </button>
        )}
        {flaggable && (
          <button
            type="button"
            className="wr-flag-btn"
            title="Flag as wrong / misleading context"
            onClick={() => onFlag?.(seq, flagKindOf(e.type))}
          >
            ⚑ flag
          </button>
        )}
      </div>
    );
  };

  /** The Context tab, where the claim's votes and record live. Plain text
   * for a read-only viewer (FR-034), as the old placeholder's "review" was. */
  const reviewLink = (label: string, claimSeq?: number): React.ReactElement =>
    !readOnly && onReviewStaged ? (
      <button type="button" className="wr-staged-review" data-testid="claim-review" onClick={() => onReviewStaged(claimSeq)} title="Open it on the Context tab">
        {label}
      </button>
    ) : (
      <span className="wr-staged-review wr-staged-review--static">{label}</span>
    );

  /**
   * 2026-09-28: the state of the claim folded onto an edge share's row.
   * Staged: the D1 "waiting for the room" badge (still keyed off the server's
   * staged list, so nothing is painted before the claims view has answered),
   * worded for the viewer when the share came from their own agent, whose vote
   * the bar never counts. Admitted: who let it in. Ruled out: nothing here,
   * the row's confidence chip already reads "ruled out" (`ruledOutSeqs`).
   */
  const claimStateBadge = (e: IncidentEvent): React.ReactElement | null => {
    const seq = e.seq;
    if (seq == null) return null;
    const claim: SourceClaim | undefined = CLAIM_SOURCE_ROW_TYPES.has(e.type) ? sourceClaims.get(seq) : undefined;
    if (claim?.state === 'admitted') {
      const by = claim.overrideBy
        ? `admitted by override: ${friendlyName(claim.overrideBy)}`
        : claim.admittedBy.length > 0
          ? `by ${claim.admittedBy.map(friendlyName).join(', ')}`
          : null;
      return (
        <span className="wr-claim-state" data-testid="claim-admitted">
          <span
            className="wr-shadow-badge"
            data-testid="admitted-chip"
            style={{ borderStyle: 'solid' }}
            title="The room admitted this to the shared context; every agent in the room now receives it."
          >
            admitted
          </span>{' '}
          {by ? (
            <span className="ds-muted" data-testid="admitted-by" style={{ fontSize: 11 }}>
              {by}
            </span>
          ) : null}
          {' · '}
          {reviewLink('Context tab', claim.claimSeq)}
        </span>
      );
    }
    if (claim && claim.state !== 'staged') return null;
    if (!stagedSourceSeqs?.has(seq)) return null;
    const ownAgent =
      !!viewerId && e.type.startsWith('edge.') && String((e.payload as { humanActorId?: unknown }).humanActorId ?? '') === viewerId;
    // Feature 20260904-095747 (D1): the agent's share is proposed to the
    // main context; members see it here, other agents only once admitted.
    return (
      <span className="wr-claim-state">
        <span
          className="wr-shadow-badge"
          data-testid="staged-badge"
          title={
            ownAgent
              ? 'Your agent proposed this to the shared context, which counts as your vote. It needs a vote from someone other than you on the Context tab.'
              : 'Proposed to the shared context; other agents receive it once the room admits it. Vote on the Context tab.'
          }
        >
          {ownAgent ? 'your vote counted · waiting for someone else' : 'waiting for the room'}
        </span>{' '}
        {reviewLink('review', claim?.claimSeq)}
      </span>
    );
  };

  const renderRow = (row: StreamRow, i: number, isCont: boolean, reply: boolean): React.ReactElement | null => {
    const contClass = isCont ? ' wr-row--cont' : '';
    if (isAutoReplyRun(row)) {
      const first = row.events[0];
      const last = row.events[row.events.length - 1];
      const seq = last.seq ?? i;
      const message = renderMessage(first, first.seq ?? i, ctx);
      return (
        <div
          key={`ar-${seq}`}
          data-seq={last.seq}
          className={`wr-row wr-autoreply-run${contClass}`}
          data-testid="autoreply-run"
        >
          {message}
          <span className="wr-autoreply-count" title="Identical automatic replies, collapsed">
            ×{row.events.length}
          </span>
          {!readOnly && onRetry && typeof last.seq === 'number' ? (
            <button
              type="button"
              className="wr-retry-btn"
              title="Ask again"
              onClick={() => onRetry(last.seq as number)}
            >
              retry
            </button>
          ) : null}
        </div>
      );
    }
    // Feature 20260817-095429 (FR-005): a run of agent.query rows is one
    // expandable line; everything else renders as before.
    if (isQueryGroup(row)) return renderQueryGroup(row);
    const e = row;
    const seq = e.seq ?? i;
    // FR-009: the run's start row IS the progress row.
    const run = e.type === 'agent.run.started' ? runByStart.get(e.seq ?? -1) : undefined;
    if (run) {
      return (
        <div key={`run-${seq}`} data-seq={e.seq} className="wr-row">
          <RunProgressRow run={run} events={visibleEvents} />
        </div>
      );
    }
    const message =
      renderMessage(e, seq, ctx) ??
      // The listening toggle has no renderer case of its own (yet): a
      // plain system line here, in the same `.wr-sysline` dress.
      (e.type === 'beacon.listening.changed' ? (
        <div key={seq} className="wr-sysline" data-testid="listening-line">
          {listeningLine(e)}
        </div>
      ) : null);
    // #253 shadow mode: the row is HERE, and stays here — the badge says
    // what an enabled gate would have done, in the subjunctive, so an
    // operator can see the friction before anyone lives with it.
    const shadowBadge = shadowExcludedSeqs?.has(e.seq ?? -1) ? (
      <span
        className="wr-shadow-badge"
        title="The admission gate is in report-only mode for this organization. Nothing has been hidden."
      >
        would be held in staging
      </span>
    ) : (
      claimStateBadge(e)
    );
    // FR-034: a read-only viewer gets the row, never the flag control.
    const flaggable = !readOnly && !!onFlag && FLAGGABLE.has(e.type) && e.seq != null;
    const byKind = e.seq != null && REACTABLE.has(e.type) ? reactions.get(e.seq) : undefined;
    const pills = byKind ? <ReactionPills byKind={byKind} names={names} viewerId={viewerId} /> : null;
    const actions = renderActions(e, flaggable);
    // FR-015: a reply says whom it answers; the qualifier jumps to the parent.
    const parentSeq = (e.payload as { inReplyToSeq?: unknown } | undefined)?.inReplyToSeq;
    const parent = reply && typeof parentSeq === 'number' ? bySeq.get(parentSeq) : undefined;
    const qualifier = parent ? (
      <button
        type="button"
        className="wr-reply-qualifier"
        data-testid="reply-qualifier"
        title="Jump to the message this replies to"
        onClick={() => jumpTo(parentSeq as number)}
      >
        ↳ replying to {authorNameOf(parent, names)}
      </button>
    ) : null;
    const cls = `wr-row${contClass}${actions || shadowBadge ? ' wr-flaggable' : ''}${reply ? ' wr-row--reply' : ''}`;
    return (
      <div key={`row-${seq}`} data-seq={e.seq} className={cls}>
        {qualifier}
        {message}
        {shadowBadge}
        {pills}
        {actions}
      </div>
    );
  };

  return (
    <div ref={streamRef} className="wr-stream" onScroll={onScroll}>
      {hasOlder && onLoadOlder ? (
        <div className="wr-load-older" data-testid="load-older">
          {loadingOlder ? (
            <span className="wr-load-older-text">loading earlier messages…</span>
          ) : (
            <button type="button" className="wr-load-older-btn" onClick={loadOlder}>
              load earlier messages
            </button>
          )}
        </div>
      ) : null}
      {(() => {
        // FR-010: consecutive identical auto-reply failures are one row.
        const rows = collapseAutoReplyFailures(groupChatRows(attachAutoReplies(chatEvents)));
        // FR-015: replies move under their root; everything is then laid out
        // in that render order (continuations, day separators, the divider).
        const blocks = threadRuns(rows, threads);
        const flat: StreamRow[] = [];
        const isReply: boolean[] = [];
        for (const b of blocks) {
          flat.push(b.row);
          isReply.push(false);
          for (const r of b.replies) {
            flat.push(r);
            isReply.push(true);
          }
        }
        // 2026-09-13: consecutive rows from one voice render as one turn —
        // the avatar and name once, then the bubbles (CSS `.wr-row--cont`).
        // A reply, and the row right after a thread, always show their name.
        const cont = continuationFlags(flat.map((r) => (isAutoReplyRun(r) ? r.events[0] : r))).map(
          (c, i) => c && !isReply[i] && !(i > 0 && isReply[i - 1]),
        );
        const days = daySeparators(flat.map((r) => ({ occurredAt: rowTime(r) })));
        const dividerAt = unreadSeq !== null ? flat.findIndex((r) => (rowSeq(r) ?? -1) >= unreadSeq) : -1;
        let idx = 0;
        const decorate = (i: number, el: React.ReactElement | null): React.ReactNode[] => {
          const out: React.ReactNode[] = [];
          const day = days.get(i);
          if (day) {
            out.push(
              <div key={`day-${i}`} className="wr-day" data-testid="day-separator" role="separator">
                <span>{day}</span>
              </div>,
            );
          }
          if (i === dividerAt) {
            out.push(
              <div key="unread" className="wr-unread-divider" data-testid="unread-divider" role="separator">
                <span>new since you left</span>
              </div>,
            );
          }
          out.push(el);
          return out;
        };
        const out: React.ReactNode[] = [];
        for (const b of blocks) {
          const rootIdx = idx;
          out.push(...decorate(rootIdx, renderRow(b.row, rootIdx, cont[rootIdx], false)));
          idx += 1;
          if (b.replies.length === 0) continue;
          const replyEls: React.ReactNode[] = [];
          for (const r of b.replies) {
            replyEls.push(...decorate(idx, renderRow(r, idx, cont[idx], true)));
            idx += 1;
          }
          const shown = replyEls.slice(0, THREAD_FOLD);
          const rest = replyEls.slice(THREAD_FOLD);
          out.push(
            <div key={`th-${rowSeq(b.row) ?? rootIdx}`} className="wr-thread" data-testid="thread">
              {shown}
              {rest.length > 0 ? (
                <details className="wr-thread-more">
                  <summary className="wr-thread-summary">
                    {rest.length} more {rest.length === 1 ? 'reply' : 'replies'}
                  </summary>
                  {rest}
                </details>
              ) : null}
            </div>,
          );
        }
        return out;
      })()}
      {/* The room's own declaration line is not conversation: a room that
          holds only "Dana declared this incident: …" still shows the hint,
          under that line (2026-09-28, room copy and declare). */}
      {fold.empty && (
        <div className="wr-empty-stream">
          {/* specs/20261018-ui-overhaul (T038): this used to say "Press Start investigation to
              have Beacon look into it here, or tell the room what you see", the third copy of an
              action the header already holds. An empty room says it is empty; the composer's
              placeholder and "try" suggestion are the prompt. */}
          {archived && investigation === 'idle' ? <>This incident is archived. Nothing further will happen here.</> : <>No messages yet.</>}
        </div>
      )}
      <WidgetBuildIndicator events={events} subTab={subTab} onShow={onShowWidget} />
      {/* 20260921-101054 (FR-009): the `.wr-typing` pulse is gone — the
          RunProgressRow above says what Beacon is doing, step by step. */}
      {scrolledUp ? (
        <button type="button" className="wr-jump" onClick={jumpToLatest} title="Scroll to the newest message">
          ↓ jump to latest
        </button>
      ) : null}
    </div>
  );
}
