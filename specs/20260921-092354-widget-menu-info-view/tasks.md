# Tasks: Canvas widget menu and info view

**Input**: Design documents from `specs/20260921-092354-widget-menu-info-view/`
**Prerequisites**: plan.md, spec.md, research.md (R1–R12 + senior review), data-model.md, contracts/widget-detail-api.md, contracts/ui-surfaces.md, quickstart.md
**Tests**: Included (constitution VII). Unit tests sit next to the code they test; the Playwright walkthrough is the visual verification FR-028 requires.
**Organization**: grouped by user story. All paths are repository-relative.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 … US4 from spec.md

## Phase 1: Setup

- [x] T001 Add `webBase?: () => string | undefined` to `WarRoomHost` in `libs/warroom-ui/src/host.ts` (doc comment: why a getter, research R6); supply it from `apps/web/src/app/warroomUiHost.ts` (`() => window.location.origin`) and from the Edge panel's host configuration (`apps/edge/src/panel/ui/org-host.ts` / `App.tsx`, `() => status.config.webBase`)
- [x] T002 [P] Add `composerPrefill`/`prefillComposer(text)` and `jumpToSeq`/`jumpTo(seq)` (nonce pattern like `focusAttention`) to `libs/warroom-ui/src/warroom/state/warroomStore.ts`
- [x] T003 [P] Add `lastRender?` to `WidgetVM` in `libs/warroom-ui/src/widgets/types.ts` per data-model §2

## Phase 2: Foundational (blocks every story)

