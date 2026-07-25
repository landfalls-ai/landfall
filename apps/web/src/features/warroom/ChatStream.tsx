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

/** Feature 029: which feed events a participant can flag as wrong context
 * (chat messages + findings only — telemetry query results are re-derivable). */
const FLAGGABLE = new Set(['chat.message', 'agent.message', 'agent.finding', 'edge.finding']);
function flagKindOf(type: string): 'chat.message' | 'finding' {
  return type === 'chat.message' || type === 'agent.message' ? 'chat.message' : 'finding';
}

interface ChatStreamProps {
  events: IncidentEvent[];
  investigation: 'idle' | 'running' | 'concluded';
  onApproveAndExecute: (remediationId: string, version: string) => void;
  approvePendingId: string | null;
  /** Feature 029: seqs quarantined (voted-wrong) — hidden from the main feed. */
  quarantinedSeqs?: Set<number>;
  /** Feature 029: flag a specific feed event as wrong/misleading context. */
  onFlag?: (targetSeq: number, kind: 'chat.message' | 'finding') => void;
}

export function ChatStream({
  events,
  investigation,
  onApproveAndExecute,
  approvePendingId,
  quarantinedSeqs,
  onFlag,
}: ChatStreamProps): React.ReactElement {
  const subTab = useWarroomStore((s) => s.subTab);
  const flashWidget = useWarroomStore((s) => s.flashWidget);
  const streamRef = useRef<HTMLDivElement>(null);
  // feature 029: quarantined items leave the MAIN feed (hide-not-delete; they
  // live in the "under review" area of the VettingPanel) so wrong context can no
  // longer mislead the room.
  const chatEvents = filterChatEvents(events, subTab).filter(
    (e) => !(quarantinedSeqs?.has(e.seq ?? -1) ?? false),
  );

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
      {chatEvents.map((e, i) => {
        const seq = e.seq ?? i;
        const message = renderMessage(e, seq, {
          onApproveAndExecute,
          approvePendingId,
          onFlashWidget: flashWidget,
        });
        if (!onFlag || !FLAGGABLE.has(e.type) || e.seq == null) return message;
        return (
          <div key={`fw-${seq}`} className="wr-flaggable">
            {message}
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
      })}
      {investigation === 'running' && (
        <div className="wr-typing">✦ Diagnosis Agent is investigating…</div>
      )}
    </div>
  );
}
