// WarRoomPage — the conversation-first incident view. Chat + presence on the
// left, the agent-built canvas on the right (per the Landfall design). All
// data flows through TanStack Query at the app's historical cadences.
//
// Feature 048: mounts the persistent `AppRail` — before this, entering an
// incident deleted the account/org chrome outright (switch-organization,
// sign-out, theme, profile, any route home) because the war room ran its own
// unrelated navigation system (031's left-edge `SideMenu`). The rail now owns
// that job everywhere, so the incident-scoped controls the side menu used to
// hold (severity/status/elapsed/Share/Voice/Start investigation) moved into
// `WarRoomHeader` instead, and the drawer that used to contain them is deleted.
import React from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getMe, getAccessToken, startDiagnosis } from '../api';
import { projectArtifacts, projectEdgeWidgets, projectWidgets } from '../widgets';
import { WarRoomHeader } from '../features/warroom/WarRoomHeader';
import { formatIncidentDisplayId } from '../lib/incidentDisplayId';
import { incidentEndedAt } from '../lib/incidentEnd';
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
import { useWarroomOpened } from '../analytics/useViewOnce';
import { useLiveRoom } from '../features/warroom/hooks/useLiveRoom';
import { useIncidentMeta } from '../features/warroom/hooks/useIncidentMeta';
import { usePresence } from '../features/warroom/hooks/usePresence';
import { useLiveWidgets } from '../features/warroom/hooks/useLiveWidgets';
import { useRemediation } from '../features/warroom/hooks/useRemediation';
import { useVetting } from '../features/warroom/hooks/useVetting';
import { useVoice } from '../features/warroom/hooks/useVoice';
import { useAttention } from '../features/warroom/hooks/useAttention';
import { useComposer } from '../features/warroom/hooks/useComposer';
import { useWarroomStore } from '../features/warroom/state/warroomStore';
import { DemoWizard } from '../features/demo-wizard/DemoWizard';
import '../features/warroom/warroom.css';

