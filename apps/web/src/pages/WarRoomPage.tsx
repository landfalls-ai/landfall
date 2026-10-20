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
// Dropped during the T015-T017 extraction of libs/warroom-ui (commit
// cf5561f6): this page used to `import '../features/warroom/warroom.css'`
// before the move, and nothing was added at the new path when it landed as
// `libs/warroom-ui/src/warroom/warroom.css`. Every component-level import in
// this page (RoomPanel, CanvasPanel, WarRoomHeader, ...) still worked, so
// nothing failed to build or type-check — the page just rendered as
// unstyled stacked text, indistinguishable from a real product bug rather
// than a missing stylesheet. Found by the operator looking at the actual
// running app, the same way the five apps/edge bugs were.
import '@landfall/warroom-ui/src/warroom/warroom.css';
import {
  getMe,
  getAccessToken,
  startDiagnosis,
  pinWidget,
  unpinWidget,
} from '../api';
import {
  projectArtifacts,
  projectEdgeWidgets,
  projectWidgets,
  findEdgeWidgetBySeq,
  type WidgetVM,
} from '@landfall/warroom-ui';
import { overlayFindingCount } from '@landfall/warroom-ui';
import { countFindings } from '@landfall/warroom-ui';
import { WarRoomHeader, type StartInput } from '@landfall/warroom-ui';
// specs/20261018-ui-overhaul (T034, T036, T037): the room's pane switch and the helpers shared with the Edge host.
import { RoomPaneSwitch, alertRecovery, roomLayoutMode, useInRoomClass, useRoomPane } from '@landfall/warroom-ui';
import { itemParam, parseItemParam, type ContextItemRef } from '@landfall/warroom-ui';
import { formatIncidentDisplayId } from '../lib/incidentDisplayId';
import { tokenSubject } from '../lib/tokenSubject';
import { incidentEndedAt, isEndedStatus } from '@landfall/warroom-ui';
import { href } from '../app/routes';
import { navigate } from '../app/navigate';
import { useMyRole } from '../app/useMyRole';
import { projectInvestigators, speakerToHumanActorId } from '@landfall/warroom-ui';
import { pinnedWidgetSeqs } from '@landfall/warroom-ui';
import { ResolveControl } from '@landfall/warroom-ui';
import { useResolveIncident } from '@landfall/warroom-ui';
import { StageControl } from '@landfall/warroom-ui';
import { useAdvanceStage } from '@landfall/warroom-ui';
import { CategoryOverrideControl } from '@landfall/warroom-ui';
import { useCategoryOverride } from '@landfall/warroom-ui';
import { SeverityControl, useSeverityChange } from '@landfall/warroom-ui';
import { useHumanEvent } from '@landfall/warroom-ui';
import { useMarkApplied } from '@landfall/warroom-ui';
import { RoomPanel } from '@landfall/warroom-ui';
import { CanvasPanel, type SubInvestigation } from '@landfall/warroom-ui';
import { ContextView } from '@landfall/warroom-ui';
import { IncidentSubTabs, type IncidentTab } from '@landfall/warroom-ui';
import { VettingPanel } from '@landfall/warroom-ui';

import { BusinessImpactPanel, OnCallPanel, PagingActionsPanel } from '@landfall/warroom-ui';
import { useAdmission } from '@landfall/warroom-ui';
import { AgentShareDialog } from '@landfall/warroom-ui';
import { ShareIncidentDialog } from '@landfall/warroom-ui';
import { ConnectAssistantAction } from '@landfall/warroom-ui';
import { useIncidentEvents } from '@landfall/warroom-ui';
import { useWarroomOpened } from '../analytics/useViewOnce';
import { useLiveRoom } from '@landfall/warroom-ui';
import { useIncidentMeta } from '@landfall/warroom-ui';
import { usePresence } from '@landfall/warroom-ui';
import { CanvasToolbar, useCanvasView, useLiveWidgets, useWindowOverrides, parseWindow, widensToIncident } from '@landfall/warroom-ui';
import { useVetting } from '@landfall/warroom-ui';
import { useVoice } from '@landfall/warroom-ui';
import { useAttention } from '@landfall/warroom-ui';
import { useComposer } from '@landfall/warroom-ui';
import { useWarroomStore } from '@landfall/warroom-ui';
import { DemoWizard } from '../features/demo-wizard/DemoWizard';
import { PracticeGuideCard, isPracticeRoom } from '../features/practice/PracticeGuideCard';
import { DocTrailingSlot } from './docTrailingSlot';

