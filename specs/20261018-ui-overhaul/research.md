# Research: UI overhaul (fit, focus and text)

Inputs: `review/` (live notes, four reviewer reports, best-practice sources) and the source at
`cdd592e0` (origin/dev, 2026-10-18). Every mechanism claim below names the file it was read from.
Revised after the senior design review (`senior-review.md`, 25 findings); each revision cites its
finding number as (SR-n).

## R1. Overlay primitives: Radix UI, rendered in place

**Decision**: Add three Radix UI primitives to `@landfall/warroom-ui` and `apps/web` (the
`landfall.why` subset rule in `libs/warroom-ui/package.json` requires both): `@radix-ui/react-tooltip@1.2.16`,
`@radix-ui/react-popover@1.1.23`, `@radix-ui/react-dialog@1.1.23` (published 2026-07-24). The design
system wraps them in `ds/Tooltip.tsx`, `ds/InfoTip.tsx`, `ds/Popover.tsx`, `ds/Drawer.tsx`, and
rebuilds `ds/Modal.tsx` on Dialog. Three rules make this work in this repo:

1. **No portals** (SR-1). `@radix-ui/react-portal` renders `null` until a layout effect runs, and
   layout effects do not run under `react-dom/server`, the repo's test mode (Jest node environment,
   window polyfill without `document`, `libs/warroom-ui/jest.setup.ts:19-27`). Every wrapper renders
   `Content` in place. Today's fixed overlays already escape `overflow: hidden`; Radix positions
   popper content with a fixed strategy, so in-place popovers also escape clipping (the only break
   would be a transformed ancestor, and no page has one around these controls). Existing tests that
   assert open-Modal content (`DeclareIncidentDialog.test.tsx:50-56`, `AgentShareDialog.test.tsx:21-29`)
   keep working because the content still renders in place.
2. **Tooltip self-provides** (SR-2). Radix `Tooltip` throws without a `TooltipProvider`, and 114
   suites render components standalone (`AppRail.test.tsx:20-22`). `ds/Tooltip` checks a ds context
   flag and wraps itself in a provider when none is mounted. `TooltipRoot` (the shared provider with
   `skipDelayDuration`) mounts once in `apps/web/src/App.tsx` and once in `apps/edge/src/panel/ui/App.tsx`.
3. **Triggers take refs** (SR-3). `Button`, `LinkButton` and `IconButton` (`ds/Button.tsx`, plain
   function components today) become `React.forwardRef`, same props, so `Trigger asChild` anchors.

InfoTip is a toggletip, so it is built on Popover (click, Esc, focus return) with a small hover-intent
layer, never on Tooltip (SR-20). InfoTip and Popover content carry `data-explains` so the Edge
`no-prose.spec.tsx` rule (prose over 140 characters must sit inside `[data-explains]` or
`[data-content]`) keeps passing (SR-14). Radix ships CJS and guards `useLayoutEffect` on
`globalThis.document`, so in-place open content string-renders (SR-22).

**Rationale** (Principle I, applied to the hard part of the UI): focus trap and return, dismiss
layers, Esc stacking and collision-aware positioning are solved and accessibility-tested in Radix.
Today `ds/Modal.tsx` has no focus trap or label, `ds/SidePanel.tsx` leaves focus to callers, and there
is no tooltip at all (about 220 native `title=` attributes).

**Alternatives considered**: hand-rolled on the native Popover API (no collision handling; the Edge
macOS WebView needs Safari 17 for `popover`); React Aria Components (much larger surface for three
primitives); Ariakit, Headless UI (smaller communities, no tooltip in Headless UI); Floating UI alone
(positioning only).

## R2. Breakpoints and the navigation rail

**Decision**: four named widths in `libs/warroom-ui/src/ds/breakpoints.ts` (CSS repeats the numbers
with a comment pointing there): phone `< 720`, compact `720..1279`, regular `1280..1599`, wide
`>= 1600`. The rail preference in `apps/web/src/shell/railWidth.ts` becomes `auto | expanded |
collapsed` on the existing key `landfall.railExpanded`: `'1'` and `'0'` keep meaning expanded and
collapsed (explicit choice wins), `'auto'` or a missing key is automatic: expanded from 1280 px, and
collapsed inside a room below 1600 px. The phone bar shows Home, Incidents, On-call and More; More
opens a sheet with the rest and the avatar items.

