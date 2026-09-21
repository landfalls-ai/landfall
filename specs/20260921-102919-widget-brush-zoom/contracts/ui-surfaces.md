# Contract: UI surfaces

## Chart (`viz/TimeSeriesChart`)

Props added: `onBrush?(range: {fromMs, toMs})`, `onZoomOut?()`, `hiddenSeries?: ReadonlySet<string>`,
`sharedHoverMs?: number | null`, `onHoverChange?(ms: number | null)`.

DOM: the `<svg>` gets `tabIndex=0`, `role="group"`, `aria-label="Time series chart. Drag or use
Shift+Arrow keys to select a range, Enter to zoom, Escape to zoom out."`, `data-brushable="true"`
only when the axis is a time axis AND an `onBrush` handler is present (query-backed widget);
`touch-action: none; user-select: none`. Colours are by ORIGINAL series index; hidden series drop
out of the y-domain and the gradient/now-dot follow the first visible series. The owning chart
publishes shared hover at most once per animation frame; the tooltip is suppressed while a
selection is in progress. While dragging: `<rect class="wg-brush">` between the two x positions, plus
`<text class="wg-brush-label">` with `HH:MM → HH:MM`. Keyboard crosshair: `<line class="wg-crosshair
wg-crosshair--kb">`.

Pointer contract: pointerdown (primary button) on the plot starts a selection and captures the
pointer; pointermove with the button down updates it; pointerup ends it and, when `≥ 6px` and `≥ 30s`,
calls `onBrush` with the ordered range clamped to `[x0, x1]`; otherwise the hover tooltip continues.
Touch: the same via pointer events; `touch-action: none` on the plot.

Keyboard: ArrowLeft/Right move the crosshair by one x-tick; Shift+Arrow extends a selection from the
crosshair; Enter applies (`onBrush`) when the selection meets the rule; Escape clears a selection, or
calls `onZoomOut` when there is none.

## Timeline (`bodies.tsx` `TimelineBody`)

Rows with a real timestamp get `data-t="<ms>"` (a bare-index `t` gets none and is never selected);
a drag across rows selects the band (`.wg-timeline-row--sel`); release calls `onBrush` with
`[min t, max t]` over the selected rows (provider order may be unsorted); the LIST is the focus
target (`tabIndex=0`) with a roving current row, Shift+Up/Down extends, Enter applies.

## Body props (`widgets/registry.ts` `WidgetBodyProps`)

`+ onBrush?(range)`, `+ onZoomOut?()`, `+ sharedHoverMs?`, `+ onHoverChange?`. Bodies that cannot
brush ignore them.

## Card (`WidgetCard`)

While `widget.override` is set the head shows, after the title: `<span class="wg-range">14:02 →
14:19</span>` (LOCAL time, local date prefix when not today) and `<button class="wg-range-back"
aria-label="Zoom out" title="Zoom out">⟲</button>`. The dot reads `zoomed · …`. Escape anywhere
inside the card (the plot, the dot, the closed ⋯ trigger) bubbles to the card root and calls
`onZoomOut`; an OPEN menu consumes Escape to close itself first. `body()` passes `sliding` only when
live and not overridden.
Props added: `onBrush?`, `onZoomOut?`, `onApplyRange?`, `sharedHoverMs?`, `onHoverChange?`.

## Menu (`WidgetMenu`)

When overridden, after Info: `Zoom out`, `Apply this range to canvas`. Copy link includes
`&from=&to=` when overridden.

## Canvas panel

Props added: `overrides?: Record<id, {from,to}>`, `onBrush?(id, {from,to})`, `onZoomOut?(id)`,
`onApplyRange?(id)`. Shared hover is read/written through the store; no prop.

## Legend (`ChartBody`)

Entries become `<button class="wg-legend-item" aria-pressed="true|false">`; hidden entries get
`wg-legend-item--off`. Click toggles; shift-click isolates; a plain click on the sole visible entry
restores all.

## Store

`hoverMs: number | null`, `setHoverMs(ms | null)`.

## URL

`&widget=<id>&from=<iso>&to=<iso>`; invalid range → `Linked range rejected: <reason>` notice.
