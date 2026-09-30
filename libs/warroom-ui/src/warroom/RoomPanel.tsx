// The war-room column: one room bar, the chat stream, the composer (with its
// own compact context strip). Collapses to a 56px vertical rail.
//
// 2026-09-21 design correction: the roster, the top context strip, the search
// box and the crew filter were four stacked full-width strips — 261px of
// permanent chrome that left the conversation 49% of the panel. They are now
// one ~34px `RoomBar` of chips with popovers (see that file's header). The
// COMPACT context strip above the composer stays: it carries the "+" that
// creates an attachment, and it is the one that earns its height while typing.
//
// Feature 20260921-101054 (FR-015..FR-017, FR-019, FR-020): the panel owns
// the reply state (a "reply" on a row → the composer's `replyTo`), appends
// reactions through `useAppendRoomEvent`, mounts the room search above the
// stream, and wires "load older" from `useIncidentHistory`.
//
// Feature 20260921-101054 (US3, FR-022/FR-023/FR-027): the panel folds the
// room's context attachments from the events in hand (`projectAttachments`)
// and mounts `ContextStrip` twice (under the roster, compact above the
// composer); it owns attach/detach (`POST`/`DELETE …/context/attachments`)
// and hands the composer the room's attachable entities; and when a sent
// message steers the investigator ("@Beacon focus on …") it appends
// `steer.recorded` right after the message.
import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { appendIncidentEvent, getIncidentEvents, type IncidentEvent } from '../api/incidents';
import {
  attachContext,
  confirmRepoMapping,
  detachContext,
  type Activity,
  type ContextAttachInput,
  type Presence,
} from '../api/warroom';
import { warRoomHost } from '../host';
import { projectAttachments } from '../lib/projections/attachments';
import type { ConfirmMappingInput } from './cards/ChangeCard';
import type { MarkAppliedHandler } from './hooks/useMarkApplied';
import type { MemoryDecideInput } from './cards/MemoryProposalCard';
import type { RelatedJudgeInput } from './cards/RelatedIncidentsCard';
import { ChatStream, actorNames, authorNameOf } from './ChatStream';
import { Composer, parseSteering, type ComposerReplyTo } from './Composer';
import { ContextStrip } from './ContextStrip';
import { RoomBar, mentionRoster } from './RoomBar';
import { lastSeqOf, mergeEvents, nextExpectedSeq } from './hooks/eventsPolling';
import { isSeqConflict, useAppendRoomEvent } from './hooks/useAppendRoomEvent';
import type { ComposerSendInput } from './hooks/useComposer';
import { useContextEntities } from './hooks/useContextEntities';
import { eventsKey, useIncidentHistory } from './hooks/useIncidentEvents';
import { roomSourcesKey } from './hooks/useRoomSources';
import { useWarroomStore } from './state/warroomStore';
import { clampChatWidth } from './state/chatLayout';

export const STEER_RECORDED = 'steer.recorded';

/**
 * The `steer.recorded` payload for a steering message (FR-027): the focus
 * and, when the composer knows which seq the message will claim, that seq.
 */
export function steerPayload(focus: string, sourceSeq?: number): Record<string, unknown> {
  return typeof sourceSeq === 'number' && Number.isFinite(sourceSeq) && sourceSeq >= 0 ? { focus, sourceSeq } : { focus };
}

/**
 * Appends `steer.recorded` for a message the composer has JUST sent. The
 * message claims `sourceSeq` (the cached tail when it was sent), so the steer
 * claims the slot after it — computed here rather than from the cache, which
 * does not hold the message's echo yet when this runs. A seq conflict (the
 * message failed, or someone else got in between) refetches the delta and
 * retries once, the `useAppendRoomEvent` rule.
 */
export async function appendSteerAfter(
  deps: {
    sourceSeq: number;
    readCached: () => readonly IncidentEvent[] | undefined;
    fetchDelta: (sinceSeq: number) => Promise<readonly IncidentEvent[]>;
    append: (expectedSeq: number, payload: Record<string, unknown>) => Promise<unknown>;
  },
  focus: string,
): Promise<void> {
  const payload = steerPayload(focus, deps.sourceSeq);
  try {
    await deps.append(deps.sourceSeq + 1, payload);
  } catch (first) {
    if (!isSeqConflict(first)) throw first;
    const cached = deps.readCached();
    const fresh = await deps.fetchDelta(lastSeqOf(cached));
    const merged = mergeEvents([...(cached ?? [])], [...fresh]);
    await deps.append(nextExpectedSeq(merged), payload);
  }
}

