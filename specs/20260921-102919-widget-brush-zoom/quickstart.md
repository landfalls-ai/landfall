# Quickstart: Brush to zoom and per-widget time windows

Run the stack as in phase 1's quickstart (`specs/20260921-092354-widget-menu-info-view/quickstart.md`)
and open a war room with at least two charts.

1. Drag across the spike on one chart. While dragging, a translucent band with `HH:MM → HH:MM`
   follows the pointer. Release: the card re-queries (network tab: one `POST widgets/data` with one id
   and a `windows` entry), the axis now spans your range, the head shows `14:02 → 14:19 ⟲`, the dot
   tooltip reads `zoomed · 14:02 → 14:19 · updated Ns ago`. The other cards did not re-query.
2. Click ⟲ (or press Escape with the card focused, or choose Zoom out in ⋯): the card returns to the
   canvas window.
3. Zoom again, then choose "Apply this range to canvas" in ⋯: the toolbar shows the custom range,
   every query-backed card re-queries in one request, and the origin card's chip is gone.
4. Change the toolbar window while a card is zoomed: the zoomed card keeps its range.
5. Tab to a chart's plot; press Right a few times (a dotted crosshair moves), Shift+Right to extend,
   Enter: the widget zooms to the keyboard selection.
6. Click a legend entry: its series hides and the y-axis rescales; shift-click another: only it shows;
   click it again: all return.
7. Hover one chart at 14:10: the other charts show a crosshair and tooltip at 14:10.
8. Zoom a card, Copy link, open the link in a new tab: the card is highlighted and already zoomed.
9. Reload: the zoom is remembered for you; sign in as another member: their canvas is unchanged.

## Tests

```
pnpm nx test warroom-ui        # chart brush/keyboard helpers, canvasOverrides, statusOf zoomed, mergeLiveWidgets keys
pnpm nx test contracts         # WidgetsDataSchema windows
pnpm nx test core-api --testPathPattern dashboards
pnpm exec playwright test --config apps/web/playwright.config.ts widget-brush
```
