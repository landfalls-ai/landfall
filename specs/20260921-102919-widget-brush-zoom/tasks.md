# Tasks: Brush to zoom and per-widget time windows

**Input**: `specs/20260921-102919-widget-brush-zoom/` (plan, spec, research R1–R14 + senior review, data-model, contracts)
**Tests**: included (constitution VII); pure helpers for everything pointer-driven, since warroom-ui has no jsdom.

## Phase 1: Setup

- [x] T001 [P] `libs/contracts/src/dto/dashboards.ts`: `windows: z.record(z.string(), TimeWindowSchema).optional()` on `WidgetsDataSchema`; `libs/contracts/test/widgets-data-windows.spec.ts` (accepts a map, rejects an unknown key shape, strict top level)
- [x] T002 [P] `libs/warroom-ui/src/widgets/types.ts` `+ override?: { from; to }`; `libs/warroom-ui/src/warroom/state/warroomStore.ts` `+ hoverMs`, `setHoverMs`
- [x] T003 [P] `libs/warroom-ui/src/index.ts` re-exports `parseWindow`, `stepForWindow` from `@landfall/widget-catalog` (Edge has no direct dependency, R14)

## Phase 2: Foundational

- [x] T004 [P] `libs/warroom-ui/src/widgets/viz/brush.ts`: `orderRange`, `clampRange(range, axis, now)`, `meetsBrushRule(px, ms)` (≥6px, ≥30s), `keyboardStep(ticks, currentMs, dir)`, `rangeChipLabel(from, to, now)` (local; date prefix when not today); `brush.test.ts`
- [x] T005 [P] `libs/warroom-ui/src/warroom/state/canvasOverrides.ts` (`overridesKey`, `loadOverrides` drops entries `parseWindow` rejects, `saveOverrides`, `pruneOverrides` never against `[]`, `withOverride`, `withoutOverride`, `overrideKeyFor(w) = from..to`); `canvasOverrides.test.ts`; `libs/warroom-ui/src/warroom/hooks/useWindowOverrides.ts` (`{ overrides, set(id, w), clear(id) }`, mirrors `useHiddenWidgets`)
- [x] T006 [P] `libs/warroom-ui/src/widgets/status.ts`: state `zoomed` before `live` (label `zoomed · <local from> → <local to>[ · updated Ns ago]`, tone `accent`, no pulse); `status.test.ts` cases (zoomed live; zoomed but stale keeps stale; zoomed no-data keeps no-data)
- [x] T007 `libs/warroom-ui/src/warroom/hooks/useLiveWidgets.ts`: `overrides` param held in a ref read by `queryFn` (sends `windows` restricted to `ids`; NOT in the query key); `MergeOptions.overrides`; `mergeLiveWidgets` stamps `vm.override` and labels `vm.window` from `parseWindow(override).label`; `lastGood` write + read keyed per widget (`overrideKeyFor` or canvas `windowKey`); `refetchOne(id)` sends `windows` when overridden and drops superseded responses (per-widget sequence token); `useLiveWidgets.merge.test.ts` cases (override stamped, last-good isolated per key, label)
- [x] T008 [P] `apps/core-api/src/dashboards/dashboards.service.ts` `getWidgetsData(…, window?, windows?)`: reject keys ∉ `widgetIds` (400 naming the id) before resolving; resolve each with `resolveWindow` (400 `window for <id> rejected: …`); pass the per-widget `ResolvedWindow` to `resolveOne`; controller passes `body.windows`; `dashboards.service.spec.ts` cases (bounds differ per widget in the mocked `renderWidgetWith`; bad key; bad window; response `window` per widget)
- [x] T009 [P] `apps/core-api/src/dashboards/live-resource-catalog.ts`: `Period: stepSecondsFor({fromMs, toMs}, 60)` at both mapped sites (research R9); `live-resource-catalog.spec.ts` cases (3h → 60, 17min → 60 floor, 24h → larger)
- [x] T010 [P] `libs/warroom-ui/src/api/warroom.ts` `getWidgetsData(…, window?, windows?)`

## Phase 3: US1 — Drag to zoom one widget (P1) 🎯 MVP

