# Tasks: War-Room Canvas Widgets v3

**Input**: spec.md, plan.md (+ research.md R12 review corrections), data-model.md, contracts/
**Status**: implemented on branch `20260904-130050-canvas-widgets-v3`; the checkbox is the record of what landed.

## Phase A — Foundation (`@landfall/widget-catalog`)

- [x] T001 Scaffold `libs/widget-catalog` (package, project, tsconfigs, jest) and register the path alias + workspace deps.
- [x] T002 `types.ts`: the closed type set (stat, chart, table, logView, timeline, geo, codeFinding) and per-type data interfaces.
- [x] T003 `validate.ts`: closed validators per type (moved from dashboard-engine, widened: tones, thresholds, markers, geo, codeFinding, caps).
- [x] T004 `catalog.ts`: purpose / bestFor / dataShape / example / options / layout per type; `catalogForAgents`, `queryBackedTypes`, `dataOnlyTypes`, self-check.
- [x] T005 `window.ts`: TimeWindow parse/bound (7 d), presets, incident window, step selection.
- [x] T006 `gazetteer.ts`: AWS/GCP/Azure regions, CloudFront edge codes, cities, countries; `resolvePlace`, `resolveGeoPlaces`.
- [x] T007 `palette.ts` + `world.ts`: validated series/status/sequential palette, `--viz-*` tokens in `tokens.css`, the design's land polygons and dot rasterizer.
- [x] T008 Tests: validators, windows, gazetteer, world, palette (ported six-check validator), drift across surfaces, docs snapshot.

## Phase B — Backend

- [x] T010 `@landfall/signals`: `OPERATION_WINDOWS` + `applyWindow` (review finding 5), `OperationDescriptor.window`, test against every plugin's advertised params.
- [x] T011 Engine: `Scope.query` signed; `Invocation.window`; `WidgetIntent.name` → module name (finding 4); `runTransformMany` in one worker (finding 7); `extractSeriesSet`/`foldSeries`/`shapeSeriesSet` with timestamps; geo shaping; host threads window + merges signed params under `resource`; proxy applies the window on the generic route.
- [x] T012 `widget-request.ts`: full query + window + groupBy into the signed scope; capability pairing check, fail-closed on an empty resource list (finding 6).
- [x] T013 `WidgetBuildService` shared by the full run and the chat turn (finding 2); `validated` event records build inputs + window; `executed` records fetchedAt + window.
- [x] T014 `DashboardsService.getWidgetsData`: one timeline read, bounded concurrency, `WidgetDataCache` (5 s, tenant-keyed), `ensureModule` rebuild-on-miss with hash assertion (finding 4), provider error surfaced on no-data (R12 #16).
- [x] T015 Routes: `POST widgets/data`, `GET widgets/:id/data?from&to`, `GET /o/:slug/widgets/catalog` (own controller, finding 8); schemas in `@landfall/contracts`.
- [x] T016 `ctx.widgetCatalog` injected in both RunContext builders (finding 1).
- [x] T017 Edge: catalog types, `validateWidgetData` refusal in `EdgeService.contribute` (finding 9), geo place resolution, `capturedAt`; `widgetCatalog` on the context frame.
- [x] T018 Hosted connector: `describe_widget_types` read tool (types, catalog, dispatch, three tests) (finding 10).
- [x] T019 Contracts enums from the catalog; `AddWidgetInputSchema` widened; engine `shapeWidgetData` arms (finding 11).

## Phase C — Agent

- [x] T020 `add_widget` accepts source/operation/params/connection/account/window/groupBy; `describe_widget_types`; enum from `ctx.widgetCatalog` with the fallback list; attempts keyed by resource, ids mapped back for `check_widget_status(widgetId)`.
- [x] T021 `widgetIdFor` = title slug + hash of the read (finding 3); `buildWidgetSpec` carries the full query.
- [x] T022 Prompt guidance rewritten around the catalog; `renderWidgetCatalog` in the opening message.
- [x] T023 Agent tests updated (tool inventory, ordering, retry semantics).

## Phase D — Web

- [x] T030 `WidgetVM` refresh state, window, fetchedAt/capturedAt; projections carry them.
- [x] T031 `viz/`: `TimeSeriesChart` (clock axis, gridlines, gradient area, fixed-order colors, thresholds, markers, pulse, crosshair tooltip), `Sparkline`, `WorldMap` (dotted world, toned points, pulse, labels, legend, unplaced), `useMeasure`, `palette`.
- [x] T032 Bodies rebuilt: stat (tone, delta pill, baseline, sparkline), chart (legend, fold note), table (status pills, share bars, show-all), logView (level, time), timeline (kind badges, correlated), geo.
- [x] T033 `WidgetCard`: window chip, honest badge (building/live/stale/snapshot/failed/no data + updated N ago), refresh action, fetching dim, wide chart/geo.
- [x] T034 `canvasView` state + hook; `CanvasToolbar` (presets, custom range with validation, live toggle + interval, refresh now, status).
- [x] T035 `useLiveWidgets`: one batched call per cycle, window, interval, keepPreviousData, per-widget last-good map (finding 12), `mergeLiveWidgets` pure.
- [x] T036 `CanvasPanel` toolbar/fetching/onRefresh props; `WarRoomPage` wiring; stale cards kept.
- [x] T037 Tests: badge states, renderers with catalog examples, canvasView, merge rules.

## Phase E — Scenario, harness, docs

- [x] T040 `cloudfront-5xx`: per-region `5xxErrorRate` series (5 regions, fault concentrated in eu-west-1), `rootCause`, `expectedWidgetKinds` (chart, stat, geo); demo resolver key `cloudfront/5xxErrorRateByRegion`.
- [x] T041 Harness checks `canvas-v3-widgets` and `widget-window-requery`, registered per scenario.
- [x] T042 Docs page `/reference/widgets` rendered from a catalog snapshot (drift-tested), nav + index card; screenshots captured from the test incident.

## Phase F — Verification

- [x] T050 Typecheck + unit suites for every touched project; lint.
- [x] T051 Harness run on `cloudfront-5xx` against a worktree core-api (port 3002), fresh room: `widget-window-requery` PASS, `dashboard-live-update` PASS; the agent built the chart and the five-region geo widget itself; `canvas-v3-widgets` still reports the load-balancer stat missing from the autonomous run (the local model added it on request in chat, but with a target group that does not exist, so it shows no data). Recorded in research.md R13.
- [x] T052 Playwright walk-through in both themes on the run-3 room; every card type captured into `apps/docs/public/images/widgets/`.
- [ ] T053 PR to `dev`; CLI follow-up PR in `landfalls-ai/landfall-cli` (enum widened, `describe_widget_types`).