Mechanics confirmed in source (SR-7):
- The rail knows it is in a room: `App.tsx:241` passes `section={railSectionFor(route)}`, and
  `railSection.ts:27-32` maps the five room kinds to `'incidents'`. A new `inRoom` prop is derived
  from the same route.
- `--rail-width` consumers are exactly `.shell-main` (`shell.css:24`), `.rail` (`shell.css:35`) and
  `.wr-root` (`warroom.css:22`).
- `main.tsx:31` applies the width before the route is known, so `railWidth.ts` sniffs the room params
  from `location.search` at boot (`warroom`, `context`, `postmortem`, `comms`, `status`) to avoid a
  196-to-56 px flash.
- `AppRail` reads the preference once (`AppRail.tsx:128`) and has no resize listener; it gains a
  `matchMedia` listener for the 720 and 1280/1600 px boundaries.
- The phone bar offsets `.wr-root { bottom: 56px }` (`warroom.css:29-33`) and `.shell-main {
  padding-bottom: 56px }` (`shell.css:297-299`) move with it; inside a room the global phone bar is
  replaced by the room's pane switch (R3).
- `AppRail.test.tsx:26-39, 82, 88` pins the eight rail links including "Your settings" and is
  rewritten.

**Alternatives**: a hamburger at compact widths (hides navigation that fits as icons); keeping the
boolean and changing the default (loses "explicit choice wins").

## R3. War room split: sized by the room, with a canvas floor

**Decision**: `chatLayout.ts` gains a pure `fitChatWidth(requestedPx, roomWidth)` clamping chat to
`[340, min(560, roomWidth - 420)]` and the persisted layout gains `ratio` (old `{ width }` values are
converted once against the current room width). Two-pane mode needs `roomWidth >= 880`; below it the
room shows one pane at a time (Chat, Canvas, Context, More) with the composer sticky in Chat and no
saved width applied.

Measurement (SR-6): `.wr-body` is rendered by the two hosts, `apps/web/src/pages/WarRoomPage.tsx`
(about line 598) and the Edge panel's `apps/edge/src/panel/ui/pages/IncidentPage.tsx` (which imports
the same `RoomPanel`, `CanvasPanel`, `WarRoomHeader`, `IncidentSubTabs`, lines 23-37 and 351). The
shared place is `RoomPanel`, which observes its `parentElement` (the `.wr-body`) with the existing
`ds/useElementWidth` pattern (ResizeObserver, string-render safe, exported at `ds/index.ts:16`) and
publishes `roomWidth` to the warroom store so `CanvasPanel` and the hosts read the same number. The
Edge panel's own `NavRail` therefore needs no special case.

CSS reconciled with the new clamp: `.wr-room { min-width: 380px; max-width: 620px }`
(`warroom.css:406-407`) becomes 340/560; `CHAT_MAX_WIDTH = 760` (`chatLayout.ts:16`) becomes 560;
`.wr-canvas` (`warroom.css:1125-1127`, `min-width: 0` today) gets `min-width: 420px` in two-pane mode;
the 860 px rule (`warroom.css:1406-1410`) and the 700 px stack (`warroom.css:2333-2353`) are replaced by
one-pane mode in Phase 2.

**Rationale**: one saved drag leaves 228 px of canvas at 1024 and 112 px at maximum drag today because
`clampChatWidth` (`chatLayout.ts:26-29`, called at `RoomPanel.tsx:362, 372`) uses `window.innerWidth`
and ignores the rail.

**Consequence at 1024 px with an expanded rail** (SR-17): a person who explicitly expanded the rail
has a 828 px room body, so the room is one-pane; the one-row header must therefore fit 828 px.

## R4. One-row room header with a state popover