- [x] T011 [US1] `libs/warroom-ui/src/widgets/viz/TimeSeriesChart.tsx`: props `onBrush`, `onZoomOut`, `hiddenSeries`, `sharedHoverMs`, `onHoverChange`; `drawable` as `{s, idx}` pairs (colour by `idx`, hidden filtered after pairing, y-domain from visible, gradient/now-dot follow first visible); pointer capture brush (`e.button === 0`, `preventDefault`, rect + `HH:MM → HH:MM` label, tooltip suppressed while selecting, release → `clampRange` + `meetsBrushRule` → `onBrush`); `<svg tabIndex=0 role="group" aria-label data-brushable>`; keyboard (Arrow, Shift+Arrow, Enter, Escape); rAF-coalesced `onHoverChange`; CSS `.wg-brush`, `.wg-brush-label`, `.wg-crosshair--kb`, `.wg-tschart { user-select: none } svg { touch-action: none }` in `widgets.css`
- [x] T012 [P] [US1] `libs/warroom-ui/src/widgets/viz/TimeSeriesChart.test.tsx`: static markup has `data-brushable="true"` only with a time axis AND `onBrush`; hidden series absent from paths but the remaining stroke colour unchanged; `role="group"` + aria-label present
- [x] T013 [US1] `libs/warroom-ui/src/widgets/registry.ts` `WidgetBodyProps` `+ onBrush?, onZoomOut?, sharedHoverMs?, onHoverChange?`; `bodies.tsx` `ChartBody` passes them; `TimelineBody` brush (rows with a real time get `data-t`, band selection with pointer capture on the list, `[min,max]`, list `tabIndex=0` + roving row, Shift+Up/Down, Enter) + `.wg-timeline-row--sel`
- [x] T014 [US1] `libs/warroom-ui/src/widgets/WidgetCard.tsx`: `.wg-range` chip + `.wg-range-back` when `widget.override`; root `onKeyDown` Escape → `onZoomOut`; `body()` gets `onBrush/onZoomOut/sharedHoverMs/onHoverChange` and `sliding={live && !override}`; CSS; `WidgetCardBadge.test.tsx` zoomed face case (+ `wg-range` absent in the quiet-face list)
- [x] T015 [US1] `libs/warroom-ui/src/widgets/WidgetMenu.tsx`: `Zoom out` and `Apply this range to canvas` after Info when `widget.override`; props `onZoomOut`, `onApplyRange`
- [x] T016 [US1] `libs/warroom-ui/src/warroom/CanvasPanel.tsx`: props `overrides`, `onBrush(id, range)`, `onZoomOut(id)`, `onApplyRange(id)`; `onBrush` passed only when `w.moduleId`; shared hover via store (`setHoverMs`, `hoverMs`)
- [x] T017 [US1] `apps/web/src/pages/WarRoomPage.tsx` + `apps/edge/src/panel/ui/pages/IncidentPage.tsx`: `useWindowOverrides(slug, incident, scope, presentIds)`; pass `overrides` to `useLiveWidgets` and `CanvasPanel`; `onBrush` = set + `refetchOne`; `onZoomOut` = clear + `refetchOne`

## Phase 4: US2 — Apply to canvas (P1)

- [x] T018 [US2] Pages: `onApplyRange(id)` = `canvasView.setWindow(override)` then `overrides.clear(id)` (one render; `useLiveWidgets` re-queries on the new canvas window key)
- [x] T019 [US2] `libs/warroom-ui/src/warroom/CanvasToolbar.tsx`: effect resets `from`/`to` inputs from `view.window` when it changes and not editing (research R13); `CanvasToolbar.test.tsx` (static render with a custom window shows the inputs pre-filled)

## Phase 5: US3 — Legend toggle and shared hover (P2)

- [x] T020 [US3] `bodies.tsx` `ChartBody`: legend entries as `<button aria-pressed>`; `hidden` state; click / shift-click / restore rules; `.wg-legend-item--off`; pass `hiddenSeries`; a unit case in `viz.test.tsx` or a new `ChartBody.test.tsx` (static: `aria-pressed` on entries, hidden entry class)
- [x] T021 [US3] Shared hover end to end: owning chart publishes rAF-coalesced; non-owning charts render crosshair + tooltip from `sharedHoverMs` when inside `[x0, x1]`; leaving clears

## Phase 6: US4 — Links carry the range (P3)

- [x] T022 [US4] `WidgetMenu.widgetLink(slug, incident, id, range?)` appends `&from&to`; `WidgetMenu.test.tsx` case
- [x] T023 [US4] `WarRoomPage.tsx`: `from`/`to` in the same initializer as `widget`; after events load, `parseWindow` ok → `overrides.set(id, w)` + flash, else notice `Linked range rejected: <reason>`

## Phase 7: Verification, docs, PR

- [x] T024 typecheck (warroom-ui, contracts, web, edge, core-api) + unit suites green; existing guards unchanged
- [x] T025 `apps/web/test/e2e/widget-brush.e2e.ts`: phase-1 stub pattern; `widgets/data` stub reads `body.windows[id]` and returns points spaced by the server's step rule; tests: pointer brush → one POST with one id + `windows`, chip + back, zoomed dot label, other cards not re-fetched; Escape / back / menu Zoom out; canvas window change keeps the override; Apply → toolbar custom inputs + one batched POST; keyboard zoom (Tab, Right×3, Shift+Right×3, Enter); legend click/shift-click/restore with colour check; shared crosshair on the second chart; Copy link with range → new tab zoomed; invalid range link → notice; screenshots both themes (selection in progress via `page.mouse` mid-drag, zoomed card, applied toolbar, legend off, shared crosshair)
- [x] T026 `verification.md`; docs paragraph + screenshots on `apps/docs/src/pages/reference/Widgets.tsx`
- [x] T027 (PR #2263 open; squash-merge on green) PR to `dev`; spec status; squash-merge on green

## Dependencies

Phase 2 before Phase 3; T007 before T016/T017; T011 before T013/T014; US2 after US1; US3 needs T011; US4 after T017.

## Parallel examples

Phase 2: T004, T005, T006, T008, T009, T010 in parallel. Phase 3: T012 with T011's author; T015 with T014.
