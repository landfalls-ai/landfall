# Research: Brush to zoom and per-widget time windows

Checked against `dev` at `2cc1f84d` (phase 1 merged). File:line citations are to that tree.

## R1. The brush lives in `TimeSeriesChart`, on the existing pointer mapping

**Decision**: `TimeSeriesChart` (`libs/warroom-ui/src/widgets/viz/TimeSeriesChart.tsx`) gains
`onBrush?(range: {fromMs, toMs})`, `hiddenSeries?: ReadonlySet<string>`, `sharedHoverMs?: number | null`
and `onHoverChange?(ms | null)`. `onPointerDown` captures the pointer and records `t0` from the same
`x → t` mapping `onMove` already uses (`:135-139`); `onPointerMove` draws a `<rect>` between `t0` and
the current `t` (only while a button is down); `onPointerUp` releases and calls `onBrush` when
`|x1 - x0| ≥ 6px` and `|t1 - t0| ≥ 30s`, else does nothing (the hover tooltip is untouched). The plot
`<svg>` becomes focusable (`tabIndex=0`, `role="application"`, `aria-label` explains the keys):
Left/Right move a keyboard crosshair by one x-tick step, Shift+Left/Right extend a selection from it,
Enter applies, Escape clears the selection (or calls `onZoomOut` when there is none).

