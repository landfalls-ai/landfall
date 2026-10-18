// IncidentPage.tsx — the incident, as a page, the same room as the web
// (specs/20260914-090029-edge-desktop-parity, T046/T047; panel-navigation §2;
// spec US2).
//
// ⚠️ A COMPOSITION OF `@landfall/warroom-ui`, NOT A REIMPLEMENTATION. This
// mirrors `apps/web/src/pages/WarRoomPage.tsx` panel for panel — header,
// room, canvas, the five tabs, the overlays — through the same hooks. Every
// read and write those hooks make goes through the host `transport`
// (`transport.ts` → the daemon's `api.request` / `room.events`), so nothing
// here fetches, holds a token, or knows an origin. The three things the web
// page does that this one cannot are the three things a panel has no way to
// do: read `window.location`, push history, and derive "me" from a token —
// so the tab is a prop, navigation is a callback, and the viewer's identity
// comes from `status.viewer` (transport-seam §5).
//
// The web-only pieces are left out on purpose: `DemoWizard` (a guided-demo
// card scoped to the web's onboarding), analytics, and `useWarroomOpened`.
import React from 'react';
import { useMutation } from '@tanstack/react-query';

import {
  AgentShareDialog,
  CanvasPanel,
  CanvasToolbar,
  CategoryOverrideControl,
  ConnectAssistantAction,
  ContextView,
  IncidentSubTabs,
  OnCallPanel,
  PagingActionsPanel,
  ResolveControl,
  RoomPaneSwitch,
  RoomPanel,
  SeverityControl,
  ShareIncidentDialog,
  StageControl,
  VettingPanel,
  WarRoomHeader,
  countFindings,
  findEdgeWidgetBySeq,
  incidentEndedAt,
  incidentsApi,
  isEndedStatus,
  alertRecovery,
  overlayFindingCount,
  pinnedWidgetSeqs,
  projectArtifacts,
  projectEdgeWidgets,
  projectInvestigators,
  projectWidgets,
  speakerToHumanActorId,
  useAdmission,
  useAdvanceStage,
  useAttention,
  useInRoomClass,
  useRoomPane,
  roomLayoutMode,
  useCanvasView,
  useCategoryOverride,
  useComposer,
  useHumanEvent,
  useIncidentEvents,
  useIncidentMeta,
  useLiveRoom,
  useLiveWidgets,
  useMarkApplied,
  useWindowOverrides,
  widensToIncident,
  usePresence,
  useResolveIncident,
  useSeverityChange,
  useVetting,
  useVoice,
  useWarroomStore,
  warroomApi,
  type IncidentTab,
  type StartInput,
  type SubInvestigation,
  type WidgetVM,
} from '@landfall/warroom-ui';

import type { StatusResult } from '../../../daemon/ipc/protocol';
import { StaleBadge } from '../ConnectionState';
import type { Freshness } from '../transport';

export interface IncidentPageProps {
  slug: string;
  incidentId: string;
  tab: IncidentTab;
  /** `?sub=` on the web: the selected sub-investigation. */
  sub?: string;
  /** `status.viewer` — who this panel is, as a subject. */
  viewer: NonNullable<StatusResult['viewer']> | undefined;
  /** The org's name, for the display-id fallback while meta loads. */
  orgName: string | null;
  /** The last proxied read's provenance, for the header's stale badge. */
  freshness: Freshness;
  onNavigateTab(tab: IncidentTab, sub?: string): void;
  /** A document view's content (Postmortem, Comms, Status — `@landfall/org-ui`
   * pages through `OrgHost.docFrame`, P3c): rendered in the column beside the
   * chat, with its note and actions on the tab strip. */
  doc?: { note?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode };
}

/** "{org name} {number}" — the web's `formatIncidentDisplayId`, whose raw
 * incident UUID is never shown (identity guardrail, feature 024). */
