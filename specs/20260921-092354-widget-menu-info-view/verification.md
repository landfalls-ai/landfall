# Verification: canvas widget menu and info view (2026-09-21)

Branch `20260921-092354-widget-menu-info-view` in worktree `.claude/worktrees/widget-review`.
Everything below ran against this branch at the commit the PR points at; nothing was run against
the deployed environment (no product code is deployed by this feature until the PR merges to `dev`).

## Unit and typecheck

| Suite | Result |
|---|---|
| `libs/warroom-ui` (jest, string-rendered, no jsdom) | 68 suites, 509 tests, green. New: `ds/Menu.test.tsx`, `widgets/status.test.ts`, `widgets/flatten.test.ts`, `widgets/WidgetMenu.test.tsx`, `widgets/WidgetInfoPanel.test.tsx`, `warroom/CanvasPanel.test.tsx`, `warroom/Composer.prefill.test.ts`, `warroom/state/canvasHidden.test.ts`; rewritten: `widgets/WidgetCardBadge.test.tsx` (three face assertions, research R3); extended: `hooks/useLiveWidgets.merge.test.ts` (`lastRender`). |
| `libs/contracts` (`widget-detail.spec.ts`, `agent-no-widget-mutation.spec.ts`) | 10 tests, green. The mutation guard is unchanged. |
| `apps/core-api` `src/dashboards/` | 9 suites, 43 tests, green (`widget-detail.spec.ts` new; `dashboards.service.spec.ts` gained the detail 404/happy cases). |
| `libs/widget-catalog` (drift, docs snapshot, palette) | 8 suites, 45 tests, green; the catalogue itself is untouched (SC-006). |
| `tsc --noEmit` for `libs/warroom-ui`, `libs/contracts`, `apps/web`, `apps/edge` (app), `apps/core-api` (app) | clean. |

## Playwright walkthrough (`apps/web/test/e2e/widget-menu.e2e.ts`)

`pnpm exec playwright test --config apps/web/playwright.config.ts widget-menu --project=chromium`:
11 passed. API stubbed at the network boundary with a fixture carrying `incident.opened` (seq 0),
two full `agent.widget.*` lifecycles (a chart and a table), the status widget with `sourceSeqs`,
and an edge widget with two versions; `POST widgets/data` returns the full envelope; `GET
widgets/:id/detail` returns the contract example.

| Screenshot (`apps/web/test/e2e/__screenshots__/`) | What it shows |
|---|---|
| `widget-menu-01-card-rest-{light,dark}.png` | 1440×900, chat collapsed: three cards, each head = title + one dot + ⋯; no window chip, source glyph, pinned chip, refresh button, versions disclosure or provenance line (asserted by locator count 0). |
| `widget-menu-02-menu-open-{light,dark}.png` | the ⋯ menu open on the chart: Info, Refresh, Expand, Copy link, Ask Beacon about this widget, Hide; first item focused. |
| `widget-menu-03-panel-docked-{light,dark}.png` | Info docked to the right of the wall; the wall's right edge is left of the panel's left edge (asserted from bounding boxes); Query shows the signed params; Build shows `sandbox-worker`; the table's `⚠ partial` flag shows after switching Info to the second card without the panel unmounting. |
| `widget-menu-04-panel-overlay-light.png` | 1280×800 with the chat open (canvas < 960px): the same body inside `ds/Modal`. |
| `widget-menu-05-hidden-control-light.png` | after Hide on the table: the card is gone, `hidden (1)` beside the toolbar; survives a reload; Show restores it; the status card's menu has no Hide and no Refresh. |
| `widget-menu-06-narrow-light.png` | 400×800: the card and its open menu; Info opens the overlay at ≤ 400px wide. |

Behaviour assertions in the same run:

- **US3, one widget per refresh (SC-004)**: after the first batched request, Refresh on the table
  produced exactly one more `POST widgets/data` whose body was `{ widgetIds: ['w-top'] }`.
- **US4, Ask Beacon**: the composer holds `about widget "5xx rate · eu-west-1" [w-5xx]: `, is
  focused, and no request other than widget data reached the stub (SC-005: nothing appended).
- **US4, Copy link**: the clipboard holds `…/?warroom=1&slug=acme&incident=<id>&widget=w-5xx`;
  opening `…&widget=w-top` flashes that card (`wg-card--flash`); `…&widget=nope` shows
  "Widget not found on this canvas."
- **US2, edge widget**: in the contributor's sub-investigation view, Info via keyboard (focus ⋯,
  ArrowDown, Enter) shows attribution, "Versions (1 previous)" and no Build section.
- **US1, keyboard**: Escape closes the menu and focus returns to the ⋯ trigger.

## Timeline writes (SC-005)

The stub records every request; across the link, ask and hide tests the only writes issued were
none: the app made no `POST …/events` (the stub would have answered `{}` and the test asserts the
composer did not send). Hide is `localStorage` (`landfall.warroom.canvasHidden.<slug>.<incident>.
<scope>`), verified by the reload step.

## Defects found and fixed during verification

1. `useHiddenWidgets` pruned the hidden set against the not-yet-loaded (empty) canvas on every
   reload and persisted the empty result, so Hide never survived a refresh. An empty canvas is
   now treated as "not loaded"; pruning happens only once widgets exist.
2. The investigator roster requires `agentInstanceId` on `edge.*` events; the fixture gained it.
3. Screenshots of the menu were taken mid-animation (the 120ms `wrIn` fade); the test now waits
   for the first item's focus and 300ms.

## Not run here (owed)

- **T035, the Edge panel**: Copy link, CSV download and Ask Beacon were not exercised inside the
  Electron panel in this session (it needs the daemon signed in and the CDP recipe). The lib code
  is shared and `apps/edge` typechecks with the new props; `webBase` is wired from the daemon's
  status. To be done on the operator's machine before calling US4 verified for Edge.
- The docs screenshots were copied from the walkthrough (`apps/docs/public/images/widgets/
  menu.png`, `info-panel.png`); the deployed docs page was not re-checked.
