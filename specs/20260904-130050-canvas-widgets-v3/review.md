# Deep review: war-room canvas widgets (as of `dev` @ c1dc0f55, 2026-09-04)

Reviewed against the Claude Design "War Room" mockup (`War Room.dc.html`, project
658df7b9) and the dataviz method. Every claim below was checked against the live
source, not against prose in earlier specs. File references are relative to the repo root.

## What the design shows that the app does not

The mockup's canvas is seven cards: four KPI tiles (uppercase label, delta pill, hero number in a
status color, baseline line, sparkline), a time-series chart (gradient area under a red line, hairline
grid, a dashed amber alert threshold at 5%, a dashed deploy marker with a pill label, a pulsing "now"
dot, x-axis ticks, "last 45 min · auto-refresh 5s" in the head), a hypothesis card, an edge/origin
geography card (dotted world map on a canvas, PoPs colored red/amber/green, pulse ring on the failing
region, per-region legend row under the map), a recent-changes list (time, kind badge, correlated pill),
and a top-error-URLs table (status-code pill, right-aligned count, share bar). The app renders none of
the chart chrome, has no map, no threshold or deploy markers, no time labels, no delta pills with a
baseline, and no share bars.

## Findings, ranked

### 1. The widget request cannot carry a query (blocker for anything beyond the demo)

`add_widget` (`libs/diagnosis-agent/src/tools.mjs:212`) accepts only `resource` + `transform`. The
signed module's `build_query` echoes four integer slots (`template-generator.ts`), and `PanelHost`
fetches `{ source, operation, params: { resource } }` (`host.ts:157`). Only the resolver in
`apps/core-api/src/dashboards/live-resource-catalog.ts` turns a resource into real provider params, and
it knows exactly eight demo keys. Since feature 112, the run scope's resources are generic
(`cloudwatch/query`, `datadog/query`, ...), so a widget on any real resource sends the bare key to the
provider and comes back `no-data`. Meanwhile `query_metric` (`tools.mjs:90`) accepts free-form
`params`, so the agent can read data it cannot chart. The widget spec must carry the same
source/operation/params/connection as the read, signed into the module scope.

### 2. Time is not a dimension anywhere

- No time-range control on the canvas or a card (grep for range/lookback/picker: nothing).
- The window is a constant three hours at fetch time (`live-resource-catalog.ts:23`, and again in
  `diagnosis/live-data.ts:31`), invisible to the viewer.
- Chart points carry the array index, not a timestamp: `points: s.map((v, i) => ({ t: String(i), v }))`
  in both `widget-contracts.ts:120` and `widget-plan.ts:80`; `Sparkline` ignores `t` entirely.
- `extractValues` (`host.ts:44`) drops timestamps and handles `Datapoints` but not
  `MetricDataResults`, so a `getMetricData` widget (the operation `codegen.mjs:8` picks for every
  chart/stat/table) produces an empty series even when the provider answered.

### 3. "Live" is a per-widget 15-second poll for some widgets, and the badge has lied before

`useLiveWidgets.ts` polls `GET widgets/:id/data` every 15s, one request per widget, only for widgets
with a `moduleId`. Data-only widgets (edge, status, remediation, code finding) never refresh and the
card says "rendered · not live" (the comment in `WidgetCard.tsx:48` records incident #27 showing a
"live" badge on 28-minute-stale data). There is no last-updated time, no refetch indicator, no manual
refresh, no interval control. `dashboard.widget.data` is handled in `useDashboardStream.ts:42` but
nothing emits it; `refresh.ts` (`WidgetRefresher`, `startPolling`) is imported only by its own test.
Per-widget polling also multiplies requests against the production edge limit (60 per 10s per IP,
see the 2026-08-24 429-storm diagnosis).

### 4. Every widget dies on restart

`ModuleRegistry` is an in-memory `Map` (`libs/dashboard-engine/src/registry/registry.ts:17`) and
`DashboardsEngine` owns one per process. After a core-api restart or deploy, `getAgentWidgetData`
finds the durable `moduleId` on the timeline, `PanelHost.render` returns `scope-denied: unknown
module`, and the live poll flips every historical widget to `failed`, which `WarRoomPage.tsx:212`
then hides from the canvas. The template code generator is deterministic, and the timeline already
records everything needed to rebuild (type, transform, source/operation/resource), so a
rebuild-on-miss closes this without a persistence migration.