**Decision**: `WarRoomHeader.tsx` becomes `[back] id · title [state pill ▾] timer [votes] [Resolve or
Reopen] [Start investigation] [⋯]`, fitting 828 px (SR-17). The pill reads "SEV3 proposed · Triggered"
while open and the status once ended. Its Popover (in place, SR-1) hosts the existing severity choices
(`SeverityControl.tsx`), classification (`CategoryOverrideControl.tsx`) and the stage control. The
stage stays **forward-only** (SR-10): the list shows the four stages with only the next one enabled,
because `WorkflowStepRunnerService` reacts to every `stage.changed` and skipping or going back would
run stage workflows out of order. `StageControl.tsx:44` gains the resolved check beside archived.
Share moves to the People popover and ⋯. The inner controls keep their own `role="menu"` popovers;
because the pill popover renders in place, their document listeners stay inside the dismiss layer.

De-duplication: the empty-canvas Start (`CanvasPanel.tsx:799-809`), the chat sentence
(`ChatStream.tsx:1305`) and the Status banner's Resolve go.

Tests rewritten: `WarRoomHeader.test.tsx:46-49, 73-83` ("Share ▾", the raw status pill, ordering);
`StageControl.test.tsx`, `SeverityControl.test.tsx`, `CategoryOverrideControl.test.tsx`,
`ResolveControl.test.tsx` updated where markup moves.

## R5. Status merges into Comms

**Decision**: the room tab set becomes Canvas, Context, Postmortem, Comms. Comms gains Draft and Sent
views; the draft card shows a Not sent or Sent chip. Everything Status held moves (SR-9):
- the `StatusUpdates` list and its test (`StatusPage.test.tsx:14-30`) move into Comms' Sent view;
- the recovered-alert line (`alert-recovered-line`, rendered nowhere else) becomes a Notice at the top
  of the room canvas and an item in the state pill popover;
- on-call join state moves to the People popover;
- the detected/lasted banner is the header timer's tooltip.

Host contract (SR-8): `status` stays in `WarRoomRoutes` (`libs/warroom-ui/src/navigation.ts:27`) for one
release as an alias that builds the Comms href, so Edge and both Jest setups keep compiling.
`StatusPage` stays exported as a thin component rendering `CommsPage` on its Sent view. Web side:
`routes.ts:41, 98` parse `?status=1` as Comms; `App.tsx:167-175`, `railSection.ts:31` and
`libs/org-ui/src/features/contact/useContactPrompt.ts:62` follow. Edge side: `apps/edge/src/panel/ui/App.tsx:525`
(the actual Status branch) and `navigation.ts:62` (the tab set). Edge tests touched:
`incident-page.spec.tsx:25, 63, 84`, `no-prose.spec.tsx:35`, `org-pages.spec.tsx:26`.

## R6. One Integrations catalog

**Decision**: one catalog with search, a Status filter (All, Connected, Not connected) and a Type
menu; nothing preselected (`IntegrationsPanel.tsx:65` falls back to `providers[0]` today, SR-18). The
provider detail docks when its area is at least 1100 px wide (a 1366 window with the rail expanded), is a Drawer below and a full-screen sheet under 720. (Revised after the phase 4 review: the first threshold, 1280 px measured on the area, needed a 1524 px window.)

Marketplace mapping (SR-12): a marketplace listing id **is** an integration provider id
(`marketplace.service.ts:118-137` builds listings with `id: p.id` from the registered adapters;
`uninstall` counts connections by `integrationId === sourceId`, `:156`). The detail shows a "Use in
investigations" switch for providers that have a listing; turning it off surfaces `UninstallRefused`
(`libs/contracts/src/dto/marketplace.ts:49-53`, connections still configured) as an inline error.
`vendor-status` and `remote-source` are both registered providers, so they already have cards; the
"listing with no card" set is expected to be empty and is verified before any second card type is
built. `section=marketplace` and `section=vendor-status` open the catalog (the latter with Vendor
Status Watch selected). `MarketplacePanelView.test.tsx` changes; no test renders `IntegrationsTabs`.

## R7. Audit log: a routine filter on the server, sentences in the client

