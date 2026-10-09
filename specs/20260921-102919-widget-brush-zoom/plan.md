# Implementation Plan: Brush to zoom and per-widget time windows

**Branch**: `20260921-102919-widget-brush-zoom` | **Date**: 2026-09-21 | **Spec**: [spec.md](spec.md)
**Input**: `specs/20260921-102919-widget-brush-zoom/spec.md`

## Summary

Drag (or Shift+Arrow) on a chart or timeline selects a time span that becomes that widget's own
window; the batched data request gains an optional per-widget `windows` map so one cycle still makes
one request; the card shows the range with a back control and a `zoomed` state; "Apply this range to
canvas" promotes it to the toolbar window; legend entries toggle series; a shared hover draws the
crosshair on every chart; Copy link carries the range. Viewer-local, no timeline writes, no contract
change beyond the optional request field.

## Technical Context

**Language/Version**: TypeScript 5, React 18, NestJS 10, Node 20
**Primary Dependencies**: none new (hand-rolled SVG chart, TanStack Query, zustand, zod)
**Storage**: per-viewer overrides in `localStorage` beside the canvas view key
**Testing**: Jest (warroom-ui string-rendered, contracts, core-api unit), Playwright (stubbed API)
**Target Platform**: web app and the Edge panel (shared `@landfall/warroom-ui`), light/dark, ≥ 400px
**Project Type**: monorepo web app + NestJS API
**Performance Goals**: brush feedback within a frame; a zoom issues one request for one widget
**Constraints**: no jsdom in warroom-ui tests (pure helpers for the brush math); never prune viewer
state against an empty canvas; the chart must keep rendering to static markup with no pointer state
**Scale/Scope**: ≤ 40 live widgets; overrides ≤ 40 entries per request

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new dependency; research R1 records why d3-brush was not adopted (the chart is hand-rolled by design, canvas v3 R1; the pointer→time mapping already exists at `TimeSeriesChart.tsx:135-139`). |
| II. Security & tenant isolation | PASS | No new route. `windows` is validated by the existing `TimeWindowSchema` and `parseWindow` (7-day cap, no future) and by a key ⊆ `widgetIds` check in `DashboardsService`; the per-tenant cache key already includes the bounds (`dashboards.service.ts:249`). Overrides never leave the browser. |
| III. Stateless & N-up safe | PASS | No background work; the server resolves each window per request. |
| IV. Event-sourced truth & provenance | PASS | No event written (SC-003). The response's per-widget `window` is what the card labels itself from, so the shown range is the rendered range. |
| V. Suggest only, one approval | PASS | Read-only feature. |
| VI. Monorepo & NestJS | PASS | `libs/warroom-ui`, `libs/contracts`, `apps/core-api`, `apps/web`, `apps/edge`. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/`; pure-helper unit tests (brush math, keyboard steps, overrides state, status, merge keys, schema, service); Playwright walkthrough in both themes (research R10). |

**Integration Definition of Done**: not applicable.

**Post-design re-check (after Phase 1)**: unchanged.

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-21 against `03f46580`, 25 findings, 6 must-fix, all folded into research (R5, R7, R9, R12–R14), spec and contracts; record in `research.md` ("Senior design review").

## Project Structure

### Documentation (this feature)

```text
specs/20260921-102919-widget-brush-zoom/
├── plan.md  research.md  data-model.md  quickstart.md
├── contracts/widget-data-windows.md  contracts/ui-surfaces.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
libs/contracts/src/dto/dashboards.ts                 +windows on WidgetsDataSchema
libs/contracts/test/widgets-data-windows.spec.ts     NEW
apps/core-api/src/dashboards/dashboards.service.ts   getWidgetsData: per-widget resolved windows; key ⊆ ids check
apps/core-api/src/dashboards/dashboards.service.spec.ts  +windows cases
apps/core-api/src/dashboards/dashboards.controller.ts    pass body.windows

