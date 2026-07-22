# Data Model: Live Canvas Data (005)

No new database tables. All state is event-sourced on the incident timeline
(`IncidentsService`, Postgres). This document defines the in-flight shapes and the timeline event
vocabulary the canvas projects from.

## Entities

### Widget Request (agent-emitted, UI-level)
Produced by the Diagnosis Agent's `add_widget` tool (`libs/diagnosis-agent/src/codegen.mjs buildWidgetSpec`).
- `widgetId: string` — stable id derived from resource slug (`w-<resource-slug>`).
- `type: 'chart'|'stat'|'table'|'logView'|'timeline'`.
- `title: string`.
- `request.query: { source: string, operation: string, resource: string }` — operation names aligned to
  the engine ABI (`getMetricData` for chart/stat/table, `filterLogEvents` for logView/timeline).
- `request.transform: 'passthrough'|'clamp-negative'|'last-value'|'rate'`.
- `rationale: string`; `provenance: { resource: string }`.
- Constraint: `resource` MUST be in the run's scope (`ctx.scope.resources`) or the request is REJECTED
  before any engine call (read-only scope boundary, FR-010).

### WidgetIntent + Scope + Descriptor (engine-facing, derived)
The mapper (`dashboards/widget-request.ts`) converts a Widget Request into engine inputs:
- `WidgetIntent { type: WidgetType, title?: string, question: string }` (reuse `ports.ts`).
- `Scope { sources: string[], operations: string[], resources: string[] }` — the *narrowed* scope for
  THIS widget (single source/operation/resource), a subset of the run scope. Signed into the manifest.
- `DescriptorConfig { sourceId, operationId, resourceId, tenantId }` — resolved slot indices via
  `abi.ts resolveSource/Operation/Resource`. The descriptor is written by the WASM `build_query`, but
  tenant/scope are enforced host-side from the verified session, never from these slots (FR-010/011).

### Widget Data Result (executed, contract-conforming)
Output of `PanelHost.render` → `shapeWidgetData`/`validateWidgetData`.
- `data: Record<string, unknown>` — per-type closed contract (chart→`{series:[{label,points:[{t,v}]}]}`,
  stat→`{value}`, table/logView/timeline shapes) — all strings treated as text (XSS foreclosure).
- `provenance: { source, operation, resource, window, moduleId, sha256 }` — what produced the data.
- `resourceUsage: { ... }`; on failure `error: string` instead of `data`. Never hand-authored.

### Widget (canvas item, projected)
Projected from the lifecycle events for one incident:
- identity (`widgetId`, `moduleId`), `type`, `title`, `provenance`,
- `status: 'pending'|'rendered'|'no-data'|'failed'|'refreshing'`,
- `lastResult: WidgetDataResult | null`, `lastRefreshedAt`, `lastError`.

## Timeline Event Vocabulary (FR-008)

Appended via `appendSystemEvent(slug, incidentId, {type, expectedSeq, payload}, 'diagnosis-agent')`.
`actorType='system'`, `actorId='diagnosis-agent'`. These pass through `applyEvent`'s forward-compatible
default (not folded into core incident state) and are projected by the canvas.

| Event type | When | Key payload |
|------------|------|-------------|
| `agent.widget.requested` | agent calls add_widget | `{ widgetId, widgetType, title, resource, rationale }` |
| `agent.widget.codegen` | template WAT generated | `{ widgetId, moduleName, transform }` |
| `agent.widget.validated` | build passed allowlist+ABI | `{ widgetId, moduleId, sha256 }` |
| `agent.widget.signed` | manifest signed into registry | `{ widgetId, moduleId, sha256, keyId }` |
| `agent.widget.executed` | first render produced data | `{ widgetId, moduleId, provenance, points }` |
| `agent.widget.rendered` | shown on canvas | `{ widgetId, moduleId, type }` |
| `agent.widget.refreshed` | live re-resolution updated values | `{ widgetId, moduleId, at, changed }` |
| `agent.widget.failed` | validate/execute/self-debug gave up | `{ widgetId, stage, error }` |

Notes:
- `agent.widget.requested` gains `moduleId` once built (or a follow-up `validated` carries it) so the
  web can fetch executed data from `GET widgets/:widgetId/data`.
- The sequence requested→…→failed for a given `widgetId` fully reconstructs that widget's status
  (FR-009). No data values are frozen into events except a small `points` sample for provenance/eval;
  the authoritative data is always re-resolved live at view time (D3).

## State transitions (per widget)

```
requested → codegen → validated → signed → executed → rendered ⇄ refreshing → rendered
      │         │          │          │         │
      └─────────┴──────────┴──────────┴─────────┴──────────────→ failed (with stage+error)
                                                 └→ no-data (valid empty result for window)
```
`failed` and `no-data` are terminal-until-next-request/refresh; neither shows fabricated values.
