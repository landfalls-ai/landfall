// The war-room column: roster strip, room search, crew filter, chat stream,
// composer. Collapses to a 56px vertical rail.
//
// Feature 20260921-101054 (FR-015..FR-017, FR-019, FR-020): the panel owns
// the reply state (a "reply" on a row → the composer's `replyTo`), appends
// reactions through `useAppendRoomEvent`, mounts the room search above the
// stream, and wires "load older" from `useIncidentHistory`.
import React from 'react';
import type { IncidentEvent } from '../api/incidents';
import type { Activity, Presence } from '../api/warroom';
import { warRoomHost } from '../host';
import { ChatStream, actorNames, authorNameOf } from './ChatStream';
import { Composer, type ComposerReplyTo } from './Composer';
import { CrewFilter } from './CrewFilter';
import { RoomSearch } from './RoomSearch';
import { RosterStrip } from './RosterStrip';
import { useAppendRoomEvent } from './hooks/useAppendRoomEvent';
import type { ComposerSendInput } from './hooks/useComposer';
import { useIncidentHistory } from './hooks/useIncidentEvents';
import { useWarroomStore } from './state/warroomStore';
import { clampChatWidth } from './state/chatLayout';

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
}: RoomPanelProps): React.ReactElement {
  const collapsed = useWarroomStore((s) => s.roomCollapsed);
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);
  const chatWidth = useWarroomStore((s) => s.chatWidth);
  const setChatWidth = useWarroomStore((s) => s.setChatWidth);
  const [dragging, setDragging] = React.useState(false);
  const isReadOnly = readOnly ?? warRoomHost().canWrite === false;
  // FR-016: the viewer's own actorId, for the "mine" state on a pill.
  const viewer = React.useMemo(() => viewerId ?? tokenSubjectOf(warRoomHost().getAccessToken()) ?? undefined, [viewerId]);
  // FR-015: the row being replied to; the composer shows and forwards it.
  const [replyTo, setReplyTo] = React.useState<ComposerReplyTo | null>(null);
  // FR-016: reactions are cheap human events appended at the cached tail.
  const reaction = useAppendRoomEvent(slug, incident);
  // FR-020: older history on scroll-top.
  const history = useIncidentHistory(slug, incident);

  const onReply = React.useCallback(
    (seq: number) => {
      setReplyTo(replyTargetFor(events, seq));
    },
    [events],
  );
  const send = (input: string | ComposerSendInput): void => {
    onSend(input);
    setReplyTo(null);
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
      <RosterStrip presence={presence} events={events} slug={slug} incident={incident} readOnly={isReadOnly} />
      {/* FR-019: search the room; a hit scrolls the stream to its row. */}
      <RoomSearch slug={slug} incident={incident} />
      <CrewFilter
        presence={presence}
        summary={summary}
        events={events}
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
      />
      {/* FR-034: a read-only viewer sees the feed and no composer. */}
      {!isReadOnly && (
        <Composer
          onSend={send}
          sending={sending}
          slug={slug}
          incident={incident}
          replyTo={replyTo ?? undefined}
          onCancelReply={() => setReplyTo(null)}
        />
      )}
    </section>
  );
}