export function WarRoomPage({
  slug,
  incident,
  initialSub = null,
  view = 'canvas',
  doc,
  docPage,
}: {
  slug: string;
  incident: string;
  /** Feature 20260817-095429 (FR-013): `?sub=<humanActorId>` from the URL. */
  initialSub?: string | null;
  /**
   * Design revision 2026-09-03: every tab is a view OF the war room, not a
   * page you leave it for. Same header, same chat panel; only the column
   * beside the chat changes (`canvas` → the widget wall, `context` → the
   * main-context timeline, the three document tabs → `doc.children`).
   */
  view?: IncidentTab;
  /** The document tabs' content and their one-line note / actions, which ride
   * the tab strip's right end (`DocShell` builds this). */
  doc?: {
    note?: React.ReactNode;
    actions?: React.ReactNode;
    width?: number;
    children: React.ReactNode;
  };
  /** A document tab's whole page (`PostmortemPage`, ...), rendered INSIDE this
   * room rather than around it, so switching tabs keeps the room mounted (see
   * docTrailingSlot.ts). Its note and actions portal into the tab strip. */
  docPage?: React.ReactNode;
}): React.ReactElement {
  const events = useIncidentEvents(slug, incident);
  // landfalls-ai/landfall#2408: a member whose role is `viewer` reads the whole room and the server
  // refuses every write in it. `readOnly` is also true while the role is still being read, so a
  // viewer never sees a composer or a button that then goes away. Everything below that writes takes it.
  const { isReadOnly: readOnly } = useMyRole(slug);
  const [docTrailingSlot, setDocTrailingSlot] = React.useState<HTMLSpanElement | null>(null);
  // Feature 102 (FR-011). One of only two war-room facts the browser still
  // owns: opening a room is a READ, and a read leaves no timeline event for the
  // server to observe. Deferred until the events have actually loaded, so
  // `is_demo` is known rather than assumed false.
  // Every tab is a view OF the war room (design revision 2026-09-03), so
  // landing on Context or a document tab IS opening the incident.
  useWarroomOpened(
    incident,
    events.some((e) => e.type === 'demo.marked'),
    events.length > 0,
  );
  // specs/20261002-124029-practice-rooms: `demo.marked` with a `practice`
  // payload is what makes this a Demo sandbox room (the 036 guided demo marks
  // its room with the same event and no such payload).
  const practiceRoom = React.useMemo(() => isPracticeRoom(events), [events]);
  useLiveRoom(slug, incident); // realtime push into the query caches (021)
  const meta = useIncidentMeta(slug, incident);
  const { presence, summary } = usePresence(slug, incident);
  const vetting = useVetting(slug, incident);
  // feature 034: which claims have EARNED shared context. A staged claim is not
  // in the feed at all until it does; since feature 20260903-101046 the
  // incident's Context tab is where it is visible (the canvas keeps a one-line
  // bar), and only to room members (agents never see another's staged claim).
  const admission = useAdmission(slug, incident);
  // Task #251: what is waiting on THIS viewer, for the header's "votes needed"
  // badge. Pushed by the socket like the rest of the vetting family.
  const attention = useAttention(slug, incident);
  const focusAttention = useWarroomStore((s) => s.focusAttention);
  // Clicking the badge takes the viewer to whichever surface actually holds the
  // pending item: votes awaited are STAGED claims, which live on the incident's
  // Context tab since feature 20260903-101046 (the canvas keeps only a one-line
  // bar), so that click NAVIGATES there; a flag on one's own context is the
  // vetting panel on this canvas, which still answers to the `vetting` focus
  // target. Sending every click to one of them would be wrong half the time.
  const onOpenAttention = (): void => {
    if (attention.counts.votesAwaited > 0) navigate(href.context(slug, incident));
    else focusAttention('vetting');
  };
  const composer = useComposer(slug, incident);
  // feature 029: flag a specific feed event as wrong/misleading context. A short
  // reason is prompted (untrusted display-only data — the server sanitizes it).
  const onFlag = (targetSeq: number, kind: 'chat.message' | 'finding'): void => {
    const reason = window.prompt('Why is this context wrong or misleading?') ?? '';
    if (reason.trim()) vetting.flag(targetSeq, kind, reason.trim());
  };
  const subTab = useWarroomStore((s) => s.subTab);
  const flashWidget = useWarroomStore((s) => s.flashWidget);
  // specs/20261018-ui-overhaul (T034): below 880px of room width the room shows one pane at
  // a time. `RoomPanel` measures `.wr-body` and publishes the width; the page reads it, so
  // this host and the Edge panel's decide the same way.
  const roomWidth = useWarroomStore((s) => s.roomWidth);
  const roomPane = useWarroomStore((s) => s.roomPane);
  const layoutMode = roomLayoutMode(roomWidth);
  useInRoomClass();
  // 20260903-223324 (US2): the chat's widget-build indicator's "show". The
  // Context tab unmounts the canvas, so return to it first; the store keeps the
  // flash target across the route change and CanvasPanel flashes on mount.
  const showWidget = React.useCallback(
    (widgetId: string) => {
      flashWidget(widgetId);
      if (view !== 'canvas')
        navigate(href.warroom(slug, incident, subTab !== 'all' ? subTab : null));
    },
    [flashWidget, view, slug, incident, subTab],
  );
  const setSubTab = useWarroomStore((s) => s.setSubTab);
  // Feature 20260921-092354 (FR-021): a "Copy link" URL names a widget. Captured
  // in a state initializer, BEFORE the mount-time rewrite below drops unknown
  // parameters (design review finding 5); resolved only once the events have
  // loaded and the card can exist (finding 6).
  const [pendingWidget, setPendingWidget] = React.useState<string | null>(
    () => new URLSearchParams(window.location.search).get('widget'),
  );
  // 20260921-102919 (FR-013): a link from a zoomed widget also names its range.
  const [pendingRange] = React.useState<{ from: string; to: string } | null>(() => {
    const q = new URLSearchParams(window.location.search);
    const from = q.get('from');
    const to = q.get('to');
    return from && to ? { from, to } : null;
  });
  const [widgetNotice, setWidgetNotice] = React.useState<string | null>(null);
  // Spec 20260929-201526 (FR-028): a Context-tab item link names the item
  // (`item=finding-<seq>` or `item=proposal-<id>`). Read once, in an
  // initializer, and handed to the store the Context tab watches.
  const setSelectedGovernanceRef = useWarroomStore((s) => s.setSelectedGovernanceRef);
  const [pendingItem] = React.useState(() => parseItemParam(new URLSearchParams(window.location.search).get('item')));
  React.useEffect(() => {
    if (pendingItem) setSelectedGovernanceRef(pendingItem);
  }, [pendingItem, setSelectedGovernanceRef]);
  const reviewStaged = React.useCallback(
    (claimSeq?: number) => {
      if (claimSeq !== undefined) setSelectedGovernanceRef({ kind: 'finding', seq: claimSeq });
      navigate(href.context(slug, incident));
    },
    [setSelectedGovernanceRef, slug, incident],
  );
  const itemLink = React.useCallback(
    (ref: ContextItemRef) => `${window.location.origin}${href.context(slug, incident)}&item=${encodeURIComponent(itemParam(ref))}`,
    [slug, incident],
  );
  // Feature 20260817-095429 (FR-013): the selected sub-investigation lives in
  // the URL too, so it is linkable and survives a reload. Read once on mount;
  // mirror every change back without a navigation.
  React.useEffect(() => {
    if (initialSub) setSubTab(initialSub);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSub]);
  React.useEffect(() => {
    if (view !== 'canvas') return; // the Context tab keeps its own address
    const target = href.warroom(slug, incident, subTab !== 'all' ? subTab : null);
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== target) window.history.replaceState(window.history.state, '', target);
  }, [slug, incident, subTab, view]);
  // Feature 20260817-095429 (FR-007/FR-014/FR-018): the human decision events.
  const resolveCtl = useResolveIncident(slug, incident);
  // Feature 20260818 (incident-lifecycle-workflows): lifecycle stage advance.
  const stageCtl = useAdvanceStage(slug, incident);
  // 639-incident-classification (FR-006/FR-007): confirm/override the
  // incident's classification.
  const categoryCtl = useCategoryOverride(slug, incident, meta.category);
  // 2026-09-28 (room copy and declare): set or accept the severity of record.
  const severityCtl = useSeverityChange(slug, incident, meta.severity);
  const humanEvent = useHumanEvent(slug, incident);
  const onPin = (sourceSeq: number): void =>
    void humanEvent.run((seq) => pinWidget(slug, incident, seq, sourceSeq));
  const onUnpin = (sourceSeq: number): void =>
    void humanEvent.run((seq) => unpinWidget(slug, incident, seq, sourceSeq));
  // 2026-09-28: recording a suggestion (Beacon's or any agent's) as applied
  // outside Landfall, from its chat row or the canvas Suggestions section. The
  // inline form collects what was done; this only appends the record.
  const markApplied = useMarkApplied(slug, incident);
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
  // #1050: lives at THIS level, for the incident's whole lifetime — see
  // useVoice's own header comment (no dialog to unmount it any more, but
  // navigating within the incident must still never tear the connection down).
  // 2026-09-14: the viewer's own name is what an eventual batch transcript
  // is attributed to.
  const voice = useVoice(slug, incident, {
    speakerName: meQuery.data?.displayName || meQuery.data?.email?.split('@')[0] || null,
  });
  // Feature 20260903-101046: the viewer's own actor id, for the Context
  // tab's author-only "Withdraw" on a waiting finding. Display-only; the
  // server enforces authorship.
  const viewerHumanActorId = React.useMemo(() => tokenSubject(getAccessToken()) ?? undefined, []);

  const agentEvents = events.filter((e) => e.type.startsWith('agent.'));
  const projected = projectWidgets(agentEvents);
  // The canvas shows ONLY widgets the investigator agent builds on the fly
  // (feature 005): empty at incident open, populated live as the agent
  // understands the problem and calls add_widget. Feature-005 live re-resolve
  // keeps each agent widget's data fresh per viewer. Stale `failed`/`no-data`
  // widgets are hidden so the canvas stays clean — only building + rendered show.
  // Feature 20260817-095429 (FR-004): the room's ONE finding count, overlaid
  // on the diagnosis agent's status widget so it agrees with the Status page.
  const findingCount = countFindings(events);
  // Feature 20260904-130050: the viewer's window + live choice scopes ONE batched
  // refresh for every query-backed widget; stale cards keep their last good data
  // (badged stale) instead of vanishing; a card that never rendered stays hidden.
  const canvasView = useCanvasView(slug, incident);
  const incidentOpenedAt = React.useMemo(() => {
    const opened = events.find((e) => e.type === 'incident.opened') ?? events[0];
    return opened?.occurredAt ? String(opened.occurredAt) : undefined;
  }, [events]);
  // 20260921-102919 (brush to zoom): this viewer's per-widget windows. Only
  // query-backed (agent) widgets can be re-queried, and they live on the shared
  // canvas, so the scope is fixed.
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
  // A query-backed card whose refresh failed stays visible with its failed badge
  // (responders must see a source that is down); a widget that never built at all
  // (no module) stays off the canvas as before.
  const widgets = liveWidgets.widgets
    .filter(
      (w) =>
        w.status === 'rendered' ||
        w.status === 'pending' ||
        w.status === 'no-data' ||
        (w.status === 'failed' && Boolean(w.moduleId)),
    )
    .map((w) => overlayFindingCount(w, findingCount));
  // T034: which pane a narrow room opens on (the canvas once it has widgets, else the chat).
  useRoomPane(incident, view, events.length > 0, widgets.length);
  // Feature 20260921-092354 (FR-021): resolve a linked widget once, after load.
  React.useEffect(() => {
    if (!pendingWidget || events.length === 0) return;
    if (widgets.some((w) => w.id === pendingWidget)) {
      flashWidget(pendingWidget);
      // 20260921-102919 (FR-013): apply a linked range when it passes the window rules.
      if (pendingRange) {
        const parsed = parseWindow(pendingRange);
        if ('error' in parsed) setWidgetNotice(`Linked range rejected: ${parsed.error}`);
        else onBrush(pendingWidget, { from: parsed.from, to: parsed.to });
      }
    } else {
      setWidgetNotice('Widget not found on this canvas.');
    }
    setPendingWidget(null);
  }, [pendingWidget, pendingRange, events.length, widgets, flashWidget, onBrush]);
  // The notice is transient: it clears itself rather than sitting in the slot
  // for the rest of the session.
  React.useEffect(() => {
    if (!widgetNotice) return;
    const h = setTimeout(() => setWidgetNotice(null), 8000);
    return () => clearTimeout(h);
  }, [widgetNotice]);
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
  // Feature 20260817-095429 (FR-014): sub-investigation widgets pinned to the
  // shared canvas — event-sourced (`widget.pinned`/`unpinned`), resolved
  // through supersession so a pin follows the widget's latest version.
  const allEdgeWidgets = projectEdgeWidgets(events);
  const pinnedSeqs = pinnedWidgetSeqs(events);
  const pinnedWidgets: WidgetVM[] = (() => {
    const out: WidgetVM[] = [];
    for (const seq of pinnedSeqs) {
      const w = findEdgeWidgetBySeq(allEdgeWidgets, seq);
      if (w && w.status === 'rendered' && !out.some((o) => o.id === w.id))
        out.push({ ...w, pinned: true });
    }
    return out;
  })();
  const isPinned = (w: WidgetVM): boolean =>
    w.sourceSeq != null &&
    (pinnedSeqs.has(w.sourceSeq) ||
      (w.versions ?? []).some((v) => v.sourceSeq != null && pinnedSeqs.has(v.sourceSeq)));

  // Shared artifacts (feature 025): folded live from `artifact.shared` events.
  const artifacts = projectArtifacts(events, slug, incident);

  // Sub-investigation (022): clicking a participant shows THEIR dashboard + trail.
  const SUB_TRAIL = [
    'edge.finding',
    'edge.hypothesis',
    'edge.query',
    'edge.action.proposed',
    'edge.widget',
  ];
  // Feature 20260817-095429 (FR-012): the roster is folded from the timeline
  // and refined by live presence, so a disconnected investigator's
  // sub-investigation stays reachable (and nameable) after they leave.
  const roster = projectInvestigators(events, presence, Date.now());
  // 2026-09-13: while a voice partial names a speaker, exactly that person's
  // avatar lights up (header stack + crew chip). Clears when the utterance
  // finalizes (useLiveRoom nulls the partial on voice.segment).
  // 2026-09-14: with a real SFU the speaker list comes from the SFU itself
  // (identity = actor id), and wins over the caption-derived guess.
  const speakingHumanActorId =
    voice.speakingIdentities[0] ?? speakerToHumanActorId(voice.partial?.speaker, roster);
  const subEntry = roster.find((p) => p.humanActorId === subTab);
  const subNotice =
    subTab !== 'all' && !subEntry
      ? 'That investigator has not contributed to this incident; showing the shared canvas.'
      : null;
  const sub: SubInvestigation | null =
    subTab !== 'all' && subEntry
      ? {
          humanActorId: subTab,
          edgeAgentLabel: subEntry.edgeAgentLabel,
          displayName: subEntry.displayName,
          kind: subEntry.kind as SubInvestigation['kind'],
          widgets: projectEdgeWidgets(events, subTab)
            .filter((w) => w.status === 'rendered')
            .map((w) => ({ ...w, pinned: isPinned(w) })),
          trail: events.filter(
            (e) =>
              SUB_TRAIL.includes(e.type) &&
              String((e.payload as { humanActorId?: string }).humanActorId ?? '') === subTab,
          ),
          artifacts: projectArtifacts(events, slug, incident, subTab),
        }
      : null;

  const startMutation = useMutation({ mutationFn: (input?: StartInput) => startDiagnosis(slug, incident, input) });
  // #1304: fold from the LATEST run marker, not "any conclusion ever" — a
  // gave-up run must not present as "✓ complete", and a retry after a gave-up
  // (a new agent.run.started) flips the room back to running.
  const lastRun = [...agentEvents]
    .reverse()
    .find(
      (e) =>
        e.type === 'agent.run.started' ||
        e.type === 'agent.run.concluded' ||
        e.type === 'agent.run.gaveup',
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
        (a) =>
          a.type === 'claim.admitted' &&
          (a.payload as { claimSeq?: number } | null)?.claimSeq === e.seq,
      );
    });
  const investigation: 'idle' | 'running' | 'concluded' | 'gaveup' = concludedButContradicted
    ? 'running'
    : rawInvestigation;
  const onStart = (input?: StartInput): void => {
    if (!readOnly) startMutation.mutate(input);
  };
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
  // Feature 20260817-095429: every ended status (lib/incidentEnd.ts) turns
  // the LIVE marker off, not just resolved/closed.
  const closedLike = archived || isEndedStatus(meta.status);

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

  // The column beside the chat when a non-canvas tab is showing. Fluid since
  // 2026-09-21 (it used to be 760px for Context and a per-document width for
  // the others); prose inside keeps its own measure via `.doc-prose`.
  const innerClassName = view === 'context' ? 'wr-context-inner' : 'wr-context-inner doc-inner';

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
          proposedSeverity={meta.proposedSeverity}
          proposedSeverityBasis={meta.proposedSeverityBasis}
          proposedSeveritySource={meta.alertSource}
          readOnly={readOnly}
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
              readOnly={readOnly}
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
            <StageControl
              layout="list"
              stage={meta.stage}
              archived={archived}
              ended={closedLike}
              readOnly={readOnly}
              pending={stageCtl.pending}
              error={stageCtl.error}
              onAdvance={stageCtl.advance}
              compact
            />
          }
          resolveSlot={
            <ResolveControl
              status={meta.status}
              archived={archived}
              readOnly={readOnly}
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
              readOnly={readOnly}
              pending={categoryCtl.pending}
              error={categoryCtl.error}
              onSetCategory={categoryCtl.setCategory}
              compact
            />
          }
        />
        <RoomPaneSwitch slug={slug} incident={incident} view={view} waiting={attention.counts.total} />
        <div className="wr-body" data-layout={layoutMode} data-pane={roomPane}>
          <RoomPanel
            slug={slug}
            incident={incident}
            events={events}
            presence={presence}
            summary={summary}
            investigation={investigation}
            archived={archived}
            readOnly={readOnly}
            // 20260822-beacon-core-loop-hardening (Story 4): reuses `closedLike`
            // (already computed above for the header's own elapsed-clock freeze,
            // incidentEnd.ts's isEndedStatus) — no new status derivation, no new
            // API call. "Open" = not resolved/closed/mitigated/recovered/done/archived.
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
            // 20260921-101054 (FR-031, 2026-09-21 review BLOCKING 1): the
            // panel has no router of its own; "review" a staged finding
            // navigates the same way the attention badge's votes-awaited
            // click already does.
            onReviewStaged={reviewStaged}
            onMarkApplied={markApplied.record}
            shareActions={{
              onShareIncident: () => setShareIncidentOpen(true),
              onShareAgent: () => setShareOpen(true),
              onConnectAssistant: () => setConnectAssistantOpen(true),
            }}
          />
          {view !== 'canvas' ? (
            <main className="wr-canvas" data-testid={`${view}-tab`}>
              <IncidentSubTabs
                slug={slug}
                incident={incident}
                active={view}
                // The same count the canvas view puts on its own tab, so the badge does not vanish
                // on the other three views.
                canvasCount={widgets.length + pinnedWidgets.length}
                trailingRef={docPage ? setDocTrailingSlot : undefined}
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
                <div className={innerClassName}>
                  {view === 'context' ? (
                    <ContextView
                      slug={slug}
                      incident={incident}
                      viewerHumanActorId={viewerHumanActorId}
                      canVote={!readOnly}
                      canPropose={!readOnly}
                      itemLink={itemLink}
                    />
                  ) : docPage ? (
                    <DocTrailingSlot.Provider value={docTrailingSlot}>{docPage}</DocTrailingSlot.Provider>
                  ) : (
                    doc?.children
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
              sub={sub}
              onExitSub={() => setSubTab('all')}
              investigation={investigation}
              archived={archived}
              readOnly={readOnly}
              onStart={onStart}
              startError={startError}
              quarantinedSeqs={vetting.quarantinedSeqs}
              pinnedWidgets={pinnedWidgets}
              onPin={readOnly ? undefined : onPin}
              onUnpin={readOnly ? undefined : onUnpin}
              incidentOpen={!closedLike}
              onMarkApplied={markApplied.record}
              subNotice={subNotice ?? widgetNotice}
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
                  {/* #1241/#996: the guided-demo instructions are a canvas
                      card scoped to the demo incident's own room — never a
                      floating overlay, never mounted on org-level pages. */}
                  {!readOnly && <DemoWizard slug={slug} incidentId={incident} />}
                  {/* specs/20261002-124029-practice-rooms: the Demo sandbox's
                      guide, only in a room its own timeline marks as one of
                      this feature's demos, so an ordinary room asks nothing. */}
                  {practiceRoom && <PracticeGuideCard slug={slug} incidentId={incident} />}
                  <OnCallPanel slug={slug} incident={incident} readOnly={readOnly} />
                  {/* specs/20261017-business-process-impact: which business processes this room touches.
                      Renders nothing unless the feature is on and the organization has mapped processes. */}
                  <BusinessImpactPanel slug={slug} incident={incident} readOnly={readOnly} />
                  {/* 195-paging-sync (S3): its OWN panel, not bolted onto
                      OnCallPanel — that component is schedule/escalation-
                      policy-scoped and returns null under conditions
                      orthogonal to whether paging write-back is available. */}
                  <PagingActionsPanel slug={slug} incident={incident} readOnly={readOnly} />
                  {/* Feature 20260903-101046: the staging panel is retired; its
                      affordances live in the protected governance widget the
                      canvas mounts first (`governance` prop below). */}
                  <VettingPanel slug={slug} incident={incident} readOnly={readOnly} />
                </>
              }
            />
          )}
        </div>
        {shareOpen && !readOnly && (
          <AgentShareDialog slug={slug} incident={incident} onClose={() => setShareOpen(false)} />
        )}
        {shareIncidentOpen && !readOnly && (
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
