// @landfall/warroom-ui — the war-room React surface, extracted from
// `apps/web/src/features/warroom/` + `apps/web/src/ds/` (Landfall Edge T015).
//
// WHY THIS LIB EXISTS. The Electron panel has to show the same war room the web
// app shows. Reimplementing it would mean a second Socket.IO client, a second
// resync/dedupe protocol, a second set of quarantine badges and a second answer
// to every question `useLiveRoom.ts` has already answered the hard way. plan.md
// names this reuse as one of the three concrete things that keep `apps/edge`
// inside this monorepo instead of following `landfall-cli` out of it — and
// research.md R1 records that Electron was chosen over Tauri partly BECAUSE its
// Chromium is the one `apps/web`'s Playwright coverage already runs against.
//
// ⚠️ IT IS NOT A COPY. T015 says so and it is worth repeating: the files
// inherited things from `apps/web`'s shell that a second host does not have.
// Each of those is now an explicit input on `WarRoomHost` (`host.ts`), and the
// two that would otherwise have been invisible are the API base and the access
// token: the web app reads both from a browser it is running inside, while the
// panel's token belongs to the DAEMON and its API base is not known until
// sign-in. `warRoomHost()` throws when unconfigured rather than defaulting, so
// a host that forgets to call `configureWarRoomUi` fails loudly at startup
// instead of rendering an empty war room during an incident.
//
// WHAT STAYED IN `apps/web`, and why the line is there:
//   • `api/client.ts`'s SESSION half — the `localStorage` token store and
//     feature 114's cross-tab `navigator.locks` refresh. Statements about a
//     browser session; the panel has none. Its REQUEST half moved here and
//     `apps/web` re-exports it, so there is exactly one `fetchJson`.
//   • `app/routes.ts` / `app/navigate.ts` — query-param routing over
//     `window.location`, sized by email deep links. A panel has no address bar.
//     Reached through `navigation.ts`, supplied by the host.
//   • Everything auth-, billing-, onboarding-, SSO- and settings-shaped. The
//     war room links to the org dashboard and its own four sub-tabs, and
//     `WarRoomRoutes` is narrowed to exactly that so the lib cannot grow a
//     dependency on the web shell's navigation surface by accident.

// ---- the host seam -------------------------------------------------------
export {
  configureWarRoomUi,
  isWarRoomUiConfigured,
  warRoomHost,
  type WarRoomHost,
  type WarRoomRoutes,
  type WarRoomTransport,
  type RealtimeConnection,
  type RealtimeEvent,
} from './host';
export { href, handleLinkClick } from './navigation';

// ---- design system -------------------------------------------------------
export * from './ds';

// ---- widgets -------------------------------------------------------------
export * from './widgets';
export { overlayFindingCount } from './widgets/statusOverlay';

// ---- shared incident chrome ----------------------------------------------
export { IncidentSubTabs, tabFor, type IncidentTab } from './shared/IncidentSubTabs';

// ---- helpers -------------------------------------------------------------
export * from './lib/attribution';
export * from './lib/findings';
export * from './lib/format';
export * from './lib/incidentEnd';
export * from './lib/sourceMeta';
export * from './lib/incidentCategoryLabel';
export * from './lib/readOnly';
export * from './lib/severity';
export * from './lib/useElapsed';

// ---- the API surface the war room reads ----------------------------------
//
// Namespaced rather than flattened. These modules have overlapping vocabulary
// (`vetting` and `admission` both speak about claims), and a flat re-export
// would have made the collisions invisible until one silently shadowed the
// other.
export * as warroomApi from './api/warroom';
export * as incidentsApi from './api/incidents';
export * as vettingApi from './api/vetting';
export * as admissionApi from './api/admission';
export * as governanceApi from './api/governance';
export * as oncallApi from './api/oncall';
export * as pagingApi from './api/paging';
export * as assistantsApi from './api/assistants';
export * as voiceApi from './api/voice';
export {
  apiBase,
  authHeaders,
  fetchJson,
  fetchResponse,
  fetchVoid,
  incidentPath,
  orgPath,
  parseError,
  type FetchOptions,
} from './api/client';

