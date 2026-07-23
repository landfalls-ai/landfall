// WarRoomPage — the conversation-first incident view. Chat + presence on the
// left, the agent-built canvas on the right (per the Landfall design). All
// data flows through TanStack Query at the app's historical cadences.
import React from 'react';
import { useMutation } from '@tanstack/react-query';
import { startDiagnosis } from '../api';
import { projectWidgets } from '../widgets';
import { WarRoomHeader } from '../features/warroom/WarRoomHeader';
import { RoomPanel } from '../features/warroom/RoomPanel';
import { CanvasPanel } from '../features/warroom/CanvasPanel';
import { VoicePanel } from '../features/warroom/VoicePanel';
import { useIncidentEvents } from '../features/warroom/hooks/useIncidentEvents';
import { useIncidentMeta } from '../features/warroom/hooks/useIncidentMeta';
import { usePresence } from '../features/warroom/hooks/usePresence';
import { useLiveWidgets } from '../features/warroom/hooks/useLiveWidgets';
import { useRemediation } from '../features/warroom/hooks/useRemediation';
import { useComposer } from '../features/warroom/hooks/useComposer';
import { useWarroomStore } from '../features/warroom/state/warroomStore';
import '../features/warroom/warroom.css';

export function WarRoomPage({
  slug,
  incident,
}: {
  slug: string;
  incident: string;
}): React.ReactElement {
  const events = useIncidentEvents(slug, incident);
  const meta = useIncidentMeta(slug, incident);
  const { presence, summary } = usePresence(slug, incident);
  const { approveAndExecute, pendingId } = useRemediation(slug, incident);
  const composer = useComposer(slug, incident);
  const voiceOpen = useWarroomStore((s) => s.voiceOpen);
  const setVoiceOpen = useWarroomStore((s) => s.setVoiceOpen);

  const agentEvents = events.filter((e) => e.type.startsWith('agent.'));
  const projected = projectWidgets(agentEvents);
  const widgets = useLiveWidgets(slug, incident, projected);

  const startMutation = useMutation({ mutationFn: () => startDiagnosis(slug, incident) });
  const started = startMutation.isPending || agentEvents.some((e) => e.type === 'agent.run.started');
  const concluded = agentEvents.some(
    (e) => e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup',
  );
  const investigation = concluded ? 'concluded' : started ? 'running' : 'idle';

  const openedAt = events[0]?.occurredAt ?? null;

  return (
    <div className="wr-root">
      <WarRoomHeader
        slug={slug}
        incident={incident}
        meta={meta}
        openedAt={openedAt}
        investigation={investigation}
        onStart={() => startMutation.mutate()}
        onVoice={() => setVoiceOpen(true)}
      />
      <div className="wr-body">
        <RoomPanel
          events={events}
          presence={presence}
          summary={summary}
          investigation={investigation}
          onApproveAndExecute={approveAndExecute}
          approvePendingId={pendingId}
          onSend={composer.send}
          sending={composer.sending}
          onVoice={() => setVoiceOpen(true)}
        />
        <CanvasPanel widgets={widgets} events={events} />
      </div>
      {voiceOpen && <VoicePanel slug={slug} incident={incident} onClose={() => setVoiceOpen(false)} />}
    </div>
  );
}