**Rationale**: the mapping is already there and correct for both the time axis and the window
(`x0/x1` from `window` when given, `:100-113`); pointer capture keeps a drag that leaves the SVG
alive. The index-axis case (`timeAxis === false`) disables brushing and shared hover (spec edge case).
dnd-kit's reorder starts only from the handle (`CanvasWall.tsx:135-143`, `activationConstraint:
distance 6`), so a drag on the plot cannot start a card drag.

**Alternatives considered**: d3-brush (needs d3-selection; the chart is hand-rolled by design, canvas
v3 R1); a separate transparent overlay element (adds a second coordinate mapping to keep in sync).

## R2. Timeline brush: rows carry their times

**Decision**: `TimelineBody` rows get `data-t="<ms>"`; a pointer drag across the list (pointer capture
on the container) selects `[min(t), max(t)]` of the rows under the start and end points, drawn as a
highlighted band of rows; the same ≥30s rule applies. Keyboard: rows are focusable, Shift+Up/Down
extends, Enter applies.

## R3. Per-widget windows ride the batched request as an optional map

**Decision**: `WidgetsDataSchema` (`libs/contracts/src/dto/dashboards.ts:29-34`) gains
`windows: z.record(z.string(), TimeWindowSchema).optional()` (keys must be in `widgetIds`, checked
in the service; at most `MAX_BATCH_WIDGETS` keys). `DashboardsService.getWidgetsData`
(`dashboards.service.ts:167-204`) resolves each entry with the same `resolveWindow` (a bad one is a
400 naming the widget, like the batch window today) and passes the per-widget `ResolvedWindow` into
`resolveOne`, which already takes a `ResolvedWindow` parameter and builds `bounds` from it
(`:213-223`); the per-tenant cache key already includes `fromMs/toMs` (`:249`). The response's
`widgets[id].window` already carries the rendered window (`:266`), so the client can label the card
from the response. `GET widgets/:id/data` is unchanged.

**Rationale**: one request per cycle stays true (FR-004, SC-001 for the batch); `refetchOne`
(phase 1) sends `[id]` with that widget's own window, so a zoom is one request naming one widget.

**Alternatives considered**: grouping widgets by window client-side into N requests (N pollers again,
what v3 removed); a per-widget `GET` for overrides (breaks the one-cycle model and the shared cache).

## R4. Overrides are viewer state beside the canvas view

**Decision**: `libs/warroom-ui/src/warroom/state/canvasOverrides.ts`, key
`landfall.warroom.canvasOverrides.<slug>.<incident>.<scope>`, value `{ v: 1, windows: Record<widgetId,
{from, to}> }`, with `loadOverrides/saveOverrides/pruneOverrides(presentIds)/withOverride/
withoutOverride`, same empty-canvas rule as the hidden set (never prune against `[]`). Hook
`useWindowOverrides(slug, incident, scope, presentIds)`. It lives in the PAGE (web `WarRoomPage`, Edge
`IncidentPage`) because both `useLiveWidgets` (the request) and `CanvasPanel` (the chrome) need it,
exactly like `useCanvasView` today (`WarRoomPage.tsx:250-252`).

**Rationale**: FR-008 and the precedent of `canvasLayout.ts`, `canvasView.ts`, `canvasHidden.ts`.

## R5. Freshness and cache keys under an override (revised after design review, findings 2, 3, 8, 11, 14)

**Decision**: `useLiveWidgets` takes `overrides?: Record<string, {from, to}>` and holds them in a
**ref read by `queryFn`**, NOT in the query key: a brush must not re-fetch the whole canvas
(SC-001). The next live cycle carries `windows` for every overridden id in the batch; the brush itself
calls `refetchOne(id)`, which sends `[id]` with `windows: { [id]: override }` (or none after zoom out)
and patches the batch cache as phase 1 does. `refetchOne` gets a per-widget sequence token so a
stale response from an earlier brush is dropped (spec edge case "superseded, never merged").
`mergeLiveWidgets` receives `opts.overrides` (a new `MergeOptions` field) and stamps `vm.override`.
The `lastGood` write effect keys each rendered result per widget: `widgetId|from..to` when that id is
overridden, else `widgetId|<canvas windowKey>`; the same `from..to` format `windowKeyFor` uses for a
custom canvas window, so after Apply the entry carries over by string equality (finding 22). The
merge reads with the same per-widget key. An overridden widget's `vm.window.label` comes from
`parseWindow(override).label`, never the batch label (finding 8). `statusOf` gains state `zoomed`
(label `zoomed · 14:02 → 14:19 · updated 12s ago`, tone `accent`, no pulse) inserted before `live`
(flagged/building/failed/stale/no-data keep precedence). `WidgetCard.body()` passes
`sliding={refresh === 'live' && !override}` (finding 14). Recorded, not fixed: with Live on, a zoomed
widget is re-read every cycle for a range that cannot change (the 5s cache does not span a 15s cycle);
acceptable for now, a later item may skip overridden ids after a successful render.

## R6. Card chrome and menu

**Decision**: `WidgetCard` head gains, between the title and the dot, a `.wg-range` chip
(`14:02 → 14:19`, with the date prefix when not today) and a `.wg-range-back` button (`⟲`, aria-label
"Zoom out") when `widget.override` is set; `onZoomOut` and `onApplyRange` props; the card root gets
`onKeyDown` for Escape (bubbling from the plot or the head) calling `onZoomOut`. `WidgetMenu` gains
"Zoom out" and "Apply this range to canvas" items, first after Info, only while overridden.
`CanvasPanel` gains `overrides`, `onBrush(id, range)`, `onZoomOut(id)`, `onApplyRange(id)` and
`onSetCanvasWindow({from,to})` props; the page wires `onSetCanvasWindow` to `canvasView.setWindow` and
`onApplyRange` = set canvas window to the override then clear it (FR-010).

**Rationale**: phase 1 removed the window chip from the resting face; the range chip is shown ONLY
while zoomed, so the face stays quiet in the common case. The ⋯ menu is the established place for
actions.

## R7. Legend toggle and shared hover

**Decision**: `ChartBody` keeps `hidden: Set<label>` in component state; a legend entry is a
`<button aria-pressed>`; click toggles; shift-click sets `hidden = all − {label}`; a plain click on
the only visible series clears `hidden`. **Colours stay by original index** (finding 4): the chart
builds `drawable` as `{ s, idx }` pairs (original index), filters hidden by label AFTER pairing, colours
by `idx`, and computes the y-domain from the visible subset; the gradient area and the now-dot follow
the first VISIBLE series. (This also fixes a latent shift when a series is dropped for empty/NaN
points.) Shared hover: `warroomStore` gains `hoverMs: number | null` and `setHoverMs`; the owning chart
publishes at most once per animation frame (rAF-coalesced, finding 10) and draws from its own local
hover; other charts draw only the crosshair/tooltip from `sharedHoverMs` with paths memoised on
`series`/`width`; a chart whose `[x0, x1]` excludes `hoverMs` shows nothing. During a drag the
tooltip is suppressed and text selection prevented (`preventDefault` on primary-button pointerdown,
`user-select: none` on `.wg-tschart`, finding 13).

**Rationale**: the legend is inert spans today (`bodies.tsx:64-71`); the store already carries
per-viewer transient UI state (`flashWidgetId`, `jumpToSeq`).

## R8. Links with a range

**Decision**: `widgetLink(slug, incident, id, range?)` appends `&from=<iso>&to=<iso>` when the widget
is overridden; `WarRoomPage` reads `from`/`to` next to `widget` in the same `useState` initializer
(phase 1, before the mount-time URL rewrite); after events load and the widget is present it sets the
override through `useWindowOverrides` when `parseWindow` accepts it, else sets the transient notice
with the parse error. Edge: same fields, same host getter.

## R9. Step and resolution (rewritten after design review, finding 1)

The claim that `stepForWindow` runs server-side was false: its only caller is the info panel's
display line (`WidgetInfoPanel.tsx:120`). The server's step is `stepSecondsFor(bounds, minStep)`
(`libs/signals/src/model/window.ts:57-62`) applied by `applyWindow` (`:97-104`), and only on the
**generic route** of `SignalsDataProxy.fetch` (`libs/dashboard-engine/src/proxy/signals-data-proxy.ts:
49`, `mapped?.params ?? applyWindow(...)`), only for operations whose window descriptor declares a
`step` field (CloudWatch `getMetricStatistics` does, `cloudwatch.plugin.ts:134`; `getMetricData` does
not, `:135`), and only when the module did not pin one. On the **mapped route** (every catalogued
CloudWatch metric, including the demo's `cloudfront/5xxErrorRateByRegion`),
`apps/core-api/src/dashboards/live-resource-catalog.ts:73` and `:92` hardcode `Period: 60`, so a
3h → 17min zoom would return 17 points, fewer than before.

**Decision**: (a) `buildLiveResourceResolver` computes `Period: stepSecondsFor({fromMs, toMs}, 60)`
(CloudWatch's minimum) at both sites, with a unit case; (b) the info panel's Step line shows the
step the server used, derived from the response's series spacing, not a client guess; (c) SC-002 is
verified against a stub that mirrors `stepSecondsFor`, and the walkthrough names the route; (d)
recorded assumption: generated modules pass no step of their own today (no `Period`/`step` in
`libs/diagnosis-agent/src/codegen.mjs` or the template generator), so the span rule wins on the
generic route; a source whose operation has no step descriptor keeps its native resolution and the
zoom still narrows the axis honestly.

## R10. Verification

`apps/web/test/e2e/widget-brush.e2e.ts` on the phase-1 stub pattern; the `widgets/data` stub reads
`body.windows[id]` and returns a series whose point count follows `stepForWindow` for that span.
Screenshots (both themes): selection in progress (pointer down + move, before up), the zoomed card
with chip and back, the toolbar after Apply, a legend entry off, the shared crosshair on a second
chart. Keyboard zoom asserted (SC-004). Copy link with a range asserted (SC-005).

## R12. Brushing is gated to query-backed widgets (finding 6)

`refetchOne` ignores ids outside the cycle and the cycle is `projected.filter(w => w.moduleId)`;
pinned edge widgets and older stream widgets have no module and nothing could fetch a narrower range
for them. `CanvasPanel` passes `onBrush` only when `w.moduleId` (as phase 1 gates Refresh); the chart
renders `data-brushable="false"` and no selection for them. A client-side axis zoom for data-only
charts is a later item.

## R13. Toolbar after a programmatic custom window (finding 5)

`CanvasToolbar` seeds its custom inputs once from `view.window` in a `useState` initializer
(`CanvasToolbar.tsx:34-35`), so after Apply the inputs would show stale text. Add an effect that
resets `from`/`to` from `view.window` whenever it changes while not editing, with a unit case.

## R14. Clamp, timeline rows, timezone, Edge (findings 7, 9, 12, 15)

- Clamp (FR-003): `from = max(from, x0)`, `to = min(to, x1, now)`; under 30s → ignore; `parseWindow`
  stays as a belt-and-braces check that a gesture should never trip (the toolbar refuses rather than
  clamps; the link path is where a bad range can arrive, and there the notice is right).
- Timeline rows: `t` may be a bare index (`widget-plan.ts:106-111`) and the list follows provider
  order; reuse `parseT`'s bare-integer guard for `data-t`, rows without a real time are not
  brushable, the band is `[min, max]` over the selected rows, and the LIST is the focus target with a
  roving row (never fifty tab stops).
- Timezone: the range chip is local time (it sits beside a local axis) with a local date prefix when
  not today; the toolbar label stays UTC after Apply (pre-existing).
- Edge: `apps/edge` does not depend on `@landfall/widget-catalog`; `parseWindow` is re-exported from
  `libs/warroom-ui` for both hosts. Edge has no URL reader, so consuming a range link is web-only;
  Edge mints links only.

## Senior design review (constitution v1.3.0)

Run 2026-09-21 against `03f46580`: 25 findings (6 must-fix, 9 should-fix, 10 notes). All must-fix
and should-fix items are folded in above (R5, R7, R9, R12, R13, R14) and into `spec.md` (FR-001,
FR-003, FR-011, SC-002, edge cases), `data-model.md` and `contracts/`. Verified as claimed:
`resolveOne` bounds and both cache keys, `toResult` window, dnd-kit cannot start a drag from the
plot, pointer capture and focus on an `<svg>`, optional `WidgetBodyProps` are type-safe, the Edge
allow-list matches path only (no change for `windows`). Notes carried into tasks: `role="group"`
rather than `application`; "card has focus" means focus is inside the card; schema key ⊆ `widgetIds`
check before resolving; drifted line citations in R3 refreshed here: `getWidgetsData` is
`dashboards.service.ts:185-222`, `resolveOne` `:231-241`, cache keys `:251`/`:267`, `toResult` `:284`.

## R11. Not changed

No widget data contract (the chart still receives `series/window`), no timeline event, no agent tool,
no mutation-guard change; markers and thresholds remain inert; the stat sparkline is not brushable.
