// The left war-room column: presence strip, crew filter, chat stream,
// composer. Collapses to a 56px vertical rail.
import React from 'react';
import type { IncidentEvent } from '../api/incidents';
import type { Activity, Presence } from '../api/warroom';
import { ChatStream } from './ChatStream';
import { Composer } from './Composer';
import { CrewFilter } from './CrewFilter';
import { PresenceStrip } from './PresenceStrip';
import { useWarroomStore } from './state/warroomStore';
import { clampChatWidth } from './state/chatLayout';

interface RoomPanelProps {
  events: IncidentEvent[];
  presence: Presence[];
  summary: Activity[];
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
  /** #1132: archived room — passed through to the chat empty state. */
  archived?: boolean;
  /** 20260822-beacon-core-loop-hardening (Story 4): not resolved/closed/
   * archived — gates the "not directed at Beacon" chat indicator. */
  incidentOpen?: boolean;
  onSend: (text: string) => void;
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
  voiceParticipants?: string[];
  speakingIdentities?: string[];
  voiceRecording?: boolean;
}

export function RoomPanel({
  events,
  presence,
  summary,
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
  voiceParticipants,
  speakingIdentities,
  voiceRecording = false,
}: RoomPanelProps): React.ReactElement {
  const collapsed = useWarroomStore((s) => s.roomCollapsed);
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);
  const chatWidth = useWarroomStore((s) => s.chatWidth);
  const setChatWidth = useWarroomStore((s) => s.setChatWidth);
  const [dragging, setDragging] = React.useState(false);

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
      <PresenceStrip presence={presence} agentActive={investigation === 'running'} />
      <CrewFilter
        presence={presence}
        summary={summary}
        events={events}
        speakingHumanActorId={speakingHumanActorId}
        onVoice={onVoice}
        voiceJoined={voiceJoined}
        voiceParticipants={voiceParticipants}
        speakingIdentities={speakingIdentities}
        voiceRecording={voiceRecording}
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
      />
      <Composer onSend={onSend} sending={sending} />
    </section>
  );
}