libs/warroom-ui/src/widgets/viz/brush.ts             NEW  pure: selectionFromPointer, meetsBrushRule, clampRange, keyboardStep
libs/warroom-ui/src/widgets/viz/brush.test.ts        NEW
libs/warroom-ui/src/widgets/viz/TimeSeriesChart.tsx  brush rect, pointer capture, keyboard, hiddenSeries, shared hover
libs/warroom-ui/src/widgets/viz/TimeSeriesChart.test.tsx  NEW (static markup: data-brushable, aria, hidden series filtered)
libs/warroom-ui/src/widgets/bodies.tsx               ChartBody legend buttons + hidden state + hover wiring; TimelineBody brush
libs/warroom-ui/src/widgets/registry.ts              WidgetBodyProps + onBrush/onZoomOut/sharedHoverMs/onHoverChange
libs/warroom-ui/src/widgets/status.ts                +zoomed state
libs/warroom-ui/src/widgets/status.test.ts           +zoomed cases
libs/warroom-ui/src/widgets/types.ts                 +WidgetVM.override
libs/warroom-ui/src/widgets/WidgetCard.tsx           range chip + back; Escape; body props pass-through
libs/warroom-ui/src/widgets/WidgetCardBadge.test.tsx +zoomed face case
libs/warroom-ui/src/widgets/WidgetMenu.tsx           Zoom out, Apply to canvas; link with range
libs/warroom-ui/src/widgets/WidgetMenu.test.tsx      +widgetLink with range
libs/warroom-ui/src/widgets/widgets.css              .wg-brush, .wg-brush-label, .wg-crosshair--kb, .wg-range*, legend off, timeline sel
libs/warroom-ui/src/warroom/state/canvasOverrides.ts       NEW
libs/warroom-ui/src/warroom/state/canvasOverrides.test.ts  NEW
libs/warroom-ui/src/warroom/hooks/useWindowOverrides.ts    NEW
libs/warroom-ui/src/warroom/hooks/useLiveWidgets.ts        overrides ref → windows (NOT in the query key); per-widget lastGood key; vm.override + label; refetchOne with windows + sequence token
apps/core-api/src/dashboards/live-resource-catalog.ts      Period from stepSecondsFor(bounds, 60) (research R9)
apps/core-api/src/dashboards/live-resource-catalog.spec.ts +period cases
libs/warroom-ui/src/warroom/CanvasToolbar.tsx              custom inputs follow view.window (research R13)
libs/warroom-ui/src/warroom/CanvasToolbar.test.tsx         NEW
libs/warroom-ui/src/warroom/hooks/useLiveWidgets.merge.test.ts  +override cases
libs/warroom-ui/src/warroom/state/warroomStore.ts          +hoverMs
libs/warroom-ui/src/warroom/CanvasPanel.tsx                overrides/onBrush/onZoomOut/onApplyRange wiring
libs/warroom-ui/src/api/warroom.ts                         getWidgetsData(…, windows?)
libs/warroom-ui/src/index.ts                               exports

apps/web/src/pages/WarRoomPage.tsx                   useWindowOverrides; from/to in the link initializer; apply-to-canvas
apps/edge/src/panel/ui/pages/IncidentPage.tsx        same wiring
apps/web/test/e2e/widget-brush.e2e.ts                NEW
apps/docs/src/pages/reference/Widgets.tsx            paragraph + screenshot (zoom, apply, legend, shared hover)
```

**Structure Decision**: as phase 1: all UI in `libs/warroom-ui` so both hosts get it; the page owns the
overrides hook because the request and the chrome both need it (research R4).

## Phases

A foundations: contract + service, brush math, overrides state, status/merge changes.
B US1 chart + timeline brush, card chrome, menu, wiring in both pages.
C US2 apply to canvas. D US3 legend + shared hover. E US4 links.
F verification, docs, PR.

## Complexity Tracking

None.