export function formatIncidentDisplayId(orgName: string | null | undefined, number: number | null | undefined): string {
  const name = String(orgName ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const prefix = name.length > 0 ? name : 'Incident';
  const n = typeof number === 'number' && Number.isInteger(number) ? number : null;
  return n === null ? prefix : `${prefix} ${n}`;
}

const SUB_TRAIL = ['edge.finding', 'edge.hypothesis', 'edge.query', 'edge.action.proposed', 'edge.widget'];

export function IncidentPage({ slug, incidentId: incident, tab, sub: initialSub, viewer, orgName, freshness, onNavigateTab, doc }: IncidentPageProps): React.ReactElement {
  const guest = viewer?.source === 'incident';
  const viewerHumanActorId = viewer?.humanActorId ?? undefined;

  const events = useIncidentEvents(slug, incident);
  useLiveRoom(slug, incident);
  const meta = useIncidentMeta(slug, incident);
  const { presence, summary } = usePresence(slug, incident);
  const vetting = useVetting(slug, incident);
  const admission = useAdmission(slug, incident);
  const attention = useAttention(slug, incident);
  const focusAttention = useWarroomStore((s) => s.focusAttention);
  const onOpenAttention = (): void => {
    if (attention.counts.votesAwaited > 0) onNavigateTab('context');
    else focusAttention('vetting');
  };
  const composer = useComposer(slug, incident);
  const onFlag = (targetSeq: number, kind: 'chat.message' | 'finding'): void => {
    const reason = window.prompt('Why is this context wrong or misleading?') ?? '';
    if (reason.trim()) vetting.flag(targetSeq, kind, reason.trim());
  };
  const voice = useVoice(slug, incident);
  const subTab = useWarroomStore((s) => s.subTab);
  const setSubTab = useWarroomStore((s) => s.setSubTab);
  const flashWidget = useWarroomStore((s) => s.flashWidget);
  // specs/20261018-ui-overhaul (T034): the same one-pane decision as the web host, from the
  // width `RoomPanel` measures on `.wr-body` (the panel has its own rail, so never the window).
  const roomWidth = useWarroomStore((s) => s.roomWidth);
  const roomPane = useWarroomStore((s) => s.roomPane);
  const layoutMode = roomLayoutMode(roomWidth);
  useInRoomClass();
  const showWidget = React.useCallback(
    (widgetId: string) => {
      flashWidget(widgetId);
      if (tab !== 'canvas') onNavigateTab('canvas', subTab !== 'all' ? subTab : undefined);
    },
    [flashWidget, tab, subTab, onNavigateTab],
  );
  React.useEffect(() => {
    if (initialSub) setSubTab(initialSub);
  }, [initialSub, setSubTab]);

  const resolveCtl = useResolveIncident(slug, incident);
  const stageCtl = useAdvanceStage(slug, incident);
  const categoryCtl = useCategoryOverride(slug, incident, meta.category);
  // 2026-09-28 (room copy and declare): the header's severity chip, as on the web.
  const severityCtl = useSeverityChange(slug, incident, meta.severity);
  const humanEvent = useHumanEvent(slug, incident);
  const onPin = (sourceSeq: number): void => void humanEvent.run((seq) => incidentsApi.pinWidget(slug, incident, seq, sourceSeq));
  const onUnpin = (sourceSeq: number): void => void humanEvent.run((seq) => incidentsApi.unpinWidget(slug, incident, seq, sourceSeq));
  // 2026-09-28: the same inline form as the web room collects what was done;
  // a native prompt could not say what it was for or show a refusal.
  const markApplied = useMarkApplied(slug, incident);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [shareIncidentOpen, setShareIncidentOpen] = React.useState(false);
  const [connectAssistantOpen, setConnectAssistantOpen] = React.useState(false);

  const agentEvents = events.filter((e) => e.type.startsWith('agent.'));
  const projected = projectWidgets(agentEvents);
  const findingCount = countFindings(events);
  const canvasView = useCanvasView(slug, incident);
  const incidentOpenedAt = React.useMemo(() => {
    const opened = events.find((e) => e.type === 'incident.opened') ?? events[0];
    return opened?.occurredAt ? String(opened.occurredAt) : undefined;
  }, [events]);
  // 20260921-102919 (brush to zoom): the viewer's per-widget windows, same wiring as the web page.
  const projectedIds = React.useMemo(() => projected.map((w) => w.widgetId), [projected]);
  const windowOverrides = useWindowOverrides(slug, incident, 'shared', projectedIds);
  const liveWidgets = useLiveWidgets(slug, incident, projected, canvasView.view, incidentOpenedAt, windowOverrides.overrides);
  const onBrush = React.useCallback(
    (id: string, w: { from: string; to: string }) => {
      windowOverrides.set(id, w);
      liveWidgets.refetchOne(id, w);
    },
    [windowOverrides, liveWidgets],
  );
  const onZoomOut = React.useCallback(
    (id: string) => {
      windowOverrides.clear(id);
      liveWidgets.refetchOne(id, null);
    },
    [windowOverrides, liveWidgets],
  );
  const onApplyRange = React.useCallback(
    (id: string) => {
      const o = windowOverrides.overrides[id];
      if (!o) return;
      canvasView.setWindow({ from: o.from, to: o.to });
      windowOverrides.clear(id);
    },
    [windowOverrides, canvasView],
  );
  const widgets = liveWidgets.widgets
    .filter((w) => w.status === 'rendered' || w.status === 'pending' || w.status === 'no-data' || (w.status === 'failed' && Boolean(w.moduleId)))
    .map((w) => overlayFindingCount(w, findingCount));
  // T034: which pane a narrow room opens on (the canvas once it has widgets, else the chat).
  useRoomPane(incident, tab, events.length > 0, widgets.length);
  const canvasToolbar = (
    <CanvasToolbar
      view={canvasView.view}
      onWindow={canvasView.setWindow}
      onLive={canvasView.setLive}
      onRefresh={liveWidgets.refetch}
      openedAt={incidentOpenedAt}
      fetchedAt={liveWidgets.fetchedAt}
      fetching={liveWidgets.isFetching}
      liveCount={liveWidgets.liveCount}
    />
  );
  const allEdgeWidgets = projectEdgeWidgets(events);
  const pinnedSeqs = pinnedWidgetSeqs(events);
  const pinnedWidgets: WidgetVM[] = (() => {
    const out: WidgetVM[] = [];
    for (const seq of pinnedSeqs) {
      const w = findEdgeWidgetBySeq(allEdgeWidgets, seq);
      if (w && w.status === 'rendered' && !out.some((o) => o.id === w.id)) out.push({ ...w, pinned: true });
    }
    return out;
  })();
  const isPinned = (w: WidgetVM): boolean =>
    w.sourceSeq != null && (pinnedSeqs.has(w.sourceSeq) || (w.versions ?? []).some((v) => v.sourceSeq != null && pinnedSeqs.has(v.sourceSeq)));
  const artifacts = projectArtifacts(events, slug, incident);
  const roster = projectInvestigators(events, presence, Date.now());
  const speakingHumanActorId = speakerToHumanActorId(voice.partial?.speaker, roster);
  const subEntry = roster.find((p) => p.humanActorId === subTab);
  const subNotice = subTab !== 'all' && !subEntry ? 'That investigator has not contributed to this incident; showing the shared canvas.' : null;
  const subInvestigation: SubInvestigation | null =
    subTab !== 'all' && subEntry
      ? {
          humanActorId: subTab,
          edgeAgentLabel: subEntry.edgeAgentLabel,
          displayName: subEntry.displayName,
          kind: subEntry.kind as SubInvestigation['kind'],
          widgets: projectEdgeWidgets(events, subTab)
            .filter((w) => w.status === 'rendered')
            .map((w) => ({ ...w, pinned: isPinned(w) })),
          trail: events.filter((e) => SUB_TRAIL.includes(e.type) && String((e.payload as { humanActorId?: string }).humanActorId ?? '') === subTab),
          artifacts: projectArtifacts(events, slug, incident, subTab),
        }
      : null;

  const startMutation = useMutation({ mutationFn: (input?: StartInput) => warroomApi.startDiagnosis(slug, incident, input) });
  const lastRun = [...agentEvents].reverse().find((e) => e.type === 'agent.run.started' || e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup');
  const rawInvestigation: 'idle' | 'running' | 'concluded' | 'gaveup' = startMutation.isPending
    ? 'running'
    : !lastRun
      ? 'idle'
      : lastRun.type === 'agent.run.started'
        ? 'running'
        : lastRun.type === 'agent.run.gaveup'
          ? 'gaveup'
          : 'concluded';
  const concludedButContradicted =
    rawInvestigation === 'concluded' &&
    events.some((e) => {
      if (e.type !== 'claim.staged' || (e.seq ?? -1) <= (lastRun?.seq ?? -1)) return false;
      const contradicts = (e.payload as { contradicts?: number[] } | null)?.contradicts;
      if (!Array.isArray(contradicts) || contradicts.length === 0) return false;
      return events.some((a) => a.type === 'claim.admitted' && (a.payload as { claimSeq?: number } | null)?.claimSeq === e.seq);
    });
  const investigation = concludedButContradicted ? 'running' : rawInvestigation;
  const onStart = (input?: StartInput): void => startMutation.mutate(input);
  const startError = startMutation.isError ? (startMutation.error as Error).message : null;

  const openedAt = events[0]?.occurredAt ?? null;
  const endedAt = incidentEndedAt(events);
  const archived = meta.status === 'archived';
  const closedLike = archived || isEndedStatus(meta.status);
  const resolvedDisplayId = meta.displayId ?? formatIncidentDisplayId(orgName, meta.number);
  const headerDisplayId = meta.loading ? null : resolvedDisplayId;
  const stale = freshness.daemonDown || freshness.servedFrom === 'mirror';

  return (
    <div className="wr-root edge-incident" data-testid="incident-page" data-tab={tab}>
      <WarRoomHeader
        slug={slug}
        displayId={headerDisplayId}
        live={!closedLike}
        archived={archived}
        severity={meta.severity}
        proposedSeverity={meta.proposedSeverity}
        proposedSeverityBasis={meta.proposedSeverityBasis}
        proposedSeveritySource={meta.alertSource}
        title={meta.title}
        description={meta.description}
        stage={meta.stage}
        recovered={alertRecovery(events)}
        severitySlot={
          <SeverityControl
            layout="list"
            severity={meta.severity}
            proposedSeverity={meta.proposedSeverity}
            proposedBasis={meta.proposedSeverityBasis}
            proposedSource={meta.alertSource}
            archived={archived}
            pending={severityCtl.pending}
            error={severityCtl.error}
            onSetSeverity={severityCtl.setSeverity}
          />
        }
        status={meta.status}
        category={meta.category}
        categoryConfirmed={meta.categoryConfirmed}
        openedAt={openedAt}
        endedAt={endedAt}
        investigation={investigation}
        onStart={onStart}
        startError={startError}
        onShareAgent={() => setShareOpen(true)}
        onShareIncident={() => setShareIncidentOpen(true)}
        onConnectAssistant={() => setConnectAssistantOpen(true)}
        selfMonitoring={meta.selfMonitoring}
        votesNeeded={attention.counts.total}
        attentionItems={attention.votesAwaited.map((v) => v.statement)}
        onOpenAttention={onOpenAttention}
        stageSlot={
          <StageControl layout="list" stage={meta.stage} archived={archived} ended={closedLike} pending={stageCtl.pending} error={stageCtl.error} onAdvance={stageCtl.advance} compact />
        }
        resolveSlot={
          <ResolveControl
            status={meta.status}
            archived={archived}
            pending={resolveCtl.pending}
            error={resolveCtl.error}
            onResolve={resolveCtl.resolve}
            onReopen={resolveCtl.reopen}
            compact
          />
        }
        categorySlot={
          <CategoryOverrideControl
            layout="list"
            category={meta.category}
            confirmed={meta.categoryConfirmed}
            archived={archived}
            pending={categoryCtl.pending}
            error={categoryCtl.error}
            onSetCategory={categoryCtl.setCategory}
            compact
          />
        }
      />
      {/* Offline (panel-navigation §2): the mirror's age from the envelope,
          the same badge the old panel carried. Absent while live. */}
      <div className="edge-incident__provenance" data-testid="provenance">
        <StaleBadge stale={stale} freshnessMs={freshness.freshnessMs} />
      </div>
      {/* panel-navigation §5: chat, claims and the timeline are content the
          room wrote, never this page's chrome — `no-prose.spec.tsx` skips it. */}
      <RoomPaneSwitch slug={slug} incident={incident} view={tab} waiting={attention.counts.total} />
      <div className="wr-body" data-content="" data-layout={layoutMode} data-pane={roomPane}>
        <RoomPanel
          slug={slug}
          incident={incident}
          events={events}
          presence={presence}
          summary={summary}
          investigation={investigation}
          archived={archived}
          incidentOpen={!closedLike}
          onShowWidget={showWidget}
          onSend={composer.send}
          sendError={composer.error}
          sending={composer.sending}
          quarantinedSeqs={vetting.quarantinedSeqs}
          onFlag={onFlag}
          admittedClaimSeqs={admission.admittedSeqs}
          shadowExcludedSeqs={admission.shadowExcludedSeqs}
          stagedSourceSeqs={admission.stagedSourceSeqs}
          speakingHumanActorId={speakingHumanActorId}
          onVoice={voice.onMicClick}
          voiceJoined={voice.joined}
          voiceMicMuted={voice.micMuted}
          voiceParticipants={voice.voiceParticipants}
          speakingIdentities={voice.speakingIdentities}
          // 20260921-101054 (FR-031, 2026-09-21 review BLOCKING 1): same
          // callback-navigation seam `onOpenAttention` already uses above —
          // the panel has no address bar of its own.
          onReviewStaged={(claimSeq?: number) => {
            // Spec 20260929-201526 (FR-028): open the Context tab on that claim.
            if (claimSeq !== undefined) useWarroomStore.getState().setSelectedGovernanceRef({ kind: 'finding', seq: claimSeq });
            onNavigateTab('context');
          }}
          onMarkApplied={markApplied.record}
          shareActions={{
            onShareIncident: () => setShareIncidentOpen(true),
            onShareAgent: () => setShareOpen(true),
            onConnectAssistant: () => setConnectAssistantOpen(true),
          }}
        />
        {tab !== 'canvas' ? (
          <main className="wr-canvas" data-testid={`${tab}-tab`}>
            <IncidentSubTabs
              slug={slug}
              incident={incident}
              active={tab}
              // The same count the canvas view puts on its own tab, so the badge does not vanish
              // on the other three views.
              canvasCount={widgets.length + pinnedWidgets.length}
              trailing={
                doc && (doc.note || doc.actions) ? (
                  <>
                    {doc.note && <span className="doc-note">{doc.note}</span>}
                    {doc.actions}
                  </>
                ) : undefined
              }
            />
            <div className="wr-context">
              <div className={tab === 'context' ? 'wr-context-inner' : 'wr-context-inner doc-inner'}>
                {tab === 'context' ? (
                  <>
                    {guest ? (
                      // FR-005 / transport-seam §3: the governance settings
                      // and admission policy need an organization session.
                      <p className="edge-incident__guest" data-explains="guest-governance">
                        Sign in to use this
                      </p>
                    ) : null}
                    <ContextView slug={slug} incident={incident} canVote={!guest} viewerHumanActorId={viewerHumanActorId} />
                  </>
                ) : doc ? (
                  <div data-content="">{doc.children}</div>
                ) : (
                  // Reached only if a document tab is rendered without its
                  // page (App.tsx mounts the org-ui page for these tabs).
                  <p className="edge-incident__doc-note" data-explains={`${tab}-on-web`}>
                    Opens on the web
                  </p>
                )}
              </div>
            </div>
          </main>
        ) : (
          <CanvasPanel
            slug={slug}
            incident={incident}
            widgets={widgets}
            events={events}
            artifacts={artifacts}
            sub={subInvestigation}
            onExitSub={() => setSubTab('all')}
            investigation={investigation}
            archived={archived}
            onStart={onStart}
            startError={startError}
            quarantinedSeqs={vetting.quarantinedSeqs}
            pinnedWidgets={pinnedWidgets}
            onPin={onPin}
            onUnpin={onUnpin}
            incidentOpen={!closedLike}
            onMarkApplied={markApplied.record}
            subNotice={subNotice}
            toolbar={canvasToolbar}
            // The toolbar draws nothing until a live widget exists; on a phone the canvas menu then moves to the pane switch.
            toolbarShown={liveWidgets.liveCount > 0}
            fetching={liveWidgets.isFetching}
            onRefresh={liveWidgets.refetch}
            onRefreshOne={liveWidgets.refetchOne}
            fetchingIds={liveWidgets.fetchingIds}
            onBrush={onBrush}
            onZoomOut={onZoomOut}
            onApplyRange={onApplyRange}
            // 20260921-180000: an empty card can widen the canvas to the incident window.
            // The setter lives here because the window is the page's state; the panel
            // has never held it.
            onWidenToIncident={() => canvasView.setWindow('incident')}
            // Not `window === 'incident'`: a viewer on "Last 24 hours" is not on the
            // incident window either, and for a young incident that window is FORTY
            // MINUTES, so the offer has to compare the ranges or it narrows.
            wideningWidens={widensToIncident(canvasView.view.window, incidentOpenedAt)}
            extra={
              <>
                <OnCallPanel slug={slug} incident={incident} />
                <PagingActionsPanel slug={slug} incident={incident} />
                <VettingPanel slug={slug} incident={incident} />
              </>
            }
          />
        )}
      </div>
      {shareOpen && <AgentShareDialog slug={slug} incident={incident} onClose={() => setShareOpen(false)} />}
      {shareIncidentOpen && <ShareIncidentDialog slug={slug} incident={incident} onClose={() => setShareIncidentOpen(false)} />}
      {connectAssistantOpen && (
        <ConnectAssistantAction slug={slug} incidentNumber={meta.number ?? null} displayId={resolvedDisplayId} onClose={() => setConnectAssistantOpen(false)} />
      )}
    </div>
  );
}
