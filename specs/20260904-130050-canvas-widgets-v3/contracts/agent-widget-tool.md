# Contract: the investigator agent's widget tools (`libs/diagnosis-agent/src/tools.mjs`)

## `add_widget`

```js
inputSchema: z.object({
  widgetType: z.enum(ctx.widgetCatalog.types),          // from the catalog; fallback list in the file
  title: z.string(),
  source: z.string(),                                     // as query_metric
  operation: z.string(),
  resource: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),   // verbatim provider params; time params are managed by the window
  connection: z.string().optional(),
  account: z.string().optional(),
  window: z.object({ lookback: z.string() }).or(z.object({ from: z.string(), to: z.string() })).optional(),
  groupBy: z.string().optional(),
  transform: z.enum(['passthrough', 'clamp-negative', 'last-value', 'rate']).default('passthrough'),
  rationale: z.string(),
})
```
- Refused before building when `(source, operation, resource)` is outside scope (same `inScope`
  guard as `query_metric`), when the type is not in the catalog, or when the window is invalid.
- Legacy calls that pass only `resource` keep working: `source`/`operation` default exactly as
  `codegen.mjs` defaults them today (capability prefix, `OP_FOR`).
- Returns the same honest "requested — check_widget_status" string as today.

## `describe_widget_types` (new)

No input. Returns JSON `{ types: [{ type, label, purpose, bestFor, dataShape, options }] }`.

## Opening guidance

`runner.mjs` appends after the scope: "Widget types you can add: <type>: <purpose> (best for ...)"
one line per type, and the rule: put on the canvas the same query you read, with the window you
looked at; use `geo` when values split by region or location; use `stat` for a single current
number; never `last-value` on a chart.

## `AgentWidgetSpec.request` (what `buildWidgetSpec` emits)

`{ query: { source, operation, resource, params?, connection?, account? }, window?, groupBy?, transform }`
