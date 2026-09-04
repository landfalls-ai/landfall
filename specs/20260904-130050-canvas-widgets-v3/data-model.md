# Data Model: War-Room Canvas Widgets v3

## WidgetType (closed set, one source: `@landfall/widget-catalog`)

`stat | chart | table | logView | timeline | geo | codeFinding`

Every other copy (`dashboard-engine` contracts, `contracts/dto/agent.ts`, `contracts/dto/
dashboards.ts`, `edge-consolidation/types.ts`, `warroom-ui/widgets/types.ts`, `tools.mjs` fallback,
the CLI's enum) derives from or is asserted equal to this list by a test.

## WidgetCatalogEntry

| field | type | notes |
|---|---|---|
| type | WidgetType | |
| label | string | "Stat tile", "Time series", "Table", "Log view", "Timeline", "World map", "Code finding" |
| purpose | string | one sentence |
| bestFor | string[] | short phrases the agent matches its finding against |
| dataShape | string | human-readable shape, mirrors the validator |
| example | object | a valid data payload |
| options | { window: boolean; maxSeries?: number; groupBy?: boolean; queryBacked: boolean; dataOnly: boolean } | |
| layout | { wide: boolean; defaultHeight: number } | renderer hint |

## Widget data contracts (closed; unknown keys rejected)

**stat**: `{ value: number; unit?; decimals?; delta?: number; deltaLabel?; trend?: 'up'|'down'|'flat'; tone?: Tone; baseline?: number; baselineLabel?; spark?: number[] }`
`Tone = 'good' | 'warning' | 'serious' | 'critical' | 'neutral'`

**chart**: `{ series: Array<{ label; unit?; decimals?; points: Array<{ t: string /* ISO */; v: number }> }>; yAxis?: { min?; max?; unit?; label? }; thresholds?: Array<{ value: number; label?; tone? }>; markers?: Array<{ t: string; label: string; kind? }>; window?: { from; to }; folded?: number }`
Constraint: at most 8 series after folding; `t` must parse as a date (legacy index strings render on an index axis and are marked).

**table**: `{ columns: Array<{ key; label; type: 'string'|'number'|'time'|'status'|'share' }>; rows: Array<Record<string, string | number | { v: string | number; tone?: Tone }>>; highlightKey? }`
`status` renders a pill (tone from the cell's tone, else inferred: 5xx/`error`/`critical` → critical, 4xx/`warn` → warning, 2xx/`ok`/`healthy` → good); `share` renders a bar with the percentage (0..100).

**logView**: `{ lines: Array<{ t?; level?; message; fields? }>; truncated? }` (unchanged shape; `level` colors, `t` shown)

**timeline**: `{ events: Array<{ t; label; kind?; detail?; correlated?: number | boolean; tone? }> }`

**geo**: `{ points: Array<{ id?; place: string; label?; lat?: number; lon?: number; value?: number; unit?; tone?: Tone; pulse?: boolean; detail? }>; unit?; legend? }`
Server-side (query-backed) and client-side (data-only) resolution of `place` through the gazetteer fills `lat`/`lon` when absent; an unresolved point keeps `lat`/`lon` undefined and is listed as unplaced.

**codeFinding**: `{ codeRef: CodeRef; snippet: { lines: string[]; startLine: number } }` (unchanged; now validated by the shared validator)

## TimeWindow

`{ lookback: string }` (`Nm`, `Nh`, `Nd`) or `{ from: ISO; to: ISO }`. Normalized to `{ fromMs, toMs, label }`.
Rules: `toMs <= now + 60s`, `fromMs < toMs`, `toMs - fromMs <= 7d`, else refused with reason.
Presets: `incident` (incident opened − 30 min → now, capped), `15m`, `1h`, `3h`, `6h`, `24h`, `custom`.

## WidgetQuery (in `AgentWidgetSpec.request` and signed `Scope.query`)

| field | type | notes |
|---|---|---|
| source | string | one of the run scope sources |
| operation | string | must be advertised by that source's capability |
| resource | string | scope resource (provenance key) |
| params | object? | provider params, verbatim, per capability docs; time params are overwritten by the window |
| connection | string? | rides the context (never params), as for reads |
| account | string? | member account under a management connection |
| window | TimeWindow? | the widget's default window |
| groupBy | string? | labeling hint (e.g. `Region`) |

## Widget refresh state (client)

`{ status: 'building' | 'live' | 'stale' | 'snapshot'; fetchedAt?: ISO; error?: string; window?: { from; to; label } }`

## Timeline event changes (additive)

- `agent.widget.requested`: + `query` (WidgetQuery minus params echo? no: full, params are the agent's own words), + `window`
- `agent.widget.validated`: + `build: { intent, scope, transform }` (everything `buildAgentWidget` needs)
- `agent.widget.executed`: + `window: { from, to }`, + `fetchedAt`
- `edge.widget`: `widgetType` from the catalog; `data` validated; `capturedAt`

## Gazetteer entry

`{ key: string (normalized); lat: number; lon: number; label: string; kind: 'aws' | 'gcp' | 'azure' | 'edge' | 'city' | 'country' }`

## Viewer canvas view (localStorage `landfall.warroom.canvasView.{slug}.{incident}`)

`{ v: 1; window: 'incident' | '15m' | '1h' | '3h' | '6h' | '24h' | { from; to }; live: boolean; intervalMs: 5000 | 15000 | 30000 | 60000 }`