/** Feature 20260921-101054 (FR-027): records a steer alongside the message. */
function useSteerRecorder(slug: string, incident: string): (focus: string, sourceSeq: number) => void {
  const queryClient = useQueryClient();
  return React.useCallback(
    (focus: string, sourceSeq: number) => {
      const key = eventsKey(slug, incident);
      const done = (): void => void queryClient.invalidateQueries({ queryKey: key });
      void appendSteerAfter(
        {
          sourceSeq,
          readCached: () => queryClient.getQueryData<IncidentEvent[]>(key),
          fetchDelta: async (sinceSeq) => {
            const fresh = sinceSeq >= 0 ? await getIncidentEvents(slug, incident, sinceSeq) : await getIncidentEvents(slug, incident);
            queryClient.setQueryData<IncidentEvent[]>(key, (prev) => mergeEvents(prev ?? [], fresh));
            return fresh;
          },
          append: (expectedSeq, payload) => appendIncidentEvent(slug, incident, { type: STEER_RECORDED, expectedSeq, payload }),
        },
        focus,
      ).then(done, done);
    },
    [slug, incident, queryClient],
  );
}

/**
 * The first surfaceable failure among the room's own quick-append actions
 * (a context attach/detach, a reaction, a memory/related decision, a mapping
 * confirmation) — pulled out as a pure function so the "which error wins"
 * precedence is testable without mounting the component (2026-09-21 review,
 * non-blocking: this used to be swallowed — `useAppendRoomEvent`'s
 * `mutation.error` was tracked but nothing ever read it).
 */
export function firstRoomError(...errors: ReadonlyArray<string | null | undefined>): string | null {
  for (const e of errors) if (e) return e;
  return null;
}

/** The `sub` claim of the host's access token — the actorId a member's own
 * `chat.reaction` carries — decoded without verification (the server is the
 * authority; this only decides which pill reads as "mine"). Null when there
 * is no token or it is not a JWT. */
export function tokenSubjectOf(token: string | null | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = typeof atob === 'function' ? atob(pad) : Buffer.from(pad, 'base64').toString('utf8');
    const sub = (JSON.parse(json) as { sub?: unknown }).sub;
    return typeof sub === 'string' && sub ? sub : null;
  } catch {
    return null;
  }
}

const PREVIEW_MAX = 80;

