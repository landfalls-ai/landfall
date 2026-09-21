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

## R5. Freshness and cache keys under an override

**Decision**: `useLiveWidgets` takes `overrides?: Record<string, {from, to}>`; the query key gains a
stable `overridesKey` (sorted `id=from..to` pairs) so a change re-queries; the `lastGood` map key
becomes `widgetId|<override key or canvas windowKey>` so a zoomed read never stands in for the canvas
read and vice versa (the rule from v3's review). `mergeLiveWidgets` stamps `vm.override = {from, to}`
from the overrides map; `statusOf` (phase 1, `widgets/status.ts`) returns state `zoomed`, label
`zoomed · 14:02 → 14:19 · updated 12s ago`, tone `accent`, no pulse, when `override` is set and the
last fetch succeeded (stale/failed/flagged keep precedence). `sliding` is false for the chart while
overridden (the range does not slide).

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
the only visible series clears `hidden`. Hidden series are filtered BEFORE the y-domain is computed
(`TimeSeriesChart.tsx:115-120` works on `drawable`). Shared hover: `warroomStore` gains `hoverMs:
number | null` and `setHoverMs`; `ChartBody` passes `sharedHoverMs` to the chart and its own
`onHoverChange` to the store; a chart whose `[x0, x1]` excludes `hoverMs` shows nothing. The chart
that owns the pointer draws from its own local hover (unchanged), other charts draw from the shared
value; so there is no feedback loop.

**Rationale**: the legend is inert spans today (`bodies.tsx:64-71`); the store already carries
per-viewer transient UI state (`flashWidgetId`, `jumpToSeq`).

## R8. Links with a range

**Decision**: `widgetLink(slug, incident, id, range?)` appends `&from=<iso>&to=<iso>` when the widget
is overridden; `WarRoomPage` reads `from`/`to` next to `widget` in the same `useState` initializer
(phase 1, before the mount-time URL rewrite); after events load and the widget is present it sets the
override through `useWindowOverrides` when `parseWindow` accepts it, else sets the transient notice
with the parse error. Edge: same fields, same host getter.

## R9. Step and resolution

`stepForWindow` (`libs/widget-catalog/src/window.ts:115-120`) runs server-side in the data proxy from
the resolved bounds, so a 17-minute override gets a 10s step (≤ 360 points) against the 3-hour
window's 60s: SC-002's "at least three times as many points" holds by the rule (fixture asserts it
with a stub that honours the step).

## R10. Verification

`apps/web/test/e2e/widget-brush.e2e.ts` on the phase-1 stub pattern; the `widgets/data` stub reads
`body.windows[id]` and returns a series whose point count follows `stepForWindow` for that span.
Screenshots (both themes): selection in progress (pointer down + move, before up), the zoomed card
with chip and back, the toolbar after Apply, a legend entry off, the shared crosshair on a second
chart. Keyboard zoom asserted (SC-004). Copy link with a range asserted (SC-005).

## R11. Not changed

No widget data contract (the chart still receives `series/window`), no timeline event, no agent tool,
no mutation-guard change; markers and thresholds remain inert; the stat sparkline is not brushable.
