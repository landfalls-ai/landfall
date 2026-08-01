// WarRoomPage — the conversation-first incident view. Chat + presence on the
// left, the agent-built canvas on the right (per the Landfall design). All
// data flows through TanStack Query at the app's historical cadences.
import React from 'react';
import { useMutation } from '@tanstack/react-query';
import { startDiagnosis } from '../api';
import { projectArtifacts, projectEdgeWidgets, projectWidgets } from '../widgets';
import { WarRoomHeader } from '../features/warroom/WarRoomHeader';
import { SideMenu } from '../features/warroom/SideMenu';
import { UserMenu } from '../features/settings/UserMenu';
import { formatIncidentDisplayId } from '../lib/incidentDisplayId';
import { RoomPanel } from '../features/warroom/RoomPanel';
import { CanvasPanel, type SubInvestigation } from '../features/warroom/CanvasPanel';
import { VettingPanel } from '../features/warroom/VettingPanel';
import { StagingPanel } from '../features/warroom/StagingPanel';
import { useAdmission } from '../features/warroom/hooks/useAdmission';
import { VoicePanel } from '../features/warroom/VoicePanel';
import { AgentShareDialog } from '../features/warroom/AgentShareDialog';
import { ShareIncidentDialog } from '../features/warroom/ShareIncidentDialog';
import { ConnectAssistantAction } from '../features/warroom/ConnectAssistantAction';
import { useIncidentEvents } from '../features/warroom/hooks/useIncidentEvents';
import { useLiveRoom } from '../features/warroom/hooks/useLiveRoom';
import { useIncidentMeta } from '../features/warroom/hooks/useIncidentMeta';
import { usePresence } from '../features/warroom/hooks/usePresence';
import { useLiveWidgets } from '../features/warroom/hooks/useLiveWidgets';
import { useRemediation } from '../features/warroom/hooks/useRemediation';
import { useVetting } from '../features/warroom/hooks/useVetting';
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
  useLiveRoom(slug, incident); // realtime push into the query caches (021)
  const meta = useIncidentMeta(slug, incident);
  const { presence, summary } = usePresence(slug, incident);
  const { approveAndExecute, pendingId } = useRemediation(slug, incident);
  const vetting = useVetting(slug, incident);
  // feature 034: which claims have EARNED shared context. A staged claim is not
  // in the feed at all until it does; the StagingPanel is the only place it is
  // visible, and only to room members (agents never see another's staged claim).
  const admission = useAdmission(slug, incident);
  const composer = useComposer(slug, incident);
  // feature 029: flag a specific feed event as wrong/misleading context. A short
  // reason is prompted (untrusted display-only data — the server sanitizes it).
  const onFlag = (targetSeq: number, kind: 'chat.message' | 'finding'): void => {
    const reason = window.prompt('Why is this context wrong or misleading?') ?? '';
    if (reason.trim()) vetting.flag(targetSeq, kind, reason.trim());
  };
  const voiceOpen = useWarroomStore((s) => s.voiceOpen);
  const setVoiceOpen = useWarroomStore((s) => s.setVoiceOpen);
  const subTab = useWarroomStore((s) => s.subTab);
  const setSubTab = useWarroomStore((s) => s.setSubTab);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [shareIncidentOpen, setShareIncidentOpen] = React.useState(false);
  const [connectAssistantOpen, setConnectAssistantOpen] = React.useState(false);

  const agentEvents = events.filter((e) => e.type.startsWith('agent.'));
  const projected = projectWidgets(agentEvents);
  // The canvas shows ONLY widgets the investigator agent builds on the fly
  // (feature 005): empty at incident open, populated live as the agent
  // understands the problem and calls add_widget. Feature-005 live re-resolve
  // keeps each agent widget's data fresh per viewer. Stale `failed`/`no-data`
  // widgets are hidden so the canvas stays clean — only building + rendered show.
  const widgets = useLiveWidgets(slug, incident, projected).filter(
    (w) => w.status === 'rendered' || w.status === 'pending',
  );

  // Shared artifacts (feature 025): folded live from `artifact.shared` events.
  const artifacts = projectArtifacts(events, slug, incident);

  // Sub-investigation (022): clicking a participant shows THEIR dashboard + trail.
  const SUB_TRAIL = ['edge.finding', 'edge.hypothesis', 'edge.query', 'edge.action.proposed', 'edge.widget'];
  const subPresence = presence.find((p) => p.humanActorId === subTab);
  const sub: SubInvestigation | null =
    subTab !== 'all'
      ? {
          humanActorId: subTab,
          edgeAgentLabel: subPresence?.edgeAgentLabel,
          displayName: subPresence?.displayName,
          kind: subPresence?.kind,
          widgets: projectEdgeWidgets(events, subTab).filter((w) => w.status === 'rendered'),
          trail: events.filter(
            (e) =>
              SUB_TRAIL.includes(e.type) &&
              String((e.payload as { humanActorId?: string }).humanActorId ?? '') === subTab,
          ),
          artifacts: projectArtifacts(events, slug, incident, subTab),
        }
      : null;

  const startMutation = useMutation({ mutationFn: () => startDiagnosis(slug, incident) });
  const started = startMutation.isPending || agentEvents.some((e) => e.type === 'agent.run.started');
  const concluded = agentEvents.some(
    (e) => e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup',
  );
  const investigation = concluded ? 'concluded' : started ? 'running' : 'idle';

  const openedAt = events[0]?.occurredAt ?? null;

  // Feature 031: the top bar shows ONLY the human-readable incident id (never a
  // raw uuid). Prefer the server-computed displayId; fall back to the number.
  const displayId = meta.displayId ?? formatIncidentDisplayId(null, meta.number);

  return (
    <div className="wr-root">
      <WarRoomHeader
        displayId={displayId}
        selfMonitoring={meta.selfMonitoring}
        userSlot={<UserMenu />}
      />
      <div className="wr-body">
        {/* Feature 031: LEFT-edge side menu. `.wr-body` is row-reverse; the menu
            carries `order:1` (see warroom.css) so it paints leftmost — outboard
            of the canvas + the right-docked chat, never occluding it (FR-011).
            Closed by default. */}
        <SideMenu
          slug={slug}
          incident={incident}
          meta={meta}
          openedAt={openedAt}
          investigation={investigation}
          onStart={() => startMutation.mutate()}
          onVoice={() => setVoiceOpen(true)}
          onShareAgent={() => setShareOpen(true)}
          onShareIncident={() => setShareIncidentOpen(true)}
          onConnectAssistant={() => setConnectAssistantOpen(true)}
        />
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
          quarantinedSeqs={vetting.quarantinedSeqs}
          onFlag={onFlag}
          admittedClaimSeqs={admission.admittedSeqs}
        />
        <CanvasPanel
          widgets={widgets}
          events={events}
          artifacts={artifacts}
          sub={sub}
          onExitSub={() => setSubTab('all')}
          extra={
            <>
              <StagingPanel slug={slug} incident={incident} />
              <VettingPanel slug={slug} incident={incident} />
            </>
          }
        />
      </div>
      {voiceOpen && <VoicePanel slug={slug} incident={incident} onClose={() => setVoiceOpen(false)} />}
      {shareOpen && (
        <AgentShareDialog slug={slug} incident={incident} onClose={() => setShareOpen(false)} />
      )}
      {shareIncidentOpen && (
        <ShareIncidentDialog
          slug={slug}
          incident={incident}
          onClose={() => setShareIncidentOpen(false)}
        />
      )}
      {connectAssistantOpen && (
        <ConnectAssistantAction
          slug={slug}
          incidentNumber={meta.number ?? null}
          displayId={displayId}
          onClose={() => setConnectAssistantOpen(false)}
        />
      )}
    </div>
  );
}