**Decision**: optional `routine=hide` on `GET /o/:slug/audit` and on `/audit/export`
(`apps/core-api/src/audit/audit.controller.ts`), mapped in `AuditQueryService.where()`
(`audit-query.service.ts:142`) to exclude entries whose `targetId` ends with any entry of a
server-owned constant `ROUTINE_AUDIT_TARGET_SUFFIXES` (SR-11): `/edge/presence/heartbeat`,
`/edge/heartbeat`, `/edge/presence/leave`, `/widgets/data`, and the cluster agent heartbeat path if it
is audited under `/o/:slug`. Suffix matching is sound because the global interceptor stores
`targetId = request.originalUrl` with `action` = the HTTP method and `targetType = null`
(`libs/observability/src/audit/audit.interceptor.ts:136-140, 215-217`) and both callers send no query
string (`libs/warroom-ui/src/api/warroom.ts:262, 429`). Absent means today's behaviour, so
`GitHubConnection.tsx:111` and bare-list callers are unaffected. The web app sends `routine=hide` by
default with a "Show routine activity" switch; a pure `describeAuditEntry(entry)` in `libs/org-ui`
maps known method and path patterns to sentences and falls back to method and path.

No contract file changes: the controller takes raw `@Query` params, there is no audit query schema in
`@landfall/contracts`, and the only OpenAPI file (`specs/001-base-infrastructure/contracts/openapi.yaml`)
is a historical artifact.

**Alternatives**: client-side filtering (pages of 100 hidden rows, `audit.ts:51`); a server-side
label column (better long term, needs a migration and every writer to set it; recorded as deferred).

## R8. Incident list: server filter and search

**Decision**: optional `status=open|closed|all` and `q` on `ListIncidentsQuerySchema`
(`libs/contracts/src/dto/incidents.ts:266`) and `IncidentsService.listIncidents`
(`incidents.service.ts:860`). "Ended" uses one list (SR-4), exported from `@landfall/contracts` as
`ENDED_INCIDENT_STATUSES = ['resolved', 'closed', 'mitigated', 'recovered', 'done', 'archived']`: the
org-metrics `DEFAULT_RESOLVED_STATUSES` (`libs/org-metrics/src/types.ts:67`) plus `archived`, exactly the
room clock's set (`libs/warroom-ui/src/lib/incidentEnd.ts:13-20`). Matching is case-insensitive
(`status` is a free `String?` written verbatim from `status.changed`): `closed` is an `OR` of
`equals ... mode: 'insensitive'`; `open` is `status is null` or none of them. Home's
`isOpenIncident` (`libs/org-ui/src/features/org/overviewModel.ts:11-15`, a regex today) consumes the
same list, and an org-ui test asserts `incidentEnd.isEndedStatus` agrees with it, so Home, the list
and the room clock cannot drift. The server's `TERMINAL_INCIDENT_STATUSES` (`incident-events.ts:615`,
resolved and closed, used by on-call) is a different question and stays.

`q` matches title case-insensitively, or the incident number when all digits. Cursor logic is
unchanged and safe with the filters (`number < cursor`, `take: limit + 1`, SR-21); the list
integration test (`incidents-list.integration-spec.ts:50-68`) gains a `status`/`q` case.

Rows keep `CategoryBadge` (SR-5): spec 639 FR-009 requires a visible badge where severity and status
render and FR-010 three distinguishable states. The "Unclassified on every row is noise" finding is
answered by the badge's quiet unclassified state (muted dash with the badge's title), which 639
allows. **Commander and responders are deferred**: `Incident` carries neither
(`libs/warroom-ui/src/api/incidents.ts:10-47`).

## R9. Settings: grouped section navigation, General dissolved

**Decision**: `SettingsLayout` (new, `libs/org-ui/src/features/shared/`) with groups People and access
(Members, Sign-in and SSO), Incidents (Workflows, Maintenance windows, Governance), Agents (Agent
instructions), Records (Audit log). Guest join moves into Sign-in and SSO as "Guest access". Old
sections alias: `general` to `security`, `beacon` and `instructions` to `agent`; no section opens
Members (`OrgDashboardPage.tsx:120` falls back to `general` today). Below 960 px of content the nav is
a menu button. The 720 px clamp (`org.css:51-53`, its only consumer) goes. Toggles save at once; text
forms use a sticky save bar shown only when dirty. Every settings card's `<h1>` becomes `<h2>`.

## R10. Architecture: one page

