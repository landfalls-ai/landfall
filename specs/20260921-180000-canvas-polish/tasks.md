# Tasks: the canvas answers back

**Input**: `specs/20260921-180000-canvas-polish/` (spec, plan, research R1–R9 including the senior
design review's three must-fix findings and the split)
**Tests**: included (constitution VII).

Every decision added here is a **pure function beside its own test**, because
`libs/warroom-ui` runs in node with no jsdom and Playwright runs on no branch in CI. That is a
success criterion of this feature, not an accident.

## Phase 1: An outage is not silence

- [x] T001 `libs/warroom-ui/src/widgets/status.ts`: a pure `sourceUnavailable(widget)` reading
  `lastRender.provenance.pluginCalls[].partial`, and a refinement of the `no-data` arm's label to
  distinguish a source that could not be read from a window that was empty. **The flag decides which
  sentence; the provider's message supplies its text** — the empty-window case carries a message
  too, so never discriminate on the string. **One claim per card**: a better label on the existing
  state, never a second badge.
- [x] T002 `libs/warroom-ui/src/widgets/status.test.ts`: the outage case, the empty-window case, and
  **a timeline-projected widget with no plugin calls keeping today's wording** rather than guessing.
- [x] T003 `libs/warroom-ui/src/widgets/WidgetCard.tsx`: the card's empty line uses the same words
  as the dot, so the two never disagree.

## Phase 2: The empty state leads somewhere

- [x] T004 `libs/warroom-ui/src/widgets/registry.ts` + `WidgetCard.tsx`: `WidgetBodyProps` and the
  card gain `onWidenToIncident?` and `onAskBeacon?`. Ask Beacon is a store call and needs no prop
  from the page; widen does, because the window setter is the page's.
- [x] T005 `libs/warroom-ui/src/warroom/CanvasPanel.tsx` + **two** call sites
  (`apps/web/src/pages/WarRoomPage.tsx`, `apps/edge/src/panel/ui/pages/IncidentPage.tsx`): thread the
  widen action. The demo wizard is a child passed through `extra`, not a caller.
- [x] T006 `libs/warroom-ui/src/widgets/emptyState.ts` (NEW): a pure
  `emptyStateActions({ status, windowIsIncident })` deciding which offers appear. **Widening is
  offered only when it would do something** — the incident window is the default — and a failed card
  is offered what suits a failure, not a widen. `emptyState.test.ts`.
- [x] T007 The empty and failed lines render those actions as buttons, keyboard reachable, in both
  themes.

## Phase 3: The compact wall

- [x] T008 `libs/warroom-ui/src/warroom/state/canvasDensity.ts` (NEW): `loadDensity`/`saveDensity`
  over a **single global key**, the sibling modules' shape, because density belongs to the person
  and not the incident. `canvasDensity.test.ts`.
- [x] T009 `libs/warroom-ui/src/warroom/warroom.css`: a `[data-density='compact']` block for widths,
  against the `[data-span]` precedent in the same file, which needs `!important` because the flex
  basis is an inline style.
- [x] T010 `WidgetBodyProps` gains `compact?`; `bodies.tsx` passes a shorter height to the chart
  (**already a prop**) and to the topology body (**a hard-coded constant, so this is the change**).
  No CSS route exists: the height feeds the `viewBox`, so scaling would shrink the text.
- [x] T011 A card the viewer **explicitly resized keeps its size** in compact mode. Pure predicate,
  asserted: an explicit choice outranks a global preference.
- [x] T012 The toolbar gains the density toggle, remembered per viewer.

## Phase 4: Charts that describe themselves

- [x] T013 `libs/warroom-ui/src/widgets/viz/describe.ts` (NEW): pure `describeSeries(series, unit)`
  and `describePlaces(points)`, using the already-exported value formatter. Names the series, the
  low and high, and the latest value. Says so plainly when there is no data rather than describing
  an empty range. `describe.test.ts`.
- [x] T014 `TimeSeriesChart.tsx`: an SVG `<desc>` child carrying the summary. **Simpler than a
  generated `aria-describedby` id**, and it leaves the keyboard instructions as the accessible name
  on the brushable chart, which is load-bearing and must not be displaced.
- [x] T015 `WorldMap.tsx`: the richer label directly, as the topology card already does.

## Phase 5: Verification

- [x] T016 Typecheck and unit suites across warroom-ui, web and edge.
- [x] T017 `apps/edge/test/proxy-allowlist.spec.ts`: confirm no new `libs/warroom-ui/src/api`
  function was added. Standing check since phases 1 and 3.
- [x] T018 (not a gate) `apps/web/test/e2e/canvas-polish.e2e.ts`: the outage wording, the empty-state
  actions, compact mode preserving an explicit resize, both themes. A screenshot record, **not a
  gate** — Playwright runs on no branch in CI, and the verification says so. Ten cases, green, and
  **five of them go red against the pre-review build**, measured rather than assumed.
- [x] T019 `verification.md`, PR to `dev`, squash-merge on green. Record that the shared wall is
  split out and blocked on one operator decision.

## Phase 6: What the automated review changed

Three blocking findings, all real, all verified against the source before being fixed. Two were
live-wiring bugs around pure functions that were themselves correct and unit-tested — exactly the
seam this feature's own success criterion does not reach.

- [x] T020 `CanvasWall` no longer creates its own `useCanvasLayout`; it takes the caller's `layout`
  as a prop and `CanvasPanel` owns the single instance. The hook seeds from localStorage at mount,
  so the panel's second copy was frozen: a card dragged taller went on being shrunk by compact mode
  until something remounted the panel. `CanvasWall.test.tsx` gains the host that owns the layout.
- [x] T021 **Found while fixing T020:** the shared canvas's `<CanvasWall>` never received `density`
  at all. Compact only dressed the wall inside a sub-investigation view. The widths worked in the
  screenshots because the bodies take `compact` through a different path.
- [x] T022 `widensToIncident(choice, openedAt, now)` in `state/canvasView.ts`, with its own tests:
  the widen offer compares the resolved RANGES instead of testing the preset for the literal string
  `'incident'`. A ten-minute-old incident has a forty-minute window, so the old check offered a
  "widen" to somebody on "Last 24 hours" that would have narrowed them by a factor of thirty-six.
  The interaction prop is renamed `wideningWidens` so the name states the question.
- [x] T023 The compact width rules exempt `[data-custom-h]` as well as `[data-span]`, so the CSS
  and `keepsOwnSize()` agree on what "the viewer resized this" means. A vertical drag sets no span.
- [x] T024 Non-blocking, all three taken: one `askBeaconAbout()` shared by the menu and the empty
  state; the chart's `<desc>` describes the VISIBLE series, not ones the legend has hidden; and
  `isAffectedPlace()` is one predicate the map and its description both use, `pulse` arm included.
- [x] T025 Two defects the screenshot pass itself found, both invisible to typecheck and to every
  unit test: the failed card printed `\u26a0` as literal characters (a JSX escape that is not one,
  introduced by this feature's own edit), and the density toggle was a bare flex child of the card
  wall, so it stretched into a card-shaped column. The canvas controls now share one right-aligned
  row with the hidden-widgets menu, which already claimed a full-width row of its own.
