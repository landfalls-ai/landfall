# Data model: Brush to zoom and per-widget time windows

No new table, no new timeline event, no widget contract change.

## 1. Batched request extension (`libs/contracts`)

```
WidgetsDataBody {
  widgetIds: string[]                          (existing)
  window?: TimeWindow                          (existing, the canvas window)
  windows?: Record<widgetId, TimeWindow>       (NEW; keys ⊆ widgetIds; ≤ 40 entries)
}
```

Validation: unknown keys rejected (strict); a key not in `widgetIds` → 400 "windows names a widget
not in widgetIds"; each value parsed by `parseWindow` → 400 with the widget id and the reason.
Response unchanged: `widgets[id].window` already reports the window each widget was rendered for.

## 2. Window overrides (client, per viewer, localStorage)

```
key:   landfall.warroom.canvasOverrides.<slug>.<incident>.<scope>
value: { v: 1, windows: Record<widgetId, { from: ISO; to: ISO }> }
```

Rules: `pruneOverrides(o, presentIds)` drops ids not on the canvas, never when `presentIds` is
empty; a value that fails `parseWindow` is dropped on load; `withOverride(o, id, w)` replaces;
`withoutOverride(o, id)` removes.

## 3. `WidgetVM` additions

| Field | Type | Set by |
|---|---|---|
| `override?` | `{ from: string; to: string }` | `mergeLiveWidgets` from the overrides map |

`statusOf` adds state `zoomed` (label `zoomed · <start> → <end>[ · updated Ns ago]`, tone `accent`,
no pulse) when `override` is set, after the flagged/building/failed/stale checks and before `live`.

## 4. Transient UI state

- Selection (per chart, component state): `{ x0: number; x1: number } | null` while dragging;
  keyboard selection `{ fromMs, toMs } | null`.
- Keyboard crosshair (per chart): `ms | null`.
- Series visibility (per `ChartBody`): `hidden: Set<label>`.
- Shared hover (`warroomStore`): `hoverMs: number | null`, `setHoverMs`.

## 5. Link parameters

`?warroom=1&slug&incident&widget=<id>[&from=<iso>&to=<iso>]`; consumed once on mount; invalid range
→ notice `Linked range rejected: <reason>`.

## State transitions

Override for widget W: `none → {from,to}` (brush release, keyboard Enter, link); `{a} → {b}` (a new
brush replaces); `→ none` (Escape without selection, back control, Zoom out, Apply to canvas, widget
leaves canvas). Canvas window on Apply: `choice → {from,to}` (custom) and W's override → none in the
same update.