- [x] T004 [P] `libs/warroom-ui/src/ds/Menu.tsx`: `MenuButton` (`aria-haspopup="menu"`, `aria-expanded`, `aria-controls`) + `Menu` (`role="menu"`, roving `tabindex`, ArrowUp/Down wrap, Home/End, Escape → close + refocus trigger, Tab closes, outside `pointerdown` closes, Enter/Space activates and closes) + `MenuItem`/`MenuSeparator`; `.ds-menu` styles in `libs/warroom-ui/src/ds/ds.css` (resets font/case/letter-spacing, `position: absolute; right: 0; min-width: 200px; max-width: calc(100vw - 32px)`, tokens `--sf --hair --t1 --t3 --acdim`, light+dark); export from `libs/warroom-ui/src/ds/index.ts`
- [x] T005 [P] `libs/warroom-ui/src/ds/Menu.test.tsx`: opens on click/Enter/Space/ArrowDown with focus on first item; ArrowUp opens on last; wraps; Escape closes and focus returns to the trigger; outside pointerdown closes; activation calls the handler and closes
- [x] T006 [P] `libs/warroom-ui/src/ds/SidePanel.tsx` (`<aside role="complementary" aria-label>`, title row with close button, scrolling body, `onClose`, Escape) + `.ds-sidepanel` styles in `ds.css` (`flex: 0 0 380px; min-width: 0; border-left: 1px solid var(--hair); background: var(--sf)`) + `libs/warroom-ui/src/ds/useElementWidth.ts` (ResizeObserver hook returning the observed element's width, SSR/jsdom-safe); export both
- [x] T007 [P] `libs/warroom-ui/src/widgets/status.ts`: `statusOf(w, quarantined, now): { state: 'live'|'snapshot'|'stale'|'building'|'failed'|'flagged'|'no-data'; label: string; tone: Tone; pulse: boolean }` extracted from `statusBadge` in `WidgetCard.tsx:60-89` (same words, live → `success`+pulse, building → neutral+pulse, stale → warning, failed/flagged → danger, others neutral); `libs/warroom-ui/src/widgets/status.test.ts` covering all seven states and the quarantine-first rule
- [x] T008 [P] `libs/warroom-ui/src/widgets/flatten.ts`: `flattenWidgetData(type, data)` with the columns in research R9 (all seven types, unknown type → one JSON row) and `toCsv(columns, rows)` (RFC-4180 quoting, `\r\n`, BOM); `libs/warroom-ui/src/widgets/flatten.test.ts` with one fixture per type taken from `WIDGET_CATALOG[type].example`, plus a quoting case (comma, quote, newline)
- [x] T009 [P] `libs/warroom-ui/src/warroom/state/canvasHidden.ts`: `hiddenKey`, `loadHidden`, `saveHidden`, `pruneHidden(hidden, presentIds)`, `NEVER_HIDDEN = [STATUS_WIDGET_ID, REMEDIATION_WIDGET_ID]` filtered on load and save; `libs/warroom-ui/src/warroom/state/canvasHidden.test.ts` (round trip, prune, never-hidden, corrupt value); `libs/warroom-ui/src/warroom/hooks/useHiddenWidgets.ts` mirroring `useCanvasLayout` (`hidden: Set<string>`, `hide(id)`, `show(id)`, `showAll()`)
- [x] T010 `libs/warroom-ui/src/warroom/hooks/useLiveWidgets.ts`: `mergeLiveWidgets` keeps `live.provenance`, `live.window`, `live.connection` as `vm.lastRender`; add `refetchOne(id)` (ignores ids outside `ids`; `getWidgetsData` with `[id]`; `queryClient.setQueryData` patch of `widgets[id]` keeping the batch's `fetchedAt`/`window`) and `fetchingIds: Set<string>`; extend `libs/warroom-ui/src/warroom/hooks/useLiveWidgets.merge.test.ts` for `lastRender` on rendered, no-data and failed results
- [x] T011 [P] `libs/contracts/src/dto/widget-detail.ts`: `WidgetDetailSchema` per contracts/widget-detail-api.md (no `sourceSeqs`), `WIDGET_ID_PARAM`; export from `libs/contracts/src/index.ts`; `libs/contracts/test/widget-detail.spec.ts` (example parses; unknown keys rejected at top level; `executor.kind` enum)
- [x] T012 [P] `apps/core-api/src/dashboards/widget-detail.ts`: pure `foldWidgetDetail(events, widgetId, executorKind): WidgetDetail | null` reading `agent.widget.requested/validated/executed/failed` (fields per data-model §1: `query` from `validated.build.scope` sources[0]/operations[0]/resources[0]/connectionId/query.*; `seqs`, `*At` from `occurredAt`, `firstRender` from `executed`, `failure` from the latest `failed`); `apps/core-api/src/dashboards/widget-detail.spec.ts` with a full lifecycle, a failed build, a status widget (no validated event → `query`/`moduleId` absent), and an unknown id → null
- [x] T013 `DashboardsService.getWidgetDetail(slug, incidentId, widgetId, executorKind)` in `apps/core-api/src/dashboards/dashboards.service.ts` (tenant via `resolveTenantId`, `getTimelineByTenant(tenantId, incidentId, undefined, DETAIL_EVENT_TYPES)`, `NotFoundException` on null); inject `AppConfigService` for `widgetExecutor.executor`; `GET widgets/:widgetId/detail` on `apps/core-api/src/dashboards/dashboards.controller.ts` validating `widgetId` against `WIDGET_ID_PARAM` (400); a controller/service unit case in `apps/core-api/src/dashboards/dashboards.service.spec.ts` (404 path, happy path with a stubbed timeline)
- [x] T014 [P] `getWidgetDetail(slug, incident, widgetId)` in `libs/warroom-ui/src/api/warroom.ts` via `fetchJson`; `libs/warroom-ui/src/warroom/hooks/useWidgetDetail.ts` (`useQuery`, key `['widget-detail', slug, incident, widgetId, moduleId]`, `staleTime` 5 min, `enabled` only for widgets with `moduleId`)

**Checkpoint**: foundations compile, unit tests green, no visible change yet.

## Phase 3: US1 — A quiet card face with one menu (P1) 🎯 MVP

**Goal**: title, body, one dot, ⋯; every prior action reachable from the menu.
**Independent test**: quickstart steps 1–3; `WidgetCard` tests; Playwright "card at rest" + "menu open".

- [x] T015 [US1] `libs/warroom-ui/src/widgets/WidgetMenu.tsx`: builds the item list per contracts/ui-surfaces.md from props `{ widget, canRefresh, onInfo, onRefresh, onExpand, pin?: {pinned, onPin, onUnpin}, onCopyLink?, onAsk, canHide, onHide }` using `ds/Menu`; sets `data-widget-menu` on the trigger for tests
- [x] T016 [US1] `libs/warroom-ui/src/widgets/WidgetCard.tsx`: head = optional handle (`.wg-handle`), `.wg-title`, `.wg-dot` button (`aria-label`/`title` = `statusOf().label`, wraps `StatusDot`), then the `menu` slot (new prop `menu?: React.ReactNode`); remove the window chip, `SourceBadge`, pinned chip, text badge, refresh button, `wg-versions` details and provenance line from the face; keep `footer` and `chrome.grip`; keep `actions` prop only for callers that still pass it (artifacts do not use this component)
- [x] T017 [US1] CSS in `libs/warroom-ui/src/widgets/widgets.css`: `.wg-handle { opacity: 0 }` with `.wg-card:hover .wg-handle, .wg-card:focus-within .wg-handle { opacity: 1 }` (and `@media (prefers-reduced-motion)` no transition); `.wg-dot` 20px hit area, `margin-left: auto`; `.wg-menu` trigger style; `.wg-card--menu-open { z-index: 5 }`
- [x] T018 [US1] Rewrite the three face assertions in `libs/warroom-ui/src/widgets/WidgetCardBadge.test.tsx` (`>failed<` → dot `aria-label` contains `failed`; `last 15 min` → no longer on the face, asserted absent; `wg-refresh` → asserted absent) and add: head contains exactly title + dot + menu trigger; handle present but visually hidden class; menu holds Refresh only when `moduleId`
- [x] T019 [US1] `libs/warroom-ui/src/warroom/CanvasPanel.tsx`: replace `CardActions` on widget items with `<WidgetMenu>` (Expand opens the same `ds/Modal` with `WidgetBody`, moved into a small `useExpand` state in CanvasPanel; pin/unpin handlers from `pinAction` become menu props); `ArtifactCard` keeps `CardActions`; new props `onRefreshOne?`, `fetchingIds?`; per-card `fetching = fetchingIds?.has(id) || (fetching && moduleId)`
- [x] T020 [US1] Wire `apps/web/src/pages/WarRoomPage.tsx` and `apps/edge/src/panel/ui/pages/IncidentPage.tsx` to pass `onRefreshOne={liveWidgets.refetchOne}` and `fetchingIds={liveWidgets.fetchingIds}` (the toolbar keeps `onRefresh={liveWidgets.refetch}`)

**Checkpoint**: the card is quiet; menu holds Info (no-op yet), Refresh, Expand, Pin; typecheck + `pnpm nx test warroom-ui` green.

## Phase 4: US2 — The info view (P1)

**Goal**: everything known about a widget, one click away, without covering the canvas.
**Independent test**: quickstart steps 4–6; Playwright "panel docked" + "overlay".

- [x] T021 [P] [US2] `libs/warroom-ui/src/widgets/WidgetInfoPanel.tsx`: `WidgetInfoBody({ widget, detail, detailState: 'loading'|'ok'|'unavailable'|'n/a', quarantinedSeqs, onJumpToSeq, catalogPurpose })` rendering sections 1–7 per contracts/ui-surfaces.md (omit sections with nothing; Query and Build show "Build details are not available for this widget." when `unavailable`; step via `stepForWindow`; Copy as JSON via clipboard; Data table via `flattenWidgetData` capped at 500 rows with count; Download CSV via Blob + `<a download>`; Versions reuse `.wg-version` markup with `body()` from WidgetCard exported as `WidgetBody`); styles `.wg-info-*` in `widgets.css` using tokens, both themes
- [x] T022 [P] [US2] `libs/warroom-ui/src/widgets/WidgetInfoPanel.test.tsx`: agent widget with detail → all seven sections; edge widget → no Query/Build, has Versions and creator attribution; `unavailable` → the explanatory line, other sections present; Copy as JSON writes `detail.query`; CSV rows equal table rows; seq in `quarantinedSeqs` renders as text with "quarantined"
- [x] T023 [US2] `libs/warroom-ui/src/warroom/CanvasPanel.tsx`: info state `{ widgetId, returnFocus }`; wrap wall + panel in `.wr-canvas-split`; `useElementWidth` on the `.wr-canvas` main; docked (`≥ 960`) renders `ds/SidePanel` with `WidgetInfoBody`, else `ds/Modal`; Info on another card switches `widgetId`; close returns focus; `useWidgetDetail` for the shown widget; CSS `.wr-canvas-split { flex: 1 1 auto; min-height: 0; display: flex }` and `.wr-canvas-split > .wr-wall-col { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column }` in `libs/warroom-ui/src/warroom/warroom.css`
- [x] T024 [US2] `libs/warroom-ui/src/warroom/ChatStream.tsx` consumes `jumpToSeq` from the store (scroll its `[data-seq="<seq>"]` row into view and clear), reusing its local `jumpTo`; the panel's seq buttons call `useWarroomStore.getState().jumpTo(seq)`
- [x] T025 [US2] `libs/warroom-ui/src/warroom/CanvasPanel.test.tsx` (new or extend `CanvasWall.test.tsx`'s harness): Info opens the panel with the widget's title; Info on a second card switches without unmounting the aside; Escape closes and focus returns to the trigger; below the width threshold the body renders inside `.ds-modal`

**Checkpoint**: quickstart 4–6 pass by hand; unit tests green.

## Phase 5: US3 — Refresh one widget (P2)

**Goal**: Refresh in the menu re-queries only that widget.
**Independent test**: quickstart step 7 (network tab: one POST, one id).

- [x] T026 [US3] Hook Refresh in `WidgetMenu` to `onRefreshOne(widget.id)`; hide the item when `!widget.moduleId`; per-card dim from `fetchingIds` (T019); assert in `useLiveWidgets.merge.test.ts` that a failed single result over last-good data yields `stale` with the error (FR-020)
- [x] T027 [US3] Toolbar status line in `libs/warroom-ui/src/warroom/CanvasToolbar.tsx` unchanged by a single refresh: unit case in a new `libs/warroom-ui/src/warroom/CanvasToolbar.test.tsx` that `fetchedAt` prop drives the label and a single-widget patch does not alter it (pure render test with two props)

## Phase 6: US4 — Link, ask, hide (P3)

**Goal**: point a colleague at a card, ask about a card, declutter privately.
**Independent test**: quickstart steps 8–11.

- [x] T028 [P] [US4] Copy link in `WidgetMenu`: `warRoomHost().webBase?.()` + `warRoomHost().href.warroom(slug, incident)` + `&widget=<id>` → `navigator.clipboard.writeText` with `execCommand` fallback; item hidden when `webBase` returns nothing; brief "Link copied" live-region text in the card
- [x] T029 [US4] `apps/web/src/pages/WarRoomPage.tsx`: capture `widget` from `window.location.search` in a `useState` initializer (before the mount-time URL rewrite at ~:171); once `events` has loaded, if the id is in the filtered `widgets` call `flashWidget(id)`, else set a `widgetNotice` ("Widget not found on this canvas") passed through `subNotice`; both happen once
- [x] T030 [P] [US4] Ask Beacon in `WidgetMenu`: if `roomCollapsed` call `toggleRoom()`, then `prefillComposer('about widget "<title>" [<id>]: ')`; `libs/warroom-ui/src/warroom/Composer.tsx` consumes `composerPrefill` on mount and on nonce change (ref of last consumed nonce), sets the draft, focuses the input, caret at end; test in `libs/warroom-ui/src/warroom/Composer.test.tsx` (mount-time consume, repeat nonce, no send)
- [x] T031 [US4] Hide: `WidgetMenu` shows Hide unless `NEVER_HIDDEN.includes(widget.id)`; `CanvasPanel` uses `useHiddenWidgets(slug, incident, scope)` to filter `items` (pruned against present ids each render) and passes `hidden`/`show`/`showAll` to the toolbar via a new `toolbarExtra` slot; `libs/warroom-ui/src/warroom/CanvasToolbar.tsx` renders a `hidden (n)` `MenuButton` (items "Show · <title>", separator, "Show all") when n > 0
- [x] T032 [US4] Tests: `CanvasPanel.test.tsx` cases for Hide removing the card and the toolbar count, Show restoring it, and `w-status`/`w-remediation` menus lacking Hide; a `WarRoomPage` unit case is not practical, so cover `?widget=` in the Playwright walkthrough (T034)

## Phase 7: Verification, docs, PR

- [x] T033 `pnpm nx run-many -t lint,typecheck --projects=warroom-ui,contracts,core-api,web,edge` and `pnpm nx run-many -t test --projects=warroom-ui,contracts,core-api` green; confirm `libs/contracts/test/agent-no-widget-mutation.spec.ts`, `libs/warroom-ui/src/warroom/protectedWidget.structural.test.ts`, `libs/widget-catalog/test/drift.spec.ts` and `docs-snapshot.spec.ts` are unchanged and green (SC-006)
- [x] T034 `apps/web/test/e2e/widget-menu.e2e.ts`: stub pattern from `tour.e2e.ts:121-190` with an `/events` fixture (`incident.opened` seq 0; chart + table full `agent.widget.*` lifecycles with `rationale`; `w-status` logView with `sourceSeqs`; one `edge.widget` with two versions), full `POST widgets/data` envelope, `GET widgets/:id/detail` from the contract example, theme via `localStorage.landfall.theme` in `addInitScript`; screenshots in both themes: `card-rest`, `menu-open` (1440×900, chat collapsed via `landfall.warroom.chatLayout`), `panel-docked` (1440×900), `panel-overlay` (1280×800, chat open), `hidden-control`, `narrow` (400×800 card + menu); also asserts `?widget=<id>` flashes the card and an unknown id shows the notice; never `fullPage`
- [ ] T035 Edge panel check per research "Senior design review": open the panel against the local stack (memory `edge-cdp-testing-recipe`), confirm Copy link produces a link, CSV download lands, Ask Beacon prefills; record in `verification.md`
- [x] T036 `specs/20260921-092354-widget-menu-info-view/verification.md`: screenshot list, the one-POST evidence for US3, the timeline seq count before/after link/ask/hide (SC-005), Edge notes from T035
- [x] T037 Docs: one paragraph + two screenshots (menu, info panel) on `apps/docs/src/pages/reference/Widgets.tsx` (images to `apps/docs/public/images/widgets/`); keep `libs/widget-catalog/test/docs-snapshot.spec.ts` green (the catalogue itself is unchanged)
- [x] T038 (PR #2262 open; squash-merge on green) Update `spec.md` status to `Planned` → `Implemented (PR #N)` on merge; PR to `dev` with the attribution trailer; squash-merge when verify is green (operator's standing CI-green directive for interactive PRs)

## Dependencies

- Phase 2 before any story. T010 before T019/T020/T026. T011 → T012 → T013 → T014 → T021.
- US1 (T015–T020) before US2 (needs the menu's Info item) and US3/US4 (menu items).
- US2, US3, US4 are independent of each other after US1.
- T034 after all stories; T036 after T034/T035; T038 last.

## Parallel examples

- Phase 2: T004, T006, T007, T008, T009, T011, T012 in parallel (seven files); T005 with T004's author.
- US2: T021/T022 in parallel with T023/T024.
- US4: T028 and T030 in parallel; T029 and T031 after.

## Implementation strategy

MVP = Phase 2 + US1: the quiet card with a working menu (Refresh still batch-refreshes until US3).
Then US2 (the reason for the feature), US3, US4, then verification. Every phase leaves `dev`-mergeable
code: no story removes a capability without offering it in the menu.
