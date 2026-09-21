# Research: Canvas widget menu and info view

Every decision below was checked against the live source in this worktree (not against prose in
CLAUDE.md or an older spec). File:line citations are to the state of `dev` at `e8e2b9c6`.

## R1. Menu primitive: hand-rolled `ds/Menu`, no new dependency

**Decision**: add `libs/warroom-ui/src/ds/Menu.tsx`: a `MenuButton` (the ⋯ trigger) plus a
`role="menu"` list positioned absolutely under the trigger's right edge, with the WAI-ARIA menu-button
keyboard contract (Enter/Space/ArrowDown open and focus the first item; ArrowUp opens and focuses the
last; Arrow keys wrap; Home/End; Escape closes and restores focus; Tab closes; outside pointerdown
closes; activation closes). About 120 lines, no portal.

**Rationale**: the design system has no popover, menu or drawer primitive today (`libs/warroom-ui/src/ds/
index.ts` exports Brand, Button, Chip, Badge, StatusDot, SectionLabel, Card, Modal, AgentMark, Toggle,
UserIcon, BackButton, SourceBadge and nothing else). Every overlay in the product is `ds/Modal`
(`Modal.tsx:11`). A card head is `position: relative` already (`warroom.css:1593-1595`), so an absolutely
positioned menu needs no floating-ui style collision math; the wall's cards are wide enough that a
right-aligned 220px menu never leaves the viewport at 400px width (cards are `min-width: 0` in a
flex-wrap with 16px gutters; the menu is clamped with `max-width: calc(100vw - 32px)`).

**Alternatives considered**:
- `@radix-ui/react-dropdown-menu` or Headless UI: correct out of the box but pull in floating-ui and a
  portal layer; the war room has no portal root and the Edge panel (Electron) composes the same
  components. Principle I applies to infra plumbing, not to a 120-line accessible list, and the existing
  code base hand-rolls its overlays.
- Native `popover` attribute + CSS anchor positioning: anchor positioning is not yet in every browser the
  tour runs on (WebKit), so positioning would still need JS.
- Reusing `.wg-actions` inline buttons behind a toggle: not a menu (no roving focus, no `role`), fails
  FR-005.

## R2. Side panel: a new `ds/SidePanel`, docked inside `.wr-canvas`, modal fallback under 900px

**Decision**: `libs/warroom-ui/src/ds/SidePanel.tsx` renders `<aside role="complementary"
aria-label=…>` with a title row, a close button and a scrolling body. `CanvasPanel` mounts it as the
last flex child of a new `.wr-canvas-split` row (wall on the left, panel on the right, `flex: 0 0
380px`), so the wall's flex-wrap reflows around it: the panel pushes, never covers (FR-008). The mode is
decided by the **measured width of `.wr-canvas`** (a `useElementWidth` hook over `ResizeObserver`, not a
viewport media query): docked at ≥ 960px, otherwise the same body renders inside `ds/Modal`. Escape
closes in both modes. Focus moves to the panel title on open and back to the originating ⋯ button on
close; `ds/Modal` has no focus management of its own (`Modal.tsx:12-18` handles Escape and scrim click
only), so the caller does both in both modes.

**Rationale**: `.wr-canvas` is `flex: 3 1 640px; display: flex; flex-direction: column`
(`warroom.css:795-802`), and `CanvasWall` renders `.wr-wall` as a flex-wrap (`:857-864`, `flex: 1 1
auto; overflow-y: auto`). The row wrapper needs `flex: 1 1 auto; min-height: 0; display: flex` and the
wall side `min-width: 0` so the wall's own scroll survives; `CanvasWall` and its `before`/`children`
slots are untouched. **Why the canvas width and not the viewport** (design review finding 2): `.wr-body`
is `row-reverse` with `.wr-room` at `flex: 2 1 460px; min-width: 380px; max-width: 620px`
(`warroom.css:318-327`), so at 1280px with the chat open the canvas is about 714px and a 380px panel
would leave 286px for cards, below every card basis (`registry.ts:25`, default 340px). The chat does
not collapse by breakpoint (860px only lowers its min-width, `:1076-1080`; the body stacks at 700px,
`:1919`); it collapses only by the viewer's toggle. Measuring the canvas makes the decision correct for
every chat width and for the Edge panel.

