# Widget data contracts

The typed data contracts per WidgetType. A module's `transform` output MUST satisfy the contract for
its widget's `type` before the host-side render shell displays it (FR-012). Contract-invalid data is
rejected and routed into the self-debug loop (D8). Modules produce **data only** — the render shell
is the only markup producer (FR-011, SC-005). Contracts are versioned (semver).

Expressed here informally; implemented as zod / JSON-Schema in `libs/dashboard-engine/contracts`.

## `stat` — a single headline number
```
{ value: number, unit?: string, decimals?: number, delta?: number, trend?: "up"|"down"|"flat" }
```

## `chart` — one or more time series
```
{
  series: Array<{ label: string, unit?: string, decimals?: number,
                  points: Array<{ t: string /* ISO */, v: number }> }>,
  yAxis?: { min?: number, max?: number }
}
```

## `table` — rows of typed cells
```
{ columns: Array<{ key: string, label: string, type: "string"|"number"|"time" }>,
  rows: Array<Record<string, string | number>> }
```

## `logView` — raw log lines (feature-002 raw payloads, minimally shaped)
```
{ lines: Array<{ t?: string, level?: string, message: string, fields?: Record<string, unknown> }>,
  truncated?: boolean }
```

## `timeline` — ordered events (may overlay the incident timeline)
```
{ events: Array<{ t: string, label: string, kind?: string, detail?: string }> }
```

## Validation rules (all types)
- Output size MUST be within `maxOutputBytes` (enforced by the worker; oversized → `output-too-large`).
- All timestamps ISO-8601; all numbers finite (NaN/Infinity → contract-invalid).
- Unknown top-level keys are rejected (contracts are closed) — prevents a module from smuggling
  extra fields toward the renderer.
- The renderer treats all string fields as **text**, never markup (defense-in-depth for SC-005).
