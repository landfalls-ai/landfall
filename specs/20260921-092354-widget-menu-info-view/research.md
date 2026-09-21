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
380px`), so the wall's flex-wrap reflows around it: the panel pushes, never covers (FR-008). Under 900px
(`window.matchMedia('(max-width: 899px)')`, via a tiny `useMediaQuery` hook) the same body renders
inside `ds/Modal`. Escape closes in both modes. Focus moves to the panel title on open and back to the
originating ⋯ button on close (the trigger element is remembered in the info-view state).

**Rationale**: `.wr-canvas` is `flex: 3 1 640px; display: flex; flex-direction: column`
(`warroom.css:795-802`), and `CanvasWall` renders `.wr-wall` as a flex-wrap (`:857-864`). Wrapping the
wall and the panel in one horizontal flex row is a two-line CSS change and keeps `CanvasWall` untouched.
The chat panel already collapses at 860px (`warroom.css:1076`), and the room's own narrow rules sit at
720px and 700px; 900px is the spec's number and sits above all of them, so the panel and the chat never
fight over the same breakpoint.

**Alternatives considered**: a `position: fixed` drawer over the wall (covers cards, fails FR-008);
rendering the info in the existing expand `Modal` at every width (loses the side-by-side comparison the
info view exists for); a third column in `.wr-body` (would push the chat, which is DOM-first for screen
readers and must stay put).

## R3. Status dot: reuse `ds/StatusDot`, add the tooltip and accessible name in the card

**Decision**: `WidgetCard` renders a `<button type="button" class="wg-dot" aria-label="<state> · <detail>"
title="<state> · <detail>">` wrapping `ds/StatusDot` with tone mapping: live → `accent` + pulse,
snapshot → `neutral`, stale → `warning`, building → `neutral` + pulse, failed → `danger`, flagged →
`danger`, no data → `neutral`. The words come from the existing `statusBadge` logic
(`WidgetCard.tsx:60-89`), refactored into a pure `statusOf(w, quarantined, now): {state, detail, tone}`
so the badge text (now the tooltip) stays exactly what it was, and its existing tests keep passing.

**Rationale**: `StatusDot` already exists (`ds/StatusDot.tsx:10`, 7px, optional pulse, tones from
`Chip`'s `Tone`). A `<button>` wrapper gives keyboard focus (FR-003's "hovered or focused") without a
new tooltip component; `title` plus `aria-label` is the same pattern the window chip used
(`WidgetCard.tsx:190`).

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

**Executor kind**: `resolveWidgetExecutor` reads `WIDGET_EXECUTOR` (`resolve-widget-executor.ts:17`,
values `inprocess | sandbox-worker | memory`). The detail response carries `executor: { kind }` from the
same resolved config so the panel can say "ran in the sandbox worker" honestly; it is a deployment
fact, not a per-render one.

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
and the toolbar gets a `hidden (n)` `MenuButton` listing titles with Show and Show all. Protected items
(`WallItem.protected`) never reach the hidden filter (FR-025).

**Rationale**: `canvasLayout.ts:1-7` states the rule this follows ("a layout is how one person likes to
look at the room, not a fact about the incident"); keeping hidden ids in their own key rather than
inside `CanvasLayout` avoids bumping that file's `v: 1` schema and its tests. The agent-facing mutation
guard (`libs/contracts/test/agent-no-widget-mutation.spec.ts`) covers agent input schemas and edge event
builders; nothing here touches either, so it passes unchanged (FR-023).

## R6. Copy link: a `widget` query parameter on the war-room URL, resolved by the page

**Decision**: the web route is query-based (`?warroom=1&slug=…&incident=…`, `App.tsx:37`). Copy link
writes `<origin>/?warroom=1&slug=<slug>&incident=<id>&widget=<widgetId>` to the clipboard via
`navigator.clipboard.writeText` (with a `document.execCommand('copy')` fallback). `WarRoomPage` reads
`widget` once on mount; when the id is on the canvas it calls the store's `flashWidget(id)` (the existing
scroll-and-flash path, `CanvasPanel.tsx:290-297`) and strips the parameter from the URL; when it is not,
it sets a one-line notice in the canvas ("Widget not found on this canvas"), reusing the `subNotice` slot
(`CanvasPanel.tsx:430`). In the Edge panel the host has no `window.location`; the link is built from
`warRoomHost().webBase` when the host exposes one, and Copy link is hidden when it does not (a panel
without a web origin cannot mint a browser link).

**Rationale**: the flash path exists and is the thing chat already uses; a URL parameter survives reload
and paste into chat. A hash fragment would be simpler but `App.tsx` routes on the query string and the
docs/web `href()` helper (`navigation.ts`) preserves query parameters, not hashes.

## R7. Ask Beacon: a store-driven composer prefill

**Decision**: `warroomStore` gains `composerPrefill: { text: string; nonce: number } | null` and
`prefillComposer(text)`. `Composer` subscribes; on a new nonce it sets the draft to `text`, focuses the
input and places the caret at the end; if `roomCollapsed` is true the menu handler calls `toggleRoom()`
first (FR-022). The reference text is `about widget "<title>" [<widgetId>]: ` (the title for the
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

**Rationale**: `POST widgets/data` already accepts one id (`getWidgetData` itself calls it with `[id]`,
`dashboards.service.ts:154-159`), so no server change. Patching the cache means `mergeLiveWidgets` and
the badge honesty rules (`useLiveWidgets.ts:47-87`) run unchanged over the patched response.

**Alternatives considered**: a second `useQuery` per widget (N pollers, exactly what v3 removed); calling
`query.refetch()` (the current behaviour, re-fetches every id).

## R9. Data table and CSV: one pure flattener per widget type, in `libs/warroom-ui/src/widgets`

**Decision**: `flattenWidgetData(type, data): { columns: string[]; rows: Array<Array<string | number |
null>> }` with one arm per catalogue type: `chart` → `series, t, v`; `table` → its own columns (cells
`{v, tone}` flattened to `v`); `logView` → `t, level, message, fields(JSON)`; `timeline` → `t, kind,
label, detail, correlated`; `geo` → `id, place, label, lat, lon, value, unit, tone`; `stat` → one row of
`value, unit, delta, trend, baseline`; `codeFinding` → `path, lineStart, lineEnd, permalink` plus one
row per snippet line. `toCsv(columns, rows)` quotes every field RFC-4180 style. Download uses a Blob
object URL on an `<a download>` created and clicked programmatically. The panel shows the first 500 rows
with a "showing 500 of N" line; the CSV has all rows.

**Rationale**: the catalogue is closed (`libs/widget-catalog/src/types.ts:8`), so an exhaustive switch
is checkable; an unknown type falls back to one row of `JSON.stringify(data)` rather than throwing.

## R10. Verification: a dedicated Playwright walkthrough with widget fixtures, both themes

**Decision**: `apps/web/test/e2e/widget-menu.e2e.ts`, copying `tour.e2e.ts`'s stub pattern
(`page.route('**/localhost:3001/**')`, `tour.e2e.ts:121-190`) but serving an `/events` fixture that
carries `incident.opened`, one full `agent.widget.requested → validated → executed` lifecycle for a
chart and a table, one `edge.widget` with two versions, and stubs for `POST widgets/data` (rendered with
provenance) and `GET widgets/:id/detail`. Screenshots in both themes (the tour already toggles
`data-theme`) at 1280×800 and 400×800: card at rest, open menu, docked panel, overlay fallback, hidden
control. Never `fullPage` on the war room (`tour.e2e.ts:249`).

**Rationale**: the tour's `/events` is `[]` so its war-room shot has no cards; FR-028 needs cards.
Stubbing at the network boundary keeps the run docker-free and deterministic.

## R11. What is deliberately NOT changed

- No `WidgetVM` field is removed; `window`, `pinned`, `versions`, `provenance` stay on the model and move
  from the face to the panel.
- `CardActions` keeps serving `ArtifactCard` (expand + open in new tab). Widgets stop using it; the
  menu holds Expand.
- The remediation footer and the `w-status` overlay are untouched.
- `agent-no-widget-mutation.spec.ts`, `protectedWidget.structural.test.ts`, the catalogue drift and docs
  snapshot tests: unchanged and expected green.