**Alternatives considered**: a `position: fixed` drawer over the wall (covers cards, fails FR-008);
rendering the info in the existing expand `Modal` at every width (loses the side-by-side comparison the
info view exists for); a third column in `.wr-body` (would push the chat, which is DOM-first for screen
readers and must stay put).

## R3. Status dot: reuse `ds/StatusDot`, add the tooltip and accessible name in the card

**Decision**: `WidgetCard` renders a `<button type="button" class="wg-dot" aria-label="<state> · <detail>"
title="<state> · <detail>">` (20px hit area around the 7px dot) wrapping `ds/StatusDot` with tone
mapping: live → `success` + pulse (matches the room's own live dot via `statusTone`; `accent` is
near-black in the v2 palette), snapshot → `neutral`, stale → `warning`, building → `neutral` + pulse,
failed → `danger`, flagged → `danger`, no data → `neutral`. The words come from the existing
`statusBadge` logic (`WidgetCard.tsx:60-89`), refactored into a pure `statusOf(w, quarantined, now):
{state, detail, tone, pulse}` so the badge text (now the tooltip) stays exactly what it was.

**Tests that change** (design review finding 4): `libs/warroom-ui/src/widgets/WidgetCardBadge.test.tsx`
asserts on face HTML that this feature removes: `:45` (`>failed<` text node), `:56-58` (`last 15 min`
window chip), `:66-67` (`wg-refresh`). Those three cases are rewritten against `statusOf` and the dot's
`aria-label`; the rest of the file stays. `CardActions.test.tsx` is untouched (artifacts keep it).

**Rationale**: `StatusDot` already exists (`ds/StatusDot.tsx:10`, 7px, optional pulse, tones
`accent|warning|danger|neutral|success` from `Chip.tsx:3`, classes at `ds.css:202-224`). A `<button>`
wrapper gives keyboard focus (FR-003's "hovered or focused") without a new tooltip component; `title`
plus `aria-label` is the same pattern the window chip used (`WidgetCard.tsx:190`). The inner dot stays
`aria-hidden`; the button carries the name.

## R4. Widget detail: one new read endpoint, timeline-only, never renders

**Decision**: `GET /o/:slug/incidents/:incidentId/widgets/:widgetId/detail` on the existing
`DashboardsController` (same `SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('member',
organization)` as every route in that controller, `dashboards.controller.ts:12-14`). `DashboardsService.
getWidgetDetail` reads the timeline once by tenant, type-filtered to `agent.widget.requested`,
`agent.widget.validated`, `agent.widget.executed`, `agent.widget.failed`, `agent.widget.refreshed`
(the same `getTimelineByTenant(tenantId, incidentId, undefined, types)` call `getWidgetsData` makes,
`dashboards.service.ts:171`), folds the widget's events into a `WidgetDetail` (contracts/widget-detail-
api.md), and returns 404 when no event names that widget id. It never calls the engine.

The **last render provenance** (`pluginCalls[]` with `partial`, the resolved `window`) is NOT fetched by
this endpoint: the batched `POST widgets/data` already returns it per widget
(`WidgetDataResult.provenance`, `dashboards.service.ts:264`) and `mergeLiveWidgets` currently drops it.
The client keeps it (a new `lastRender` field on `WidgetVM`) and the info view merges the two. So the
panel's Freshness and Build sections update on every refresh for free (FR-016) and the detail request
stays a pure read (FR-017).

**Executor kind**: `resolveWidgetExecutor` returns an executor instance with no kind
(`resolve-widget-executor.ts:21-49`); the kind is `AppConfigService.widgetExecutor.executor` (`:22`,
values `inprocess | sandbox-worker | memory`). `DashboardsService` does not inject `AppConfigService`
today (`dashboards.service.ts:93-97`); `getWidgetDetail` adds that injection and reports `executor:
{ kind }`. A deployment fact, not a per-render one.

**Timeline read**: `getTimelineByTenant(tenantId, incidentId, throughSeq?, types?, sinceSeq?)`
(`incidents.service.ts:613-619`). `getWidgetsData`'s `WIDGET_EVENT_TYPES` (`:87`) excludes `requested`
and `executed`, so the detail fold passes its own list: `agent.widget.requested`, `validated`,
`executed`, `failed`. (`agent.widget.refreshed` exists in contracts but has no writer; not read.)
`rationale` is on `requested` for build-service widgets (`widget-build.service.ts:64`); the status and
remediation widgets' `requested` events carry none, and the panel omits the line.

