# Verification: brush to zoom and per-widget time windows (2026-09-21)

Branch `20260921-102919-widget-brush-zoom`, worktree `.claude/worktrees/widget-review`, on `dev`
`2cc1f84d` (phase 1 merged). Nothing deployed by this feature until its PR merges.

## Unit and typecheck

| Suite | Result |
|---|---|
| `libs/warroom-ui` | 73 suites, 559 tests, green. New: `viz/brush.test.ts`, `viz/TimeSeriesChart.test.tsx`, `ChartBody.test.tsx` (legend toggle rules, timeline brush helpers), `state/canvasOverrides.test.ts`, `CanvasToolbar.test.tsx`; extended: `status.test.ts` (zoomed), `useLiveWidgets.merge.test.ts` (override stamp, per-widget last-good keys), `WidgetCardBadge.test.tsx` (zoomed face), `WidgetMenu.test.tsx` (link with range). |
| `libs/contracts` | 204 tests, green (`widgets-data-windows.spec.ts` new). |
| `apps/core-api` `src/dashboards/` | 49 tests, green (per-widget windows: different bounds per widget, key ∉ ids → 400 naming it, reversed window → 400 naming it; `live-resource-catalog` period from `stepSecondsFor`). |
| `libs/widget-catalog` | 45 tests, green (untouched). |
| `apps/edge` `proxy-allowlist.spec.ts` | 7 tests, green (the allow-list matches path only; `windows` needs no row). |
| `tsc --noEmit`: warroom-ui, contracts, web, edge (app), core-api (app) | clean. |

## Playwright walkthrough (`apps/web/test/e2e/widget-brush.e2e.ts`)

`pnpm exec playwright test --config apps/web/playwright.config.ts widget-brush --project=chromium`:
8 passed. The `widgets/data` stub honours `body.windows[id]` and spaces the points it returns by the
server's step rule (`stepSecondsFor`, mirrored in the test with CloudWatch's 60s floor). Live is off
in the fixture so every request is one the test caused.

| Screenshot (`apps/web/test/e2e/__screenshots__/`) | What it shows |
|---|---|
| `widget-brush-01-selecting-{light,dark}.png` | pointer down and moved, before release: the translucent band with its `HH:MM → HH:MM` label; the tooltip suppressed. |
| `widget-brush-02-zoomed-{light,dark}.png` | after release: the range chip `01:37 → 03:28`, the ⟲ back control, the axis spanning the selection at 60s points, the neighbour still on the 24h window. |
| `widget-brush-03-applied-light.png` | after Apply: the toolbar's custom inputs hold the applied range, the origin card has no chip. |
| `widget-brush-04-legend-light.png` | one legend entry off (struck through, `aria-pressed="false"`), the remaining series unchanged in colour. |
| `widget-brush-05-shared-hover-light.png` | hovering the left chart draws the crosshair and tooltip on the right chart at the same instant. |

Behaviour assertions:

- **US1 / SC-001**: the brush issued exactly one `POST widgets/data` with `widgetIds: ['w-5xx']`
  and `windows['w-5xx']`; the other card was not re-fetched; back issued one more with no `windows`.
- **SC-002**: points per hour at least 3× after the zoom (24h at 300s → ~100 min at 60s; measured
  from the rendered path). This holds on the mapped CloudWatch route only because
  `live-resource-catalog.ts` now derives `Period` from the bounds (research R9); for a source with
  no step descriptor the zoom narrows the axis at native resolution.
- A 0.05%-wide drag is not a zoom; a canvas window change (`1h` preset) keeps the override in the
  next request; Escape from the plot, the back control and the menu's Zoom out all clear it; the
  menu lists `Info, Zoom out, Apply this range to canvas, Refresh, Expand, Copy link, Ask Beacon…,
  Hide` while zoomed.
- **US2**: Apply produced one batched request for both widgets with `window` = the range and no
  `windows`; the toolbar's inputs are pre-filled (research R13).
- **SC-004**: Tab to the plot, Right×2 (keyboard crosshair), Shift+Right×2 (selection), Enter →
  one request for one widget, chip shown.
- **US3**: legend click hides a path and the other path's stroke is unchanged; shift-click
  isolates; a plain click on the sole visible entry restores all; shared hover draws
  `.wg-crosshair--shared` and a tooltip on the second chart and clears on leave.
- **R12**: a colleague's shared chart renders `data-brushable="false"`; a drag on it issues no
  `windows` request and shows no chip.
- **US4 / SC-005**: Copy link on a zoomed card carries `&from&to`; opened in a fresh page the card
  is zoomed and the first request carries `windows`; a reversed range shows `Linked range
  rejected: …`.
- **SC-003**: no request other than widget data reached the stub in any test (nothing appended).

## Defects found and fixed during verification

1. Playwright reports a zero-width SVG `<line>` as hidden; crosshair assertions use `toHaveCount`.
2. The first fixture used a 3-hour window: at CloudWatch's 60s floor a sub-hour zoom cannot gain
   resolution (both read at 60s), which is the honest limit research R9 records. The fixture now uses
   a 24-hour window (300s step) so the resolution gain is real and measurable.
3. Legend buttons' accessible name is their text, not their title; the test selects by text.

## Not run here (owed)

- The Edge panel: brushing inside the Electron panel (pointer capture in its webview) and Copy link
  with a range from it. The lib is shared and `apps/edge` typechecks with the new wiring.
- A live run against a real CloudWatch metric to see the `Period` change on the wire (the unit test
  covers the resolver; the walkthrough mirrors the rule).