/** What the composer's "replying to" line shows for a row. */
export function replyTargetFor(events: readonly IncidentEvent[], seq: number): ComposerReplyTo | null {
  const e = events.find((x) => x.seq === seq);
  if (!e) return null;
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const raw = ['text', 'summary', 'headline', 'hypothesis'].map((k) => p[k]).find((v) => typeof v === 'string' && v.trim()) as
    | string
    | undefined;
  const text = (raw ?? '').trim().replace(/\s+/g, ' ');
  const preview = text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX - 1)}…` : text;
  return { seq, name: authorNameOf(e, actorNames(events)), preview };
}

interface RoomPanelProps {
  /** Feature 20260921-101054: the roster reads the room's sources and appends
   * the listening flag, so the panel now knows which room it is. */
  slug: string;
  incident: string;
  events: IncidentEvent[];
  presence: Presence[];
  summary: Activity[];
  /** FR-034: a viewer who may not write. Defaults to the host's
   * `canWrite === false`; rows render, controls do not. */
  readOnly?: boolean;
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
  /** #1132: archived room — passed through to the chat empty state. */
  archived?: boolean;
  /** 20260822-beacon-core-loop-hardening (Story 4): not resolved/closed/
   * archived — gates the "not directed at Beacon" chat indicator. */
  incidentOpen?: boolean;
  /** A method signature on purpose (bivariant): both hosts pass
   * `useComposer().send`, which takes a string or a `ComposerSendInput`;
   * the composer always sends the object form (a reply carries
   * `inReplyToSeq`). */
  onSend(input: string | ComposerSendInput): void;
  /** `useComposer().error`. A refused send shows it in the composer and puts
   * the text back; before this, hosts passed `send` without it and a refused
   * message disappeared without a word. */
  sendError?: string | null;
  sending: boolean;
  /** Feature 029: quarantined seqs hidden from the feed + a flag handler. */
  quarantinedSeqs?: Set<number>;
  onFlag?: (targetSeq: number, kind: 'chat.message' | 'finding') => void;
  /** feature 034: claims that have earned admission — the only ones the main
   * feed may render. Staged claims are absent from it entirely. */
  admittedClaimSeqs?: Set<number>;
  /** #253: claims an enabled admission gate would have held. Badge only. */
  shadowExcludedSeqs?: Set<number>;
  /** Feature 20260904-095747 (D1): edge rows whose claim is still waiting. */
  stagedSourceSeqs?: Set<number>;
  /** 20260903-223324 (US2): see ChatStream.onShowWidget. */
  onShowWidget?: (widgetId: string) => void;
  /** 2026-09-13: the human currently speaking in the voice room. */
  speakingHumanActorId?: string | null;
  /** 2026-09-13: the voice control on the roster line (moved out of the header). */
  onVoice?: () => void;
  voiceJoined?: boolean;
  voiceMicMuted?: boolean;
  voiceParticipants?: string[];
  speakingIdentities?: string[];
  /** 20260921-101054 (FR-016): the viewer's actorId, so their own reaction
   * toggles off. Defaults to the host access token's `sub`. */
  viewerId?: string;
  /** 20260921-101054 (FR-031): the `StagedPlaceholder`'s "review" control —
   * RoomPanel has no router of its own (`navigation.ts`'s own header:
   * `apps/web`'s address-bar navigation and Edge's panel navigation answer
   * this differently), so the host page supplies the handler that opens the
   * Context tab. Absent (or `readOnly`) renders "review" as plain text. */
  onReviewStaged?: (claimSeq?: number) => void;
  /** 2026-09-28: record a suggestion as applied outside Landfall from its
   * chat row (`useMarkApplied().record`). Dropped for a read-only viewer. */
  onMarkApplied?: MarkAppliedHandler;
}

export function RoomPanel({
  slug,
  incident,
  events,
  presence,
  summary,
  readOnly,
  investigation,
  archived = false,
  incidentOpen,
  onSend,
  sendError,
  sending,
  quarantinedSeqs,
  onFlag,
  admittedClaimSeqs,
  shadowExcludedSeqs,
  stagedSourceSeqs,
  onShowWidget,
  speakingHumanActorId = null,
  onVoice,
  voiceJoined = false,
  voiceMicMuted = false,
  voiceParticipants,
  speakingIdentities,
  viewerId,
  onReviewStaged,
  onMarkApplied,
}: RoomPanelProps): React.ReactElement {
  const collapsed = useWarroomStore((s) => s.roomCollapsed);
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);
  const chatWidth = useWarroomStore((s) => s.chatWidth);
  const setChatWidth = useWarroomStore((s) => s.setChatWidth);
  const [dragging, setDragging] = React.useState(false);
  const isReadOnly = readOnly ?? warRoomHost().canWrite === false;
  // FR-016: the viewer's own actorId, for the "mine" state on a pill.
  const viewer = React.useMemo(() => viewerId ?? tokenSubjectOf(warRoomHost().getAccessToken()) ?? undefined, [viewerId]);
  const mentionable = React.useMemo(() => mentionRoster(presence, viewer), [presence, viewer]);
  // FR-015: the row being replied to; the composer shows and forwards it.
  const [replyTo, setReplyTo] = React.useState<ComposerReplyTo | null>(null);
  // FR-016: reactions are cheap human events appended at the cached tail.
  const reaction = useAppendRoomEvent(slug, incident);
  // FR-020: older history on scroll-top.
  const history = useIncidentHistory(slug, incident);

  // FR-022/FR-023: the room's live context, and what can be attached to it.
  const queryClient = useQueryClient();
  const attachments = React.useMemo(() => projectAttachments(events), [events]);
  const contextEntities = useContextEntities(slug, incident, events);
  const invalidateContext = React.useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: eventsKey(slug, incident) });
    void queryClient.invalidateQueries({ queryKey: roomSourcesKey(slug, incident) });
  }, [queryClient, slug, incident]);
  const attach = useMutation({
    mutationFn: (input: ContextAttachInput) => attachContext(slug, incident, input),
    onSettled: invalidateContext,
  });
  const [detaching, setDetaching] = React.useState<ReadonlySet<number>>(() => new Set());
  const detach = useMutation({
    mutationFn: (attachedSeq: number) => detachContext(slug, incident, attachedSeq),
    onMutate: (seq) => setDetaching((prev) => new Set([...prev, seq])),
    onSettled: (_r, _e, seq) => {
      setDetaching((prev) => {
        const next = new Set(prev);
        next.delete(seq);
        return next;
      });
      invalidateContext();
    },
  });
  const attachAsync = attach.mutateAsync;
  const detachAsync = detach.mutateAsync;
  const onAttach = React.useCallback((input: ContextAttachInput): void => void attachAsync(input).catch(() => undefined), [attachAsync]);
  const onDetach = React.useCallback((seq: number): void => void detachAsync(seq).catch(() => undefined), [detachAsync]);
  const contextError = attach.error?.message ?? detach.error?.message ?? null;

  // 20260921-101054 (BLOCKING 1, 2026-09-21 review): the four card controls
  // ChatStream already renders for (FR-028..FR-031) — this panel never wired
  // any of them, so every card rendered read-only for every viewer. Memory
  // decisions and related-incident judgments are cheap human events, same
  // append instance the reactions use (`reaction.append`); confirming a
  // repository mapping is its own org-scoped endpoint, invalidated the same
  // way an attach/detach is.
  const reactionAppend = reaction.append;
  const onDecideMemory = React.useCallback(
    (input: { proposedSeq: number } & MemoryDecideInput): void => {
      void reactionAppend('memory.proposal.decided', input as unknown as Record<string, unknown>);
    },
    [reactionAppend],
  );
  const onJudgeRelated = React.useCallback(
    (input: { suggestedSeq: number } & RelatedJudgeInput): void => {
      void reactionAppend('related.judged', input as unknown as Record<string, unknown>);
    },
    [reactionAppend],
  );
  const confirmMapping = useMutation({
    mutationFn: (input: ConfirmMappingInput) => confirmRepoMapping(slug, input),
    onSettled: invalidateContext,
  });
  const confirmMappingAsync = confirmMapping.mutateAsync;
  const onConfirmMapping = React.useCallback(
    (input: ConfirmMappingInput): void => void confirmMappingAsync(input).catch(() => undefined),
    [confirmMappingAsync],
  );
  // 2026-09-21 review (non-blocking): a failed reaction/steer/mapping append
  // used to fail silently (the mutation's `error` was tracked but never
  // rendered) — surfaced the same way the composer already shows its own
  // send errors, through the same inline slot.
  const roomError = firstRoomError(contextError, reaction.error, confirmMapping.error?.message);

  // FR-027: a message that steers the investigator also records the steer.
  const recordSteer = useSteerRecorder(slug, incident);

  const onReply = React.useCallback(
    (seq: number) => {
      setReplyTo(replyTargetFor(events, seq));
    },
    [events],
  );
  const send = (input: string | ComposerSendInput): void => {
    const text = typeof input === 'string' ? input : input.text;
    const focus = parseSteering(text);
    // The seq the message is about to claim: the cached tail, read BEFORE
    // the send so the echo the composer inserts does not move it.
    const sourceSeq = focus ? nextExpectedSeq(queryClient.getQueryData<IncidentEvent[]>(eventsKey(slug, incident))) : -1;
    onSend(input);
    setReplyTo(null);
    if (focus) recordSteer(focus, sourceSeq);
  };

  // Drag the panel's left edge to resize its width (the panel is docked right,
  // so width = viewport-right minus the cursor x). Clamped so it can't be lost
  // off-screen or crowd out the canvas. Pointer capture keeps the drag smooth.
  const onResizePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDragging(true);
  };
  const onResizePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragging) return;
    setChatWidth(clampChatWidth(window.innerWidth - e.clientX, window.innerWidth));
  };
  const endResize = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragging) return;
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    setDragging(false);
  };
  // Re-clamp on viewport resize so a previously-saved width stays fully visible.
  React.useEffect(() => {
    if (chatWidth == null) return;
    const onResize = (): void => setChatWidth(clampChatWidth(chatWidth, window.innerWidth));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [chatWidth, setChatWidth]);

  if (collapsed) {
    return (
      <button
        type="button"
        className="wr-room wr-room--collapsed"
        onClick={toggleRoom}
        title="Expand the war room"
      >
        {/* The panel is docked right: it collapses to the right (›, the head's
            control) and expands back leftwards (‹, this rail). */}
        <span aria-hidden="true">‹</span>
        <span className="wr-rail-text">War Room · chat + voice</span>
        <span className="wr-live-dot" />
      </button>
    );
  }

  return (
    <section
      className="wr-room"
      style={chatWidth != null ? { flex: `0 0 ${chatWidth}px`, maxWidth: 'none' } : undefined}
    >
      <div
        className={`wr-resizer${dragging ? ' wr-resizer--active' : ''}`}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the chat panel"
        title="Drag to resize"
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={endResize}
        onPointerCancel={endResize}
      />
      {/* 2026-09-21: ONE bar — who is here (FR-001/FR-002), Beacon and its
          listening toggle (FR-003), the room's scope and sources (FR-023),
          search (FR-019) and the investigator filter — each a chip with a
          popover, in place of the four stacked strips that used to take 261px
          off the conversation. */}
      <RoomBar
        presence={presence}
        events={events}
        slug={slug}
        incident={incident}
        readOnly={isReadOnly}
        attachments={attachments}
        onDetach={onDetach}
        pendingSeqs={detaching}
        summary={summary}
        speakingHumanActorId={speakingHumanActorId}
        onVoice={onVoice}
        voiceJoined={voiceJoined}
        voiceMicMuted={voiceMicMuted}
        voiceParticipants={voiceParticipants}
        speakingIdentities={speakingIdentities}
      />
      <ChatStream
        events={events}
        investigation={investigation}
        archived={archived}
        incidentOpen={incidentOpen}
        quarantinedSeqs={quarantinedSeqs}
        onFlag={onFlag}
        admittedClaimSeqs={admittedClaimSeqs}
        shadowExcludedSeqs={shadowExcludedSeqs}
        stagedSourceSeqs={stagedSourceSeqs}
        onShowWidget={onShowWidget}
        readOnly={isReadOnly}
        incident={incident}
        viewerId={viewer}
        onReact={isReadOnly ? undefined : (payload) => void reaction.append('chat.reaction', payload)}
        onReply={isReadOnly ? undefined : onReply}
        hasOlder={history.hasOlder}
        onLoadOlder={() => void history.loadOlder()}
        slug={slug}
        onDecideMemory={isReadOnly ? undefined : onDecideMemory}
        onJudgeRelated={isReadOnly ? undefined : onJudgeRelated}
        onConfirmMapping={isReadOnly ? undefined : onConfirmMapping}
        onReviewStaged={isReadOnly ? undefined : onReviewStaged}
        onMarkApplied={isReadOnly ? undefined : onMarkApplied}
      />
      {/* FR-034: a read-only viewer sees the feed and no composer. */}
      {!isReadOnly && (
        <div className="wr-composer-stack">
          {/* FR-023: the same chips, compact, right above the box. */}
          <ContextStrip attachments={attachments} compact onDetach={onDetach} pendingSeqs={detaching} />
          <Composer
            onSend={send}
            sending={sending}
            slug={slug}
            incident={incident}
            replyTo={replyTo ?? undefined}
            onCancelReply={() => setReplyTo(null)}
            context={contextEntities}
            people={mentionable.people}
            agents={mentionable.agents}
            onAttach={onAttach}
            error={roomError}
            sendError={sendError}
          />
        </div>
      )}
    </section>
  );
}