**No `sourceSeqs` in the detail** (finding 8): `WidgetBuildService` never writes one
(`widget-build.service.ts:112-125`); only the status widget and the remediation widget do, and those
already reach the client via `projectWidgets.ts:58`. The panel's "Depends on timeline" line reads
`WidgetVM.sourceSeqs`.

**Seq links need a mechanism** (finding 9): `ChatStream`'s `jumpTo(seq)` is local (`ChatStream.tsx:
219-224`) and `attentionFocus` targets only staging/vetting. Add `jumpToSeq: {seq, nonce}` + `jumpTo()`
to `warroomStore`; `ChatStream` consumes it by scrolling its `[data-seq]` row. A quarantined seq has no
row in the main feed (feature 029), so the panel renders those as plain text with a "quarantined" note.

**Rationale**: every field FR-010 to FR-015 asks for is on `agent.widget.requested` (title, type, source,
resource, rationale, window, groupBy: `widget-build.service.ts:55-67`), `agent.widget.validated`
(moduleId, sha256, type, descriptor, `build.scope.query` with params/account/window/groupBy and
`build.scope.connectionId`: `:86-94`, shape from `widget-request.ts:131-153`), and
`agent.widget.executed` (provenance `{source, operation, resource, moduleId, sha256, connectionId}`,
fetchedAt, window, sourceSeqs: `:97-104,122-125`). Nothing new is recorded (FR-027).

**Alternatives considered**: returning the detail inside `POST widgets/data` for every widget on every
cycle (bloats a 15-second poll with static build inputs); a client-side fold of the raw timeline the page
already holds (the page's events list is the full timeline projection and does have these events, but
`agent.widget.*` rows are filtered out of chat and the page never keeps `validated` payloads; a server
endpoint also serves the Edge panel and any future consumer without re-deriving the fold, and it is
the natural home for `executor.kind`, which the client cannot know).

## R5. Hidden widgets: a sibling of the per-viewer layout, same storage, same pruning

**Decision**: `libs/warroom-ui/src/warroom/state/canvasHidden.ts` with `hiddenKey(slug, incident,
scope)` = `landfall.warroom.canvasHidden.<slug>.<incident>.<scope>`, value `{ v: 1, ids: string[] }`,
`loadHidden`/`saveHidden`/`pruneHidden(ids present)`, and a `useHiddenWidgets` hook mirroring
`useCanvasLayout`. `CanvasPanel` filters `items` by the hidden set before handing them to `CanvasWall`,
and the toolbar gets a `hidden (n)` `MenuButton` listing titles with Show and Show all. The status and
remediation cards are excluded **by id** (`STATUS_WIDGET_ID` from `widgets/statusOverlay.ts:9`,
`REMEDIATION_WIDGET_ID` from `warroom/suggestions.ts:14`): nothing sets `WallItem.protected` any more
(design review finding 1; the last producer left in `a5ffd3aa`), and re-adding the flag would also
remove those cards' drag handle and grip, an out-of-scope change (FR-025).

**Rationale**: `canvasLayout.ts:1-7` states the rule this follows ("a layout is how one person likes to
look at the room, not a fact about the incident"); keeping hidden ids in their own key rather than
inside `CanvasLayout` avoids bumping that file's `v: 1` schema and its tests. The agent-facing mutation
guard (`libs/contracts/test/agent-no-widget-mutation.spec.ts`) covers agent input schemas and edge event
builders; nothing here touches either, so it passes unchanged (FR-023).

## R6. Copy link: a `widget` query parameter on the war-room URL, resolved by the page

**Decision**: the web route is query-based (`?warroom=1&slug=…&incident=…`, `App.tsx:37`). Copy link
writes `<origin>/?warroom=1&slug=<slug>&incident=<id>&widget=<widgetId>` to the clipboard via
`navigator.clipboard.writeText` (with a `document.execCommand('copy')` fallback). **Capture on first
render, not in an effect** (design review finding 5): `WarRoomPage.tsx:171-175` rewrites the URL on
mount to `href.warroom(slug, incident, sub)`, which drops unknown parameters, so `widget` is read in a
`useState` initializer from `window.location.search` before that effect runs. **Flash only once the
card exists** (finding 6): `useIncidentEvents` starts as `[]` and `CanvasPanel.tsx:290-297` queries the
DOM once per `flashWidgetId` change, so the page waits until the events query has data, then calls
`flashWidget(id)` when the id is in its filtered `widgets` list, and otherwise sets the one-line notice
("Widget not found on this canvas") through the existing `subNotice` slot (`CanvasPanel.tsx:430`).
The Edge panel does know its web origin (`status.config.webBase`, exposed by `org-host.ts:26-27,86` as
`appOrigin`), but `configureWarRoomUi` runs once at boot before sign-in, so the host field is a getter:
`webBase?: () => string | undefined`; Copy link is offered whenever it returns a value.

**Rationale**: the flash path exists and is the thing chat already uses; a URL parameter survives reload
and paste into chat. A hash fragment would be simpler but `App.tsx` routes on the query string and the
docs/web `href()` helper (`navigation.ts`) preserves query parameters, not hashes.

## R7. Ask Beacon: a store-driven composer prefill

**Decision**: `warroomStore` gains `composerPrefill: { text: string; nonce: number } | null` and
`prefillComposer(text)`. `Composer` consumes it **on mount and on change** (a ref of the last consumed
nonce, initialised to 0): when the room is collapsed `RoomPanel` renders a different tree with no
`Composer` at all (`RoomPanel.tsx:100-112`), so the menu handler calls `toggleRoom()` and then
`prefillComposer()`, and the freshly mounted composer picks the prefill up on mount (design review
finding 10). It sets the draft, focuses the input and places the caret at the end (FR-022). The reference text is `about widget "<title>" [<widgetId>]: ` (the title for the
person, the id for the agent). Nothing is sent; `useComposer.send` is untouched.

**Rationale**: the nonce pattern is already how the store makes a repeat click work
(`warroomStore.ts:43-49`, `attentionFocus`). The composer is a controlled `<input>`
(`Composer.tsx:33,46-53`) so a prefill is one `setDraft`. Teaching the agent to resolve the reference is
out of scope (spec Assumptions).

## R8. Single-widget refresh: patch the batched query's cache, one id at a time

**Decision**: `useLiveWidgets` returns `refetchOne(widgetId)` and `fetchingIds: Set<string>`.
`refetchOne` calls `getWidgetsData(slug, incident, [id], requestWindowFor(choice, openedAt))` and, on
response, `queryClient.setQueryData(['widgets-data', slug, incident, idsKey, windowKey], prev => ({
...prev, widgets: { ...prev.widgets, [id]: response.widgets[id] } }))`, keeping the batch's own
`fetchedAt` and `window` so the toolbar's "updated Ns ago" is not reset (FR-019). The per-widget
`lastGood` map is updated by the same effect that handles the batch. `WidgetCard` gets `fetching` from
`fetchingIds.has(id) || (batchFetching && moduleId)`.

**Rationale**: `POST widgets/data` already accepts one id (`WidgetsDataSchema` is `min(1)`,
`dashboards.ts:31`; `getWidgetData` itself calls with `[id]`, `dashboards.service.ts:154-159`), so no
server change. Patching the cache means `mergeLiveWidgets` and the badge honesty rules
(`useLiveWidgets.ts:47-87`) run unchanged over the patched response; the `lastGood` effect keys on
`response` identity (`:110-119`) so the patch updates it. `refetchOne` ignores an id that is not in the
current `ids` list (it would otherwise write an orphan entry under a key the query never reads).

**Alternatives considered**: a second `useQuery` per widget (N pollers, exactly what v3 removed); calling
`query.refetch()` (the current behaviour, re-fetches every id).

## R9. Data table and CSV: one pure flattener per widget type, in `libs/warroom-ui/src/widgets`

**Decision**: `flattenWidgetData(type, data): { columns: string[]; rows: Array<Array<string | number |
null>> }` with one arm per catalogue type, columns taken from `libs/widget-catalog/src/types.ts`
(design review finding 20): `chart` → `series, t, v`; `table` → `columns[].label` in order, rows are
`Record<key, cell>` with `{v, tone}` cells flattened to `v`; `logView` → `t, level, message, fields
(JSON)`; `timeline` → `t, kind, label, detail, correlated, tone`; `geo` → `id, place, label, lat, lon,
value, unit, tone, peakTone, pulse, detail`; `stat` → one row of `value, unit, decimals, delta,
deltaLabel, trend, baseline, baselineLabel` (the sparkline is not a column); `codeFinding` →
`provider, owner, repo, ref, path, lineStart, lineEnd, permalink` plus one row per snippet line. `toCsv(columns, rows)` quotes every field RFC-4180 style. Download uses a Blob
object URL on an `<a download>` created and clicked programmatically. The panel shows the first 500 rows
with a "showing 500 of N" line; the CSV has all rows.

**Rationale**: the catalogue is closed (`libs/widget-catalog/src/types.ts:8`), so an exhaustive switch
is checkable; an unknown type falls back to one row of `JSON.stringify(data)` rather than throwing.

## R10. Verification: a dedicated Playwright walkthrough with widget fixtures, both themes

**Decision**: `apps/web/test/e2e/widget-menu.e2e.ts`, copying `tour.e2e.ts`'s stub pattern
(`page.route('**/localhost:3001/**')`, `tour.e2e.ts:121-190`) but serving an `/events` fixture that
carries `incident.opened`, one full `agent.widget.requested → validated → executed` lifecycle for a
chart and a table, one `edge.widget` with two versions, plus the status widget (`w-status`, a logView
with `sourceSeqs`), and stubs for `POST widgets/data` and `GET widgets/:id/detail`. **The
`widgets/data` stub must return the full `{ window, fetchedAt, widgets }` envelope** (design review
finding 7): the tour's catch-all `json({})` makes `useLiveWidgets.ts:66,112` throw on
`response.widgets` for any widget that has a `validated` event. The events fixture starts with
`incident.opened` at seq 0. Themes: the tour has no theme code; the mechanism is
`localStorage.setItem('landfall.theme', 'dark')` in `addInitScript` (`smoke.e2e.ts:46-58`), which
stamps `html[data-theme="dark"]`. Screenshots at 1440×900 with the chat collapsed (docked panel), at
1280×800 with the chat open (overlay), and at 400×800: card at rest, open menu, panel, hidden control.
Never `fullPage` on the war room (`tour.e2e.ts:249`).

**Rationale**: the tour's `/events` is `[]` so its war-room shot has no cards; FR-028 needs cards.
Stubbing at the network boundary keeps the run docker-free and deterministic.

## R12. Menu styling and stacking (design review finding 12)

`.wg-head` is 10px, 700 weight, uppercase, letter-spaced and `flex-wrap: wrap` (`widgets.css:22-32,
702-705`), so `.ds-menu` resets `font`, `text-transform` and `letter-spacing` the way `.wg-status`
does (`:39-52`). The menu anchors to `.wg-card` (`position: relative`, `warroom.css:1593-1595`), and
because every card is positioned, the card with an open menu gets `z-index: 5` so later siblings do
not paint over it; `.wg-card` has no `overflow: hidden`, so nothing clips. Two hand-rolled
`role="menu"` lists already exist (`CategoryOverrideControl.tsx:48-60`, `WarRoomHeader.tsx:199-206`);
`ds/Menu` is written so either could adopt it, but migrating them is out of scope here.

## Senior design review (constitution v1.3.0)

Run 2026-09-21 in this session by an independent reviewer pass against the live source at `4b3fb4b6`:
23 findings (8 must-fix, 6 should-fix, 9 notes). All must-fix and should-fix items are folded into the
sections above and into `spec.md` (FR-008, FR-012, FR-025), `data-model.md` and `contracts/`. The notes
that translate into tasks: `WidgetCardBadge.test.tsx` rewrite (R3), `AppConfigService` injection
(R4), `refetchOne` id guard (R8), the extra flattener columns (R9), the full `widgets/data` stub and the
`landfall.theme` mechanism (R10), the Edge verification step for CSV download and clipboard
(`apps/edge` handles only `setWindowOpenHandler` in `main.ts:254`; both must be exercised in the panel
before the feature is called done), and `ds/Modal`'s lack of focus management (the caller restores
focus in both modes).

## R11. What is deliberately NOT changed

- No `WidgetVM` field is removed; `window`, `pinned`, `versions`, `provenance` stay on the model and move
  from the face to the panel.
- `CardActions` keeps serving `ArtifactCard` (expand + open in new tab). Widgets stop using it; the
  menu holds Expand.
- The remediation footer and the `w-status` overlay are untouched.
- `agent-no-widget-mutation.spec.ts`, `protectedWidget.structural.test.ts`, the catalogue drift and docs
  snapshot tests: unchanged and expected green.
