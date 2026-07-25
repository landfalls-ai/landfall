// The scrolling incident-channel stream: central agent chat + every member's
// edge contributions + remediation lifecycle + human chat messages. The
// sub-tab narrows it to one member's own trail (US3). Auto-scrolls on append.
import React, { useEffect, useRef } from 'react';
import type { IncidentEvent } from '../../api';
import { renderMessage } from './messageRenderers';
import { useWarroomStore } from './state/warroomStore';

const EDGE_STREAM = ['edge.participant.joined', 'edge.finding', 'edge.query', 'edge.hypothesis', 'edge.action.proposed', 'edge.widget'];

export function filterChatEvents(events: IncidentEvent[], subTab: string): IncidentEvent[] {
  return events.filter((e) => {
    // feature 024 (US5): also surface the build-start (`agent.widget.requested`)
    // so the room sees a widget "being built" narration, not only the finished one.
    const isAgentChat =
      e.type.startsWith('agent.') &&
      (!e.type.startsWith('agent.widget.') ||
        e.type === 'agent.widget.executed' ||
        e.type === 'agent.widget.requested');
    const isEdge = EDGE_STREAM.includes(e.type);
    const isRemediation = e.type.startsWith('remediation.');
    const isChat = e.type === 'chat.message';
    if (!isAgentChat && !isEdge && !isRemediation && !isChat) return false;
    if (subTab !== 'all') {
      return (
        (isEdge || isRemediation) &&
        String((e.payload as { humanActorId?: string }).humanActorId ?? '') === subTab
      );
    }
    return true;
  });
}

interface ChatStreamProps {
  events: IncidentEvent[];
  investigation: 'idle' | 'running' | 'concluded';
  onApproveAndExecute: (remediationId: string, version: string) => void;
  approvePendingId: string | null;
}

export function ChatStream({
  events,
  investigation,
  onApproveAndExecute,
  approvePendingId,
}: ChatStreamProps): React.ReactElement {
  const subTab = useWarroomStore((s) => s.subTab);
  const flashWidget = useWarroomStore((s) => s.flashWidget);
  const streamRef = useRef<HTMLDivElement>(null);
  const chatEvents = filterChatEvents(events, subTab);

  useEffect(() => {
    if (streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight;
  }, [chatEvents.length]);

  return (
    <div ref={streamRef} className="wr-stream">
      {chatEvents.length === 0 && (
        <div className="wr-empty-stream">
          Press <b>Start investigation</b> — the agent will investigate here.
        </div>
      )}
      {chatEvents.map((e, i) =>
        renderMessage(e, e.seq ?? i, {
          onApproveAndExecute,
          approvePendingId,
          onFlashWidget: flashWidget,
        }),
      )}
      {investigation === 'running' && (
        <div className="wr-typing">✦ Diagnosis Agent is investigating…</div>
      )}
    </div>
  );
}