**Decision**: `ArchitectureMapPage.tsx` gains a Graph view using `ArchitecturePictureGraph({ slug,
picture, initialSelection, initialFilters })` and the fetching `ArchitecturePicture({ slug })`
(`ArchitecturePicture.tsx:66-74`), and keeps List (today's "Map"), Sources and Business. Edit and
Delete move into the node side panel. The page's view becomes a `view=` URL parameter, reversing the
deliberate in-state choice at `ArchitectureMapPage.tsx:12-13, 680-683` (recorded: the merged page now
has four views and old second-brain links must land on one) (SR-13).

The Company second brain drops its Architecture view. Links (`WikiPageView.tsx:219`,
`LearningReviewSection.tsx:154`) point at `tab=architecture`; callbacks
(`GrandboPage.tsx:336` `onOpenArchitecture={() => setView('architecture')}`, and WikiView's use of it,
`WikiPageView.tsx:260-271`) navigate instead of setting state; `viewFromQuery` (`GrandboPage.tsx:168`)
maps `architecture` to a navigation. `apps/web/test/e2e/org-memory.e2e.ts:818` is updated.

## R11. Text budget: measured, not eyeballed

**Decision**: commit the audit script already in the worktree (`apps/web/scripts/ui-audit/audit.mjs`,
`measure.mjs`, `routes.json`; SR-15). It runs locally (CI does not run browser suites) per route at
390, 1024, 1366 and 1440 px and reports horizontal overflow, helper words, visible paragraphs over 20
words, title count and primary buttons. Each phase's pull request includes before and after numbers.

## R12. Tooltip content stays reachable without hover

**Decision**: InfoTip (on Popover, R1) is a 16 px "i" `<button>` with a 24 px hit area (44 px under
`pointer: coarse`) that opens on hover (300 ms, mouse only), focus and click; click pins it; Esc closes
and returns focus; content is hoverable. Tooltip names icon-only buttons only and never holds unique
information. Required formats, errors, consequences and "nothing was sent" states use a visible
`Notice`.

## R13. Contact method order

**Decision**: replace the Up and Down buttons (`contact/ContactForm.tsx:80-83`) with
`@dnd-kit/sortable`, already a dependency of `apps/web` and `@landfall/warroom-ui`, which ships
keyboard sorting. `ContactForm` tests asserting "Move up"/"Move down" are rewritten.

## R14. Edge desktop app

**Decision**: the Edge renderer bundles `@landfall/warroom-ui` and `@landfall/org-ui` from source with
`dedupe: ['react', 'react-dom', '@tanstack/react-query']` (`apps/edge/electron.vite.config.ts`); new
dependencies declared in `libs/warroom-ui/package.json` resolve from that package under pnpm, so
`apps/edge/package.json` does not change (SR-16). Edge renders `OrgDashboardPage`, `PostmortemPage`,
`StatusPage`, `CommsPage`, `YourSettingsPage` (`App.tsx`) and the room components (`IncidentPage.tsx`).
Each phase that touches shared UI runs `pnpm nx run edge:test` and `pnpm nx run edge:build` locally
(build is not in CI). `Modal`'s new `label` reaches Edge `Settings.tsx` and `AttachSheet.tsx`.

## R15. Reuse instead of new modules (SR-15)

- Width measurement: `ds/useElementWidth.ts` (exists, exported); no new hook.
- Severity: extend `libs/warroom-ui/src/lib/severity.ts` (already holds `INCIDENT_SEVERITIES` in SEV1
  to SEV4 order, `severityLabel`, `SEVERITY_HINT`) with a tone per level and a sort helper; `Badge.tsx`
  `severityTone` and Home's counts use it. No `ds/severity.ts`.

## R16. Contrast

Measured during Phase 0 (SR-19 had the two values swapped): light `--t3` is `#9a9a9a`
(`tokens.css:43`), 2.81:1 on white; dark `--t3` is `#6e6e6e` (`tokens.css:135, 197`), 3.55:1 on the
dark surface `#161616`. Both fail WCAG AA for the helper text they style. Raised to `#737373` (4.74:1)
and `#858585` (4.9:1 on `#161616`), still distinct from `--t2`.

## Senior design review

Run 2026-10-18 by Fable (`senior-review.md`): 25 findings, 5 MUST-FIX, 12 SHOULD-FIX, 8 NOTE. All
MUST-FIX and SHOULD-FIX items are folded into this file, `plan.md`, `spec.md`, `data-model.md` and
`contracts/`; NOTE items are folded where they correct a citation or a value. None deferred.
