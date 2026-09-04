# Research: War-Room Canvas Widgets v3

Every mechanism claim below was checked against the live source on `dev` @ c1dc0f55.

## R1. Charting: owned SVG, no library

**Decision**: a hand-rolled time-series chart in `libs/warroom-ui/src/widgets/viz/TimeSeriesChart.tsx`
(axes, ticks, gradient area, legend, crosshair tooltip, thresholds, markers) and an aspect-correct
sparkline for stat tiles.

**Rationale**: the design draws exactly these marks; the dataviz method's rules (2px lines, 4px
rounded ends, one axis, crosshair tooltip listing every series, direct labels) are easier to meet
exactly than to coax out of a library. `apps/web` has no charting dependency today and
`@landfall/warroom-ui` is also bundled into the Edge panel (`apps/edge`), so bundle size matters.

**Alternatives considered**: Recharts (SVG, React; ~450 KB, weak crosshair-multi-series tooltip
control, no threshold band primitives), visx (composable but still needs the same custom
assembly), ECharts (2 MB+, canvas, theming fights the token system), D3 directly (a dependency for
scales only; `d3-scale`+`d3-time` would be the only acceptable slice, but a linear time scale and
nice ticks are ~60 lines).

## R2. Map: dotted world from bundled simplified polygons

**Decision**: reuse the design's own simplified land polygons (11 polygons, lon/lat pairs) in
`libs/widget-catalog/src/world.ts`, rasterized into a dot grid at render time (equirectangular,
the design's projection) and drawn as SVG circles; points placed by lon/lat from the gazetteer.

**Rationale**: the design's map is a dot texture, not a navigational map; region-level placement is
all the card needs; no tiles, no network, no TopoJSON payload (world-110m is ~110 KB gzipped and
needs d3-geo). SVG (not canvas) so it is testable with `renderToStaticMarkup` like every other body
and theme tokens apply via CSS.

**Alternatives considered**: Leaflet/MapLibre (tiles, network, 150-600 KB), d3-geo + TopoJSON
(accurate outlines but a dependency and a 110 KB asset for a card that shows 5 to 60 dots).

## R3. Gazetteer scope

**Decision**: a bundled table in `libs/widget-catalog/src/gazetteer.ts`: all current AWS regions
(34), the CloudFront edge location IATA codes that appear in CloudFront logs and Datadog
`aws.cloudfront.*` tags (about 60 common ones: DUB, LHR, FRA, CDG, AMS, IAD, SFO, SEA, NRT, SIN,
SYD, GRU, BOM, ...), GCP and Azure region names (for future sources, cheap), and about 80 major
cities and 60 countries by name and ISO code. `resolvePlace(name)` normalizes case, hyphens and
common suffixes (`-1`, ` (Ireland)`), and returns `{ lat, lon, label }` or `undefined`.

**Rationale**: providers name places three ways (region codes, airport codes, free text); a widget
author should write what their provider wrote. Unresolvable names are surfaced ("unplaced"), never
guessed.

## R4. Where the window lives

**Decision**: `TimeWindow = { lookback: '15m' | '1h' | ... } | { from: ISO, to: ISO }`, parsed and
bounded in `libs/widget-catalog/src/window.ts` (max 7 days, reversed/future refused). It flows:
canvas toolbar → batched request body → `DashboardsService` (bounded) → `renderWidgetWith(...,
window)` → `PanelHost.render({ window })` → `proxy.fetch(ctx, { ..., window })` → either the
canonical resolver (`live-resource-catalog.ts`, which today hardcodes `LOOKBACK_MS`) or the generic
route, where `withWindow(descriptor.window, params, window)` writes the start/end/step params in
the plugin's own names and format. Each plugin declares, per windowable operation, an
`OperationDescriptor.window = { start, end, step?, format: 'date' | 'iso' | 'epoch-s' | 'epoch-ms' | 'epoch-ns' | 'grafana' }`.

**Verified param names**: CloudWatch `getMetricStatistics`/`getMetricData` (`StartTime`/`EndTime`,
Date, `Period`), `filterLogEvents` (`startTime`/`endTime`, epoch ms); Datadog `queryMetrics`
(`from`/`to`, epoch s), `listLogs` (`from`/`to`, RFC3339); Prometheus `rangeQuery`
(`start`/`end`/`step`); Loki `queryRange` (`start`/`end`, ns); Coralogix `query`
(`startDate`/`endDate`, ISO); Grafana `queryDatasource` (`from`/`to`, Grafana strings `now-1h`).

**Rationale**: the plugin is the only place that knows its own parameter vocabulary (the same
principle feature 079 applied to operations); the host stays provider-agnostic. A widget's own
default window is part of its signed `scope.query.window` and is used when the canvas is on
"incident window".

**Alternatives considered**: a per-source switch in the proxy (the drift the `'cloudwatch'`
hardcode already cost once, see `live-data.ts`'s header); letting the module pass time params
(a module must never influence provider params beyond the signed scope).

## R5. Carrying the query in the signed scope

**Decision**: `Scope.query?: { params?, account?, window?, groupBy? }` signed with the manifest.
`mapWidgetRequest` narrows sources/operations/resources to the single triple as today and adds the
query; it now also refuses a source/operation pairing the run scope's capabilities do not advertise
(the same `inScope` rule the read tool applies). The host merges `{ ...scope.query.params, resource }`
into the invocation params; the module still only echoes four integer slots.

**Rationale**: the wall's property is "a module can only name what it was signed for"; the query is
part of what it was signed for. Nothing client-supplied reaches provider params.

## R6. Multi-series with timestamps

**Decision**: `extractSeriesSet(raw)` in `widget-plan.ts` returns
`Array<{ label, unit?, points: Array<{ t: ISO, v }> }>` for: CloudWatch `Datapoints` (one series),
`MetricDataResults[]` (`Label`, `Timestamps`, `Values`), Datadog `series[]` (`scope`/`metric`,
`pointlist` `[ms, v]`), Prometheus/Loki matrix `data.result[]` (`metric` labels joined, `values`
`[s, "v"]`), plain `series: number[]` (index timestamps, legacy). The WASM transform runs per
series over values; timestamps are re-attached (`rate` drops the first point). Up to 8 series are
kept; the rest are folded into `other` (summed) and the fold count reported in `data.folded`.
`groupBy` is a hint the agent passes for providers whose query already splits (kept in the widget
for provenance and labeling; CloudWatch `getMetricData` with several queries is the canonical way to
split by region).

**Rationale**: `extractValues` (`host.ts:44`) loses timestamps and misses `MetricDataResults`, so
today a `getMetricData` widget is empty; the chart cannot draw a time axis without `t`.

## R7. Batched endpoint and cache

**Decision**: `POST /o/:slug/incidents/:id/widgets/data { widgetIds (≤40), window? }` resolves in
parallel (concurrency 6) and returns per-widget results with `fetchedAt` and the effective window.
A `WidgetDataCache` (5 s TTL, key = tenant + moduleId + descriptor + window bucket rounded to 5 s +
connection) dedupes viewers of the same room. `GET widgets/:id/data` stays and accepts `from`/`to`.

**Rationale**: one request per cycle regardless of widget count keeps the production edge limit
(60 per 10 s per IP) far away even at 5-second live; the per-viewer credential wall still runs per
render (the cache is per tenant, which is the authorization boundary the endpoint already enforces).

## R8. Rebuild-on-miss

**Decision**: `agent.widget.validated` gains `build: { intent, scope, transform }`. When
`getAgentWidgetData` finds no manifest for `moduleId`, `DashboardsEngine.ensureModule` rebuilds
through `buildAgentWidget` with those inputs and maps the old id to the new one in memory. Old
events without `build` are rebuilt from the `requested` + `codegen` events (type, transform,
source/operation/resource) which carry enough for the legacy single-key path.

**Verified**: `ModuleRegistry` is a per-process `Map` (`registry.ts:17`); `TemplateCodeGenerator`
is deterministic; `runSelfDebug` is ~20 ms for a template build.

## R9. Live and badge semantics

**Decision**: refresh state is per card: `live` (in the batched cycle and last fetch ok),
`stale` (in the cycle, last fetch failed; last good data kept), `snapshot` (data-only:
`edge.widget`, status, remediation, codeFinding; shows capture time), `building`. The card shows
"updated 12s ago". `useLiveWidgets` keeps previous data during refetch and exposes `isFetching` so
the wall dims cards at 0.6 opacity (dataviz: hold the frame). The 15-second default matches the
existing poll; intervals 5/15/30/60/off.

## R10. Palette

**Decision**: the dataviz reference palette as `--viz-1..8` (light/dark), status `--viz-good/
warning/serious/critical`, sequential `--viz-seq-1..5` (blue 250..650), plus chart chrome
(`--viz-grid`, `--viz-axis`). Landfall's `--rd`/`--gn` stay for chrome; widgets use `--viz-*`. A
test runs the dataviz validator logic (ported: OKLab ΔE, CVD simulation, contrast) over the palette
in both modes so a future brand swap is validated by CI.

## R11. Catalog delivery to the ESM agent

**Decision**: `tools.mjs` cannot import a TypeScript workspace lib (the engine is loaded natively as
ESM by `esm-loader.ts`; no `.mjs` imports `@landfall/*` today). core-api injects `ctx.widgetCatalog`
(the catalog's agent view: type, purpose, bestFor, dataShape, options) when it builds the run
context; `tools.mjs` builds `z.enum` from it with a hardcoded fallback list for the fixture/eval
path, and `describe_widget_types` returns it. `runner.mjs` renders a short catalog summary in the
opening message (like `renderScope`). The drift test lives in `libs/widget-catalog/test` and reads
`tools.mjs`'s fallback list as text.

## R12. Senior design review

Recorded after the review runs (see plan's Constitution Check post-design note).

**Ran 2026-09-04 (independent agent, file:line evidence for every claim). Six must-fix, six should-fix, all adopted:**

1. Two RunContext builders, not one: `diagnosis.service.ts` and `chat-reaction.service.ts` both assemble `ctx`; `verification.service.ts` does not. Fix: one `buildAgentCtx` helper injects `widgetCatalog` in both; `scenario.mjs` keeps the `tools.mjs` fallback list.
2. Chat-initiated widgets were never built (`chat-reaction.service.ts:402` appends an honest `no-data` note and never calls the private `buildAndRenderWidget`). Fix: extract `WidgetBuildService` used by both ports; quickstart step 5 now holds.
3. `widgetId = 'w-' + resource` (`codegen.mjs:45`) collides on generic `${source}/query` resources: one card per source. Fix: id = `w-` + slug(title) + short hash of (query, window, groupBy); attempts and `check_widget_status` keyed by widgetId (resource accepted as a lookup).
4. `moduleId` is `sha256(code.name|tenant)` with `code.name = w-${title}` (`build-pipeline.ts:132`, `template-generator.ts:124`): same-title widgets share a module, and with a signed query one would render the other's. Fix: `WidgetIntent.name = widgetId` feeds the template name; rebuild-on-miss asserts the rebuilt hash equals `validated.sha256` and refuses otherwise. `EphemeralKeyProvider` is per process, so old manifests can never verify; the hash is the cross-process anchor.
5. The proxy cannot read `OperationDescriptor.window` from `TenantPluginRegistry` (`list()`/`get()` throw; `listFor` resolves credentials). Fix: static `OPERATION_WINDOWS` + `windowDescriptorFor(source, operation)` in `@landfall/signals`; param names verified (CloudWatch `StartTime/EndTime` dates, `startTime/endTime` ms; Datadog `from/to` s and RFC3339; Prometheus `start/end/step`; Loki `start/end`; Coralogix `startDate/endDate`; Grafana `from/to`).
6. `mapWidgetRequest` gets only `resources` and skips the check when empty. Fix: it receives `capabilities`, the pairing check applies when they are present, and an empty resource list rejects.
7. `runTransform` spawns a Worker per call. Fix: `runTransformMany` instantiates once and loops; output cap over the total.
8. A single widget render costs two timeline loads and three slug resolves. Fix: the batch reads the timeline once via `getTimelineByTenant` with a type filter. The catalog route needs its own controller (prefix differs). Cache honesty: a hit skips the per-actor render and audit; recorded, keyed by tenant + connection + module + window bucket.
9. `sanitizeWidgetType` coerces unknown to `stat`; refusal belongs in `EdgeService.contribute` (400). The frame is built in `edge/room-state.port.ts` via `assembleFrame`; `ContextFrame` is a plain interface, additive field safe.
10. New MCP read tool touches `ReadToolName`, `READ_TOOLS`, `dispatchTool`, and three tests (`tools.spec.ts`, `mcp-connector.integration-spec.ts`, `tools.test.mjs` `TOOL_NAMES`).
11. `agent-no-widget-mutation.spec.ts` asserts the exact `add_widget` key set; `sandbox-worker` imports `WIDGET_TYPES`; `shapeWidgetData` needs `geo`/`codeFinding` arms.
12. `keepPreviousData` does not keep a per-widget last-good inside a 200; the hook keeps its own last-good map.
13. Env is `VITE_API_BASE`/`VITE_WS_BASE` and `CORE_API_BASE_URL` (harness). Toolbar goes in `CanvasWall`'s `before` slot, not `IncidentSubTabs.trailing`.
16. `partial-data` conflates a refused source with an empty window; the batched result surfaces the provider's `error` text.

## R13. Verification notes (2026-09-04, worktree core-api on port 3002, web on 5174)

- The signed-query pipeline works end to end: the local model's `add_widget` calls carried
  `getMetricStatistics`/`getMetricData` params verbatim, the module rendered them with real
  timestamps, and the batched `POST widgets/data` re-queried every validated widget for
  `{ lookback: '15m' }` in one call (`widget-window-requery: PASS`).
- LocalStack's `GetMetricData` answers five `MetricDataQueries` (one per region) in one call, so
  the demo resolver key and the agent's own per-region read both produce five labeled series; the
  agent built a `geo` widget from that read on its second run.
- Alert dedup (PR #2168) folds a re-triggered scenario into the still-open room, so a second
  harness invocation reports on the previous room's state and its second diagnose returns 409.
  A clean ledger needs the previous room resolved first (or a distinct distribution id).
- The harness's `investigator-contribution-visible` check spawns the operator's brew-installed
  `landfall` binary; its background bridge did not publish the finding within the check's 30 s on
  either run and no contribution reached the server. Outside this feature; recorded for the
  harness owner.
- After the fault phase passes, every region reads normal; the map's points now carry the
  window's peak as detail so the map still tells the story after recovery.
- Chat-built widgets now go through the shared build path: asked in chat for the ALB healthy host
  count as a stat, the agent requested it and it rendered within a minute. Its read named a target
  group ARN that does not exist (and a 2024 time range, which the window overwrote), so the read
  returned no datapoints; that used to render as a stat of 0 with an empty sparkline and now
  renders as "no data in this window" (`isEmptyMetricResult`).

## R14. PR #2180 review round 1 (2026-09-04, four concurrent automated reviews on `b51b3cc`)

Every blocking finding was adopted:

- Loki `streams` results (nanosecond stamps + log lines) no longer reach the series extractor; epoch stamps in s/ms/µs/ns all parse; raw shaping runs inside the host's structured-failure path.
- Last-good data is keyed by widget AND window; with Live off, cards are snapshots and the toolbar reports zero live widgets; a query-backed card whose refresh failed stays on the canvas with its failed badge.
- `codeFinding` is not a data-only type an agent may post (`dataOnlyTypes()` excludes it; the edge path refuses it).
- `check_widget_status(widgetId)` answers for that widget; the retry cap stays per resource.
- `libs/mcp-gateway` declares the (pure) catalog dependency and its no-network test says so.
- The signed member account rides the caller context into the credential proxy.
- `add_widget` checks the EFFECTIVE triple after defaults; the default operation follows what the source advertises.
- Series caps are per type: charts fold at eight, maps keep sixty places (largest last value first), rows keep hundreds.
- The incident window anchors on `incident.triggered` as well as `incident.opened`, else the earliest event in hand.
- Rebuild-on-miss refuses without a recorded hash, and a loaded module whose live scope disagrees with the widget's recorded scope is rebuilt from the widget's own inputs; widget ids (and so module ids) include the incident.
- The chart renders an empty state for empty series and never divides by a zero range; tones handle sets that reach zero or below and single members.
- Unit specs added for `widget-request`, `WidgetDataCache`, `WidgetBuildService`, `DashboardsService.getWidgetsData`, the agent tool cases, the raw-shape edge cases, the window-scoped merge and the chart guards.

Pipeline note for the operator: the `PR-review` routine fired four times on one `pull_request` event (two of its own runs flagged this and applied `needs-human`); the trigger wiring should be checked for duplicate deliveries.

## R15. Follow-ups after the merge (2026-09-04)

- **Investigator-contribution check, root cause.** R13 called this "outside this feature"; it was not.
  The installed CLI runs in bridge mode, whose surface is `share_with_room` with no `post_finding`;
  the harness asked for `post_finding`, the CLI answered a JSON-RPC `unknown tool` error, and the
  harness driver read that error as an empty successful result. Fixed: the driver throws on a
  JSON-RPC error, the check lists the tools and shares through `share_with_room` when that is the
  verb, and waits a full minute for the bridge worker. Re-run on the run-3 room: the shared finding
  landed (gated, as the main-context feature intends) in 2 s and the check passes.
- **Map highlights.** The operator asked why every region on the map was highlighted: the read
  returns one series per edge region and the fault had already recovered, so all five were green.
  The map now keeps healthy places as small quiet markers and highlights only warning, serious and
  critical ones, labeled with their value and listed first in the legend.
- **Local database drift.** The main-context feature's migration 0055 (`admin_admit_enabled`) had
  not been applied to the shared local database, so organization creation returned 500; applied
  with a single `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
