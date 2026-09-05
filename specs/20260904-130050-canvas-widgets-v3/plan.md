# Implementation Plan: War-Room Canvas Widgets v3

**Branch**: `20260904-130050-canvas-widgets-v3` | **Date**: 2026-09-04 | **Spec**: [spec.md](spec.md)

## Summary

The canvas renders five gray widget types from a 67-line sparkline, over a fixed three-hour window,
polled per widget, from modules that vanish on restart, fed by a widget request that cannot carry a
query. This feature introduces one browser-safe widget catalog library as the single source of
truth (types, data contracts, validators, time windows, a region gazetteer, the visualization
palette), rebuilds every renderer around it with a real time-series chart and a dotted world map,
adds a canvas time-range and live control backed by one batched data endpoint, widens the signed
widget module scope to carry the agent's full query and window, rebuilds modules on demand from the
timeline, and exposes the catalog to the investigator agent, the bridge and the hosted connector.
The CloudFront scenario gains per-region metrics so the local test incident shows regions on the
map. Findings that motivated each decision are in [review.md](review.md); alternatives are in
[research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 5.6 / Node 22; NestJS core-api; React 18 + Vite web and docs; the agent engine is ESM `.mjs` on the Strands SDK
**Primary Dependencies**: `@landfall/dashboard-engine` (signed WASM modules, credential wall), `@landfall/signals` (plugin registry), `@landfall/edge-consolidation`, `@landfall/mcp-gateway`, `@tanstack/react-query`, `zod`; no new third-party dependency (charts and map are hand-rolled SVG per the dataviz method)
**Storage**: none new; widgets stay event-sourced on `timeline_events` (`agent.widget.*`, `edge.widget`); viewer preferences in browser localStorage
**Testing**: Jest unit and structural tests, `renderToStaticMarkup` renderer tests, palette validator run as a test, Testcontainers integration for the batched endpoint, the local investigation harness for the end-to-end incident
**Constraints**: credential wall untouched in mechanism (only the signed scope widens); windows bounded to 7 days; one request per refresh cycle; the CLI is a separate Go repository (follow-up PR)
**Scale/Scope**: about 70 files: 1 new lib, ~25 web/renderer files, ~15 core-api files, ~8 engine files, 6 agent files, 3 simulation/harness files, 2 edge/MCP files, 3 docs files

## Constitution Check

- **I. Buy over build**: PASS with a recorded decision. Charting libraries (Recharts, visx, ECharts, D3) and map libraries (Leaflet, MapLibre, d3-geo + TopoJSON) were evaluated (research R1, R2) and rejected for this scope: the design's marks are a handful of SVG paths, the map is region-level placement on a simplified outline, and the dataviz method's tooltip, legend and axis rules are easier to meet exactly in ~600 lines of owned SVG than by fighting a library's defaults; a library would add 200 KB to 2 MB to the browser bundle that also ships in the Edge panel. The palette itself is adopted, not invented (the dataviz reference instance).
- **II. Security and tenant isolation**: PASS. The widget query is signed into the manifest scope and re-checked at render exactly as source/operation/resource are today; a window from the client is bounded and applied host-side, never merged into provider params by the module; the batched endpoint is member-gated per organization and the 5-second cache is keyed by tenant; edge widgets stay data-only and are now validated instead of merely shaped; the hosted connector's new tool is read-only and static.
- **III. Scale**: PASS. One request per refresh cycle per viewer, bounded to 40 widgets; per-tenant short cache; rebuild-on-miss keeps the process stateless across restarts (the registry was already per-process; rebuilding from the timeline is what statelessness requires).
- **IV. Event-sourced truth**: PASS. The durable record (`agent.widget.validated`) gains the build inputs it should always have carried; nothing mutable is introduced; viewer window/live choices are explicitly not facts about the incident and stay client-side like layout.
- **V. Agents suggest, humans apply**: not touched; widgets are reads.
- **VI. Monorepo and NestJS**: PASS. New lib under `libs/`, new routes on the existing dashboards controller, guards reused.
- **VII. Test-backed**: PASS. Drift test across every enum copy; validators; palette validator; renderer tests per body; window parsing; gazetteer; batched endpoint integration test; harness canvas check.
- **Integration rule (v1.2.0)**: no new external integration; the docs page is added anyway because the widget catalog is a customer-facing capability.

**Post-design re-check**: unchanged; the senior design review's findings are recorded in research.md R12.

## Project Structure

```text
libs/widget-catalog/                                 # NEW browser-safe lib @landfall/widget-catalog (no deps, no node builtins)
├── src/index.ts
├── src/types.ts            # WidgetType union + per-type data interfaces
├── src/catalog.ts          # WIDGET_CATALOG: purpose, bestFor, dataShape, example, options, queryBacked/dataOnly
├── src/validate.ts         # closed validators per type (moved from dashboard-engine, extended)
├── src/window.ts           # TimeWindow, presets, parse/normalize/bound (7d), formatting
├── src/gazetteer.ts        # AWS regions, edge location codes, cities, countries → lat/lon/label; resolvePlace()
├── src/world.ts            # simplified land polygons + landDots() generator (from the design)
├── src/palette.ts          # series/status/sequential hex values, light and dark
└── test/*.spec.ts          # validators, window, gazetteer, palette validator, catalog completeness
libs/dashboard-engine/src/
├── contracts/widget-contracts.ts   # MODIFIED: re-export from widget-catalog; shapeWidgetData keeps timestamps
├── manifest/manifest.ts            # MODIFIED: Scope.query (params, account, window, groupBy) signed
├── ports/ports.ts                  # MODIFIED: Invocation.window
├── host/host.ts                    # MODIFIED: window threaded; multi-series extraction; per-series transform
├── widget-plan/widget-plan.ts      # MODIFIED: extractSeriesSet (Datapoints, MetricDataResults, Datadog, Prometheus, Loki), timestamps, geo shaping
└── proxy/signals-data-proxy.ts     # MODIFIED: generic window application via OperationDescriptor.window; resolver gets window
libs/signals/src/
├── model/raw.ts                    # MODIFIED: OperationDescriptor.window { start, end, step?, format }
└── plugins/*/                      # MODIFIED: window descriptors on windowable operations (cloudwatch, datadog, prometheus, loki, coralogix, grafana)
apps/core-api/src/
├── dashboards/dashboards.controller.ts   # MODIFIED: POST widgets/data (batched), GET widgets/:id/data?from&to, GET /o/:slug/widgets/catalog
├── dashboards/dashboards.service.ts      # MODIFIED: batched resolve, window, cache, rebuild-on-miss
├── dashboards/dashboards.engine.ts       # MODIFIED: buildAgentWidget carries query; renderWidgetWith(window); ensureModule
├── dashboards/widget-data-cache.ts       # NEW: 5s per-tenant cache
├── dashboards/widget-request.ts          # MODIFIED: full query + window + groupBy; source/operation pairing check
├── dashboards/live-resource-catalog.ts   # MODIFIED: resolver honors the window; per-region demo key
├── diagnosis/diagnosis.service.ts        # MODIFIED: validated event carries build inputs; ctx.widgetCatalog
├── edge/room-state.service.ts (frame)    # MODIFIED: widgetCatalog summary in the context frame
└── mcp-gateway/mcp-gateway.service.ts    # MODIFIED: describe_widget_types read
libs/mcp-gateway/src/tools.ts             # MODIFIED: describe_widget_types descriptor (readOnly)
libs/edge-consolidation/src/{types,events}.ts   # MODIFIED: types from catalog; data validated; invalid → refused
libs/contracts/src/dto/{agent,dashboards}.ts    # MODIFIED: enums from catalog; AddWidgetInputSchema widened
libs/diagnosis-agent/src/
├── tools.mjs                 # MODIFIED: add_widget (query+window+groupBy), describe_widget_types; enum from ctx.widgetCatalog
├── codegen.mjs               # MODIFIED: buildWidgetSpec carries query/window/groupBy
├── system-prompt.mjs         # MODIFIED: catalog-driven widget guidance
└── runner.mjs                # MODIFIED: renderWidgetCatalog(ctx) in the opening message
libs/warroom-ui/src/
├── ds/tokens.css             # MODIFIED: --viz-* tokens (light + dark)
├── widgets/types.ts          # MODIFIED: import from catalog; WidgetVM.window/fetchedAt/refresh state
├── widgets/WidgetCard.tsx    # MODIFIED: badges (live/snapshot/stale/building + updated), window label, refresh action, geo/chart wide
├── widgets/bodies.tsx        # MODIFIED: all bodies rebuilt; GeoBody added
├── widgets/viz/palette.ts    # NEW: series color assignment (fixed order, fold >8)
├── widgets/viz/TimeSeriesChart.tsx   # NEW: axes, ticks, gradient area, legend, crosshair tooltip, thresholds, markers
├── widgets/viz/Sparkline.tsx         # MODIFIED: kept for stat tiles (aspect-correct)
├── widgets/viz/WorldMap.tsx          # NEW: dotted world, points, pulse, labels
├── widgets/widgets.css               # MODIFIED
├── warroom/CanvasToolbar.tsx         # NEW: time range + live controls
├── warroom/state/canvasView.ts       # NEW: per-viewer window/live persistence
├── warroom/hooks/useLiveWidgets.ts   # MODIFIED: batched, windowed, interval, keepPrevious, isFetching
├── warroom/CanvasPanel.tsx           # MODIFIED: toolbar mounted
└── api/warroom.ts                    # MODIFIED: getWidgetsData (batched)
apps/web/src/pages/WarRoomPage.tsx    # MODIFIED: stale widgets kept (last good), refresh state wired
libs/simulation/src/scenarios/cloudfront-5xx.ts   # MODIFIED: per-region 5xxErrorRate series; expectedWidgetKinds += geo
libs/diagnosis-agent/local-harness/checks/dashboard.ts  # MODIFIED: canvas check (ALB widget, per-region chart, geo)
apps/docs/src/pages/canvas/Widgets.tsx + nav.ts + DocsIndex  # NEW docs page
external/landfall-cli (separate repo)  # FOLLOW-UP PR: describe_widget_types tool; share_with_room widget enum from catalog
```

## Phases

- **Phase A (foundation, sequential)**: `libs/widget-catalog` with tests; engine contracts re-exported from it; drift test over every enum copy. Everything else depends on this.
- **Phase B (backend, parallel)**: signed query + window in manifest/host/proxy/plugins; multi-series extraction with timestamps; batched endpoint + cache; rebuild-on-miss; catalog endpoint; edge validation; hosted connector tool.
- **Phase C (agent, parallel)**: `add_widget` widened, `describe_widget_types`, prompt guidance, codegen, widget-request mapping, validated-event build inputs.
- **Phase D (web, parallel)**: tokens, palette assignment, chart, map, bodies, card badges, toolbar, batched live hook, page wiring.
- **Phase E (scenario, harness, docs)**: per-region metrics, harness canvas check, docs page with pictures.
- **Phase F (verification)**: lint, typecheck, unit tests, targeted integration test, harness run on `cloudfront-5xx`, screenshots for the operator's review, PR.

## Complexity Tracking

| Deviation | Why it is needed | Simpler alternative rejected because |
|-----------|------------------|-------------------------------------|
| Hand-rolled SVG chart and map instead of a library | Exact match to the design and the dataviz rules; bundle also ships in the Edge panel | A library still needs the same custom tooltip/legend/threshold work on top, plus its bundle |
| Rebuild-on-miss instead of persisting modules | No migration, no object storage; the template generator is deterministic | Persisting artifacts adds a table and a storage path for something recomputable in ~20 ms |
