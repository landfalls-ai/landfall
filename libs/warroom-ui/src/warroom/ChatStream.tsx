// The scrolling incident-channel stream: central agent chat + every member's
// edge contributions + remediation lifecycle + human chat messages. The
// sub-tab narrows it to one member's own trail (US3). Auto-scrolls on append.
import React, { useEffect, useMemo, useRef } from 'react';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME } from '../lib/format';
import { renderMessage, renderQueryGroup } from './messageRenderers';
import { deriveAppliedExternally } from './remediationStatus';
import { useWarroomStore } from './state/warroomStore';
import { groupChatRows, isQueryGroup } from './coalesceQueries';
import { continuationFlags } from './authorKey';
import { answersFor, attachAutoReplies } from './answers';
import { WidgetBuildIndicator } from './WidgetBuildIndicator';
import { deriveWidgetBuild } from './widgetBuild';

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

export function filterChatEvents(
  events: IncidentEvent[],
  subTab: string,
  admittedClaimSeqs?: Set<number>,
): IncidentEvent[] {
  return events.filter((e) => {
    if (e.type === 'claim.staged') {
      if (!(admittedClaimSeqs?.has(e.seq ?? -1) ?? false)) return false;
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
    const isStatus = e.type === 'status.changed';
    // Feature 20260818 (incident-lifecycle-workflows, senior review M4): a
    // stage advance and a workflow-configured query step's finding are
    // otherwise silently dropped from the feed — this allowlist is opt-in,
    // not opt-out. `remediation.proposed` from a workflow action step
    // already passes via `isRemediation` above (same event type, just a new
    // `origin`), so nothing extra is needed for that half.
    const isWorkflow = e.type === 'stage.changed' || e.type === 'workflow.finding';
    // 20260904-090804: a provider's repeat / recovery on an already-open room.
    const isTriggerFollowUp = e.type === 'trigger.repeated' || e.type === 'trigger.recovered';
    const isVoice = VOICE_ROWS.includes(e.type);
    if (
      !isAgentChat &&
      !isEdge &&
      !isRemediation &&
      !isChat &&
      !isPin &&
      !isStatus &&
      !isWorkflow &&
      !isTriggerFollowUp &&
      !isVoice
    )
      return false;
    if (subTab !== 'all') {
      // The voice room is the whole room's; it belongs to no sub-investigation.
      if (isVoice) return false;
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

interface ChatStreamProps {
  events: IncidentEvent[];
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
  /** #1132: archived room — the empty feed must not say "Press Start investigation". */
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
  const answers = useMemo(() => answersFor(events), [events]);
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
  }, [jumpRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  // feature 029: quarantined items leave the MAIN feed (hide-not-delete; they
  // live in the "under review" area of the VettingPanel) so wrong context can no
  // longer mislead the room.
  // Two independent exclusions, both hide-not-delete:
  //   029 — quarantined (voted-wrong) items leave the feed for the
  //         VettingPanel's "under review" area;
  //   034 — claims that have not earned admission never enter the feed at all;
  //         they live in the governance widget until they do.
  const chatEvents = filterChatEvents(events, subTab, admittedClaimSeqs).filter(
    (e) => !(quarantinedSeqs?.has(e.seq ?? -1) ?? false),
  );

  // 20260903-223324 (US2): the indicator counts as content for the empty state,
  // and a change in its counts scrolls the stream like a new row would.
  const widgetBuild = useMemo(() => deriveWidgetBuild(events, subTab), [events, subTab]);
  const hasWidgetLine = widgetBuild.building + widgetBuild.added + widgetBuild.failed > 0;

  useEffect(() => {
    if (streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight;
  }, [chatEvents.length, widgetBuild.building, widgetBuild.added]);

  return (
    <div ref={streamRef} className="wr-stream">
      {chatEvents.length === 0 && !hasWidgetLine && (
        <div className="wr-empty-stream">
          {archived && investigation === 'idle' ? (
            <>This incident is archived — nothing further will happen here.</>
          ) : (
            <>
              Press <b>Start investigation</b> — the agent will investigate here.
            </>
          )}
        </div>
      )}
      {(() => {
        const rows = groupChatRows(attachAutoReplies(chatEvents));
        // 2026-09-13: consecutive rows from one voice render as one turn —
        // the avatar and name once, then the bubbles (CSS `.wr-row--cont`).
        const cont = continuationFlags(rows);
        return rows.map((row, i) => {
          // Feature 20260817-095429 (FR-005): a run of agent.query rows is one
          // expandable line; everything else renders as before.
          if (isQueryGroup(row)) return renderQueryGroup(row);
          const e = row;
          const seq = e.seq ?? i;
          const contClass = cont[i] ? ' wr-row--cont' : '';
          const message = renderMessage(e, seq, {
            onFlashWidget: flashWidget,
            appliedExternally,
            answers,
            onJumpTo: jumpTo,
            incidentOpen,
          });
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
          ) : stagedSourceSeqs?.has(e.seq ?? -1) ? (
            // Feature 20260904-095747 (D1): the agent's share is proposed to the
            // main context; members see it here, other agents only once admitted.
            <span
              className="wr-shadow-badge"
              data-testid="staged-badge"
              title="Proposed to the main context; other agents receive it once the room admits it. Vote on the Context tab."
            >
              waiting for the room
            </span>
          ) : null;
          if (!onFlag || !FLAGGABLE.has(e.type) || e.seq == null) {
            if (!shadowBadge) {
              return (
                <div key={`row-${seq}`} data-seq={e.seq} className={`wr-row${contClass}`}>
                  {message}
                </div>
              );
            }
            return (
              <div key={`sh-${seq}`} data-seq={e.seq} className={`wr-flaggable${contClass}`}>
                {message}
                {shadowBadge}
              </div>
            );
          }
          return (
            <div key={`fw-${seq}`} data-seq={e.seq} className={`wr-flaggable${contClass}`}>
              {message}
              {shadowBadge}
              <button
                type="button"
                className="wr-flag-btn"
                title="Flag as wrong / misleading context"
                onClick={() => onFlag(e.seq as number, flagKindOf(e.type))}
              >
                ⚑ flag
              </button>
            </div>
          );
        });
      })()}
      <WidgetBuildIndicator events={events} subTab={subTab} onShow={onShowWidget} />
      {investigation === 'running' && (
        <div className="wr-typing">✦ {AGENT_NAME} is investigating…</div>
      )}
    </div>
  );
}
