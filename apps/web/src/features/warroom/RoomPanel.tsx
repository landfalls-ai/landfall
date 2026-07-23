// The left war-room column: presence strip, crew filter, chat stream,
// composer. Collapses to a 56px vertical rail.
import React from 'react';
import type { Activity, IncidentEvent, Presence } from '../../api';
import { ChatStream } from './ChatStream';
import { Composer } from './Composer';
import { CrewFilter } from './CrewFilter';
import { PresenceStrip } from './PresenceStrip';
import { useWarroomStore } from './state/warroomStore';

interface RoomPanelProps {
  events: IncidentEvent[];
  presence: Presence[];
  summary: Activity[];
  investigation: 'idle' | 'running' | 'concluded';
  onApproveAndExecute: (remediationId: string, version: string) => void;
  approvePendingId: string | null;
  onSend: (text: string) => void;
  sending: boolean;
  onVoice: () => void;
}

export function RoomPanel({
  events,
  presence,
  summary,
  investigation,
  onApproveAndExecute,
  approvePendingId,
  onSend,
  sending,
  onVoice,
}: RoomPanelProps): React.ReactElement {
  const collapsed = useWarroomStore((s) => s.roomCollapsed);
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);

  if (collapsed) {
    return (
      <button
        type="button"
        className="wr-room wr-room--collapsed"
        onClick={toggleRoom}
        title="Expand the war room"
      >
        <span aria-hidden="true">›</span>
        <span className="wr-rail-text">War Room · chat + voice</span>
        <span className="wr-live-dot" />
      </button>
    );
  }

  return (
    <section className="wr-room">
      <PresenceStrip
        presence={presence}
        agentActive={investigation === 'running'}
        onVoice={onVoice}
      />
      <CrewFilter presence={presence} summary={summary} />
      <ChatStream
        events={events}
        investigation={investigation}
        onApproveAndExecute={onApproveAndExecute}
        approvePendingId={approvePendingId}
      />
      <Composer onSend={onSend} sending={sending} />
    </section>
  );
}