// ---- the war room itself -------------------------------------------------
export { WarRoomHeader } from './warroom/WarRoomHeader';
export type { StartInput } from './warroom/WarRoomHeader';
// specs/20261018-ui-overhaul (T034, T036, T037): the room's state pill, its pane switch for
// narrow rooms and the pure layout decisions the two hosts share.
export { StatePill, statePillText, type StatePillProps } from './warroom/StatePill';
export { RoomPaneSwitch, type RoomPaneSwitchProps } from './warroom/RoomPaneSwitch';
export {
  roomLayoutMode,
  headerDensity,
  paneForView,
  switchSegment,
  defaultRoomPane,
  TWO_PANE_MIN_ROOM_WIDTH,
  HEADER_ONE_ROW_MIN_WIDTH,
  type RoomLayoutMode,
  type RoomPane,
  type PaneSegment,
  type HeaderDensity,
} from './warroom/roomLayout';
export { useRoomPane, useInRoomClass, IN_ROOM_CLASS } from './warroom/hooks/useRoomPane';
export { alertRecovery, alertRecoveryText, type AlertRecovery } from './lib/alertRecovery';
export { RoomPanel } from './warroom/RoomPanel';
export { providerLabel } from './warroom/messageRenderers';
// The restricted Markdown renderer (no innerHTML), for a host that renders a
// document with it: the second brain's wiki passes hooks for wiki links,
// headings and block anchors (feature 20261002-second-brain-vault).
export {
  renderMarkdown,
  lexMarkdown,
  isSafeHref,
  type MarkdownHooks,
  type MarkdownBlockPosition,
  type MarkdownRenderContext,
  type MarkdownToken,
  type MarkdownTokens,
} from './warroom/markdownNodes';
export { CanvasPanel } from './warroom/CanvasPanel';
export { VettingPanel } from './warroom/VettingPanel';
export { OnCallPanel } from './warroom/OnCallPanel';
// specs/20261018-ui-overhaul (T043): the join-state words (moved from org-ui with the Status tab) and the
// "alert recovered" line, for a host that draws it somewhere other than the canvas.
export { joinDisplay, type JoinDisplay } from './warroom/onCallJoin';
export { RecoveredAlertNotice, recoveredAlert, recoveredAlertText, type RecoveredAlert } from './warroom/RecoveredAlertNotice';
export { BusinessImpactPanel } from './warroom/BusinessImpactPanel';
export { PagingActionsPanel } from './warroom/PagingActionsPanel';
export { StageControl } from './warroom/StageControl';
export { ResolveControl } from './warroom/ResolveControl';
export { CategoryBadge, categoryTone } from './warroom/CategoryBadge';
export { CategoryOverrideControl } from './warroom/CategoryOverrideControl';
export { SeverityControl, type SeverityControlProps } from './warroom/SeverityControl';
export { AgentShareDialog } from './warroom/AgentShareDialog';
export { ShareIncidentDialog } from './warroom/ShareIncidentDialog';
export { ConnectAssistantAction } from './warroom/ConnectAssistantAction';
// A finding as a brief with a linked timeline (spec 20260929-230000), shared by
// the Context tab, the chat and the postmortem.
export { FindingText, isRichFinding, findingSummary, type FindingTextProps } from './findingText/FindingText';
// The Context tab (Main-Context Governance, feature 20260903-101046; redesigned
// as a Ledger in spec 20260929-201526) and the pure pieces it is built from.
export { ContextView, type ContextViewProps } from './governance/ContextView';
export { Ledger, type LedgerProps } from './governance/LedgerView';
export { buildLedger, filterLedger, filterCounts, type LedgerLine, type LedgerFilter, type PinLine } from './governance/ledger';
export { buildItemStory, type StoryStep } from './governance/story';
export { actorLabel, itemParam, parseItemParam } from './governance/format';
export type { ContextItemRef } from './api/governance';
export { ProposeForm } from './governance/ProposeForm';
export { useContextTabBadge } from './governance/useContextTabBadge';
export { statusLine, gateNotice, sectionOf } from './governance/status';
export { loadSeen, saveSeen, markerFor, unseenSince, unseenText, type SeenMarker } from './governance/seen';
export { type ItemActions, type ItemSection } from './governance/votes';
export {
  AutonomousModeBanner,
  AutonomousModeSetting,
  GovernanceSettings,
  type AutonomousModeBannerProps,
} from './governance/AutonomousModeBanner';
export { PullRoster } from './governance/PullRoster';
export * from './warroom/investigators';
export * from './warroom/speaking';
export * from './warroom/pins';

// ---- the war room's hooks and store -------------------------------------
//
// Exported because the PAGE composes them: `WarRoomPage.tsx` calls every one of
// these and passes their results into the panels. That composition is the one
// piece the two hosts do NOT share — a page with a rail and a header on the web,
// a narrow always-on column in the panel — so the hooks are the seam, not the
// page. Extracting the page too would have forced one layout on both.
export * from './warroom/hooks/useAdmission';
export * from './warroom/hooks/useAdvanceStage';
export * from './warroom/hooks/useAttention';
export * from './warroom/hooks/useAttentionFocus';
export * from './warroom/hooks/useCanvasLayout';
export * from './warroom/hooks/useHiddenWidgets';
export * from './warroom/hooks/useWindowOverrides';
export * from './warroom/hooks/useComposer';
export * from './warroom/hooks/useHumanEvent';
export * from './warroom/hooks/useMarkApplied';
export * from './warroom/hooks/useIncidentEvents';
export * from './warroom/hooks/useIncidentMeta';
export * from './warroom/hooks/useLiveMetrics';
export * from './warroom/hooks/useLiveRoom';
export * from './warroom/hooks/useLiveWidgets';
// 20260921-102919: the window rules, for hosts without a direct @landfall/widget-catalog
// dependency (the Edge panel) — the same functions the canvas toolbar uses.
export { parseWindow, stepForWindow, MAX_WINDOW_MS } from '@landfall/widget-catalog';
export * from './warroom/hooks/useWidgetDetail';
export * from './warroom/hooks/useCanvasView';
export * from './warroom/state/canvasView';
export { CanvasToolbar, type CanvasToolbarProps } from './warroom/CanvasToolbar';
export * from './warroom/hooks/useOnCallSchedule';
export * from './warroom/hooks/usePresence';
export * from './warroom/hooks/useResolveIncident';
export * from './warroom/hooks/useCategoryOverride';
export * from './warroom/hooks/useSeverityChange';
export * from './warroom/hooks/useVetting';
export * from './warroom/hooks/useVoice';
export * from './governance/useGovernance';
export * from './warroom/state/warroomStore';
export * from './warroom/state/canvasLayout';
export * from './warroom/state/canvasHidden';
export * from './warroom/state/canvasOverrides';
export * from './warroom/state/chatLayout';
export type { SubInvestigation } from './warroom/CanvasPanel';