export function WarRoomPage({
  slug,
  incident,
}: {
  slug: string;
  incident: string;
}): React.ReactElement {
  const events = useIncidentEvents(slug, incident);
  // Feature 102 (FR-011). One of only two war-room facts the browser still
  // owns: opening a room is a READ, and a read leaves no timeline event for the
  // server to observe. Deferred until the events have actually loaded, so
  // `is_demo` is known rather than assumed false.
  useWarroomOpened(
    incident,
    events.some((e) => e.type === 'demo.marked'),
    events.length > 0,
  );
  useLiveRoom(slug, incident); // realtime push into the query caches (021)
  const meta = useIncidentMeta(slug, incident);
  const { presence, summary } = usePresence(slug, incident);
  const { approve, execute, pendingId } = useRemediation(slug, incident);
  const vetting = useVetting(slug, incident);
  // feature 034: which claims have EARNED shared context. A staged claim is not
  // in the feed at all until it does; the StagingPanel is the only place it is
  // visible, and only to room members (agents never see another's staged claim).
  const admission = useAdmission(slug, incident);
  // Task #251: what is waiting on THIS viewer, for the header's "votes needed"
  // badge. Pushed by the socket like the rest of the vetting family.
  const attention = useAttention(slug, incident);
  const focusAttention = useWarroomStore((s) => s.focusAttention);
  // Clicking the badge reveals whichever panel actually holds the pending item:
  // votes awaited are STAGED claims (the staging panel); a flag on one's own
  // context is the vetting panel. Sending every click to one of them would be
  // wrong half the time.
  const onOpenAttention = (): void =>
    focusAttention(attention.counts.votesAwaited > 0 ? 'staging' : 'vetting');
  const composer = useComposer(slug, incident);
  // feature 029: flag a specific feed event as wrong/misleading context. A short
  // reason is prompted (untrusted display-only data — the server sanitizes it).
  const onFlag = (targetSeq: number, kind: 'chat.message' | 'finding'): void => {
    const reason = window.prompt('Why is this context wrong or misleading?') ?? '';
    if (reason.trim()) vetting.flag(targetSeq, kind, reason.trim());
  };
  const voiceOpen = useWarroomStore((s) => s.voiceOpen);
  const setVoiceOpen = useWarroomStore((s) => s.setVoiceOpen);
  // #1050: lives at THIS level (not inside VoicePanel) so being joined
  // survives the modal closing — see VoicePanel's header comment.
  const voice = useVoice(slug, incident);
  const subTab = useWarroomStore((s) => s.subTab);
  const setSubTab = useWarroomStore((s) => s.setSubTab);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [shareIncidentOpen, setShareIncidentOpen] = React.useState(false);
  const [connectAssistantOpen, setConnectAssistantOpen] = React.useState(false);

  // Feature 048 (T7): the org name for both the rail's monogram and the
  // display-id fallback below. Shares the ['me'] cache key with every other
  // `useCurrentUser()` call in the app (the rail's own included), so this is
  // not an extra network round trip in the common case. Session-pinned
  // (feature 045) — this IS the organization the war room belongs to.
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: getMe,
    retry: false,
    staleTime: 60_000,
    enabled: Boolean(getAccessToken()),
  });
  const orgName = meQuery.data?.sessionOrganization?.name ?? null;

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
  // #1304: fold from the LATEST run marker, not "any conclusion ever" — a
  // gave-up run must not present as "✓ complete", and a retry after a gave-up
  // (a new agent.run.started) flips the room back to running.
  const lastRun = [...agentEvents]
    .reverse()
    .find((e) =>
      e.type === 'agent.run.started' || e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup',
    );
  const rawInvestigation: 'idle' | 'running' | 'concluded' | 'gaveup' = startMutation.isPending
    ? 'running'
    : !lastRun
      ? 'idle'
      : lastRun.type === 'agent.run.started'
        ? 'running'
        : lastRun.type === 'agent.run.gaveup'
          ? 'gaveup'
          : 'concluded';
  // Feature 20260812-010632 (US3, T033/FR-012): "concluded" used to be a
  // one-shot flag off the single most-recent agent.run.* marker, never
  // revisited — incident #27 showed "✓ Investigation complete" in the
  // header simultaneously with a corrected, contradicting finding already
  // on the timeline. A conclusion no longer presents as complete once a
  // LATER admitted claim explicitly contradicts something (Claim.contradicts
  // — the same field the vetting projection already uses; checked directly
  // off the raw events here rather than importing @landfall/vetting into the
  // frontend bundle for one boolean). Deliberately conservative: it reverts
  // to "running" (still being worked), not a new status — this feature does
  // not introduce a new investigation state.
  const concludedButContradicted =
    rawInvestigation === 'concluded' &&
    events.some((e) => {
      // `contradicts` is declared on the claim's OWN `claim.staged` event
      // (libs/vetting/src/events.ts's stagedEvent()), not on `claim.admitted`
      // (which only carries claimSeq/trigger) — so this must join the two:
      // a staging event with a non-empty `contradicts`, appended after the
      // conclusion, whose claim later actually reached `admitted`.
      if (e.type !== 'claim.staged' || (e.seq ?? -1) <= (lastRun?.seq ?? -1)) return false;
      const contradicts = (e.payload as { contradicts?: number[] } | null)?.contradicts;
      if (!Array.isArray(contradicts) || contradicts.length === 0) return false;
      return events.some(
        (a) => a.type === 'claim.admitted' && (a.payload as { claimSeq?: number } | null)?.claimSeq === e.seq,
      );
    });
  const investigation: 'idle' | 'running' | 'concluded' | 'gaveup' = concludedButContradicted
    ? 'running'
    : rawInvestigation;
  const onStart = (): void => startMutation.mutate();
  // #1031: the server refuses a manual start for a guided demo whose
  // dual-connection gate isn't satisfied yet (already a human sentence).
  const startError = startMutation.isError ? (startMutation.error as Error).message : null;

  const openedAt = events[0]?.occurredAt ?? null;
  // Freezes the header's elapsed counter once the incident is over (resolved /
  // closed / archived …) — it used to tick forever. Live: a `status.changed`
  // arriving over the socket freezes (or, on re-open, resumes) it in place.
  const endedAt = incidentEndedAt(events);

  // #1132: an archived incident (e.g. a skipped guided demo) must not present
  // itself as live-and-actionable — a red "LIVE" dot beside an "archived" pill
  // reads as contradictory, and an enabled "Start investigation" invites a
  // click that the demo gate (#1048) now refuses anyway.
  const archived = meta.status === 'archived';
  const closedLike = archived || meta.status === 'resolved' || meta.status === 'closed';

  // The human-readable incident id (never a raw uuid — identity guardrail,
  // feature 024). `resolvedDisplayId` is for surfaces that need a string right
  // now (the Connect-assistant dialog); it prefers the server-computed
  // `displayId`, then falls back through the REAL org name (fixed in 048 — this
  // used to pass `null` unconditionally, so a failed/slow meta fetch rendered
  // the literal fallback string "Incident" as if it were the incident's name).
  //
  // `headerDisplayId` is what the header actually renders, and is stricter: while
  // `meta.loading` is true there is no fallback at all — the header shows a
  // skeleton instead, because a fallback string here is indistinguishable from
  // a real (if incomplete) title.
  const resolvedDisplayId = meta.displayId ?? formatIncidentDisplayId(orgName, meta.number);
  const headerDisplayId = meta.loading ? null : resolvedDisplayId;

  // The `.shell` wrapper and `AppRail` are mounted ONCE by `App.tsx` (outside
  // the URL-keyed content), so the rail survives navigation between pages.
  return (
    <div className="shell-main">
      <div className="wr-root">
          <WarRoomHeader
            slug={slug}
            displayId={headerDisplayId}
            live={!closedLike}
            archived={archived}
            severity={meta.severity}
            status={meta.status}
            openedAt={openedAt}
            endedAt={endedAt}
            investigation={investigation}
            onStart={onStart}
            startError={startError}
            onVoice={() => setVoiceOpen(true)}
            voiceJoined={voice.joined}
            voiceRecording={voice.recording}
            onShareAgent={() => setShareOpen(true)}
            onShareIncident={() => setShareIncidentOpen(true)}
            onConnectAssistant={() => setConnectAssistantOpen(true)}
            presence={presence}
            selfMonitoring={meta.selfMonitoring}
            votesNeeded={attention.counts.total}
            onOpenAttention={onOpenAttention}
          />
          <div className="wr-body">
            <RoomPanel
              events={events}
              presence={presence}
              summary={summary}
              investigation={investigation}
              archived={archived}
              onApprove={approve}
              onExecute={execute}
              approvePendingId={pendingId}
              onSend={composer.send}
              sending={composer.sending}
              quarantinedSeqs={vetting.quarantinedSeqs}
              onFlag={onFlag}
              admittedClaimSeqs={admission.admittedSeqs}
              shadowExcludedSeqs={admission.shadowExcludedSeqs}
            />
            <CanvasPanel
              slug={slug}
              incident={incident}
              widgets={widgets}
              events={events}
              artifacts={artifacts}
              sub={sub}
              onExitSub={() => setSubTab('all')}
              investigation={investigation}
              archived={archived}
              onStart={onStart}
              startError={startError}
              quarantinedSeqs={vetting.quarantinedSeqs}
              extra={
                <>
                  {/* #1241/#996: the guided-demo instructions are a canvas
                      card scoped to the demo incident's own room — never a
                      floating overlay, never mounted on org-level pages. */}
                  <DemoWizard slug={slug} incidentId={incident} />
                  <StagingPanel slug={slug} incident={incident} />
                  <VettingPanel slug={slug} incident={incident} />
                </>
              }
            />
          </div>
          {voiceOpen && <VoicePanel voice={voice} onClose={() => setVoiceOpen(false)} />}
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
              displayId={resolvedDisplayId}
              onClose={() => setConnectAssistantOpen(false)}
            />
          )}
      </div>
    </div>
  );
}