### 5. Color is two values chosen by title substring

`accentFor` (`WidgetCard.tsx:64`): red if the title contains "5xx" or "error", else `--am`, which is
`#6e6e6e` gray in v2 tokens. Second and third series are `--t3` (muted gray), the third dashed.
There is no categorical palette, no status ramp, no sequential ramp, no contrast validation, and
the stat value inherits the same substring color. The design itself is deliberately monochrome
chrome with colored data; the app is monochrome data.

### 6. Chart renderer is a 67-line sparkline

`Sparkline.tsx`: fixed `viewBox 0 0 420 h` with `preserveAspectRatio="none"` (strokes and text
stretch), no axes, no ticks, no tooltip, no legend beyond a swatch row, three-series cap, min/max
domain with no zero baseline, no thresholds or markers. `ChartBody` truncates to three series.

### 7. Five copies of the type enum, one type only the renderer knows

`WIDGET_TYPES` in `widget-contracts.ts:15` (5 values) vs `contracts/dto/agent.ts:16` (6),
`contracts/dto/dashboards.ts:5` (5), `tools.mjs:232` (5, the enforced one), `edge-consolidation
/types.ts:65` (4), `warroom-ui/widgets/types.ts:7` (5) and the CLI's `post_widget` enum (4).
`codeFinding` is rendered by `WidgetCard` and emitted by `code-finding-widget-events.ts` but
`validateWidgetData('codeFinding', ...)` says "unknown widget type". Nothing describes what each
type is for: the agent's only guidance is two sentences in `system-prompt.mjs:28-36`, and no MCP
surface (CLI bridge, hosted connector) can enumerate types or their data shapes.

### 8. No geographic widget, no region data

No `geo`/`map` type, no coordinates anywhere in `libs/signals` or the engine, no region-aware
metric in the simulation (`cloudfront-5xx.ts` emits `Region: Global` only; regions appear only as
text in log lines). The design's most distinctive card cannot be produced by any path.

### 9. Smaller defects

- `TableBody` caps at 8 rows and `LogViewBody` at 20 with no way to see more; `TimelineBody` slices
  the timestamp string by position (`String(e.t).slice(11, 19)`).
- `shapeWidgetData('table', ...)` labels columns `#`/`value`; `widget-plan.ts` types columns as
  `'text'`, which the browser contract does not define (`'string' | 'number' | 'time'`).
- `flexFor` gives charts `2 1 440px` and everything else `1.5 1 340px`; there is no notion of a
  wide map card. Layout is per-viewer localStorage (fine), but a card's height is not remembered
  for a type.
- `dataContractRef: \`${type}@1\`` is written and never read.
- The `POST /widget-data` capability-token wall (feature 046) has no caller of `mint()`.
- The `stat` contract has no baseline, spark, or delta label; the design's tile needs all three.
- `LogViewBody` ignores `level` and `t`; the `## ` header convention is overloaded onto log lines
  for the remediation widget.
- No renderer test covers any body except `CodeFindingBody`; `Sparkline` and `accentFor` have none.

## What is sound and should be kept

- The credential wall (signed manifest, descriptor re-check against the signed scope, tenant from
  the verified session) is correct and is the reason widgets can be trusted. This feature widens
  what the signed scope carries; it does not bypass the wall.
- Event-sourcing of widgets on the timeline (`agent.widget.*`, `edge.widget`, `widget.pinned`).
- The raw-shape planner (`widget-plan.ts`) is the right place to turn provider payloads into
  contract data; it needs timestamps, multi-series and geo, not a rewrite.
- The dnd-kit sortable wall with per-viewer layout.
- `deriveWidgetBuild` and the one-line chat indicator from PR #2166.
- Data-only edge widgets stay data-only (never resolved server-side); they gain the same
  renderer and the same catalog, nothing else.
