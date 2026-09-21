# Data model: Canvas widget menu and info view

No new tables, no new timeline event types, no widget contract change. Three client-side shapes and one
server-side read projection.

## 1. `WidgetDetail` (server read projection, `libs/contracts`)

Folded from a widget's `agent.widget.*` events; returned by `GET …/widgets/:widgetId/detail`.

| Field | Type | From |
|---|---|---|
| `widgetId` | string | any event's `payload.widgetId` |
| `type` | WidgetType | `validated.type`, else `requested.widgetType` |
| `title` | string | `requested.title` |
| `rationale` | string? | `requested.rationale` (omitted when empty) |
| `query` | object? | `validated.build.scope`: `{ source, operation, resource, params?, connection?, account?, window?, groupBy? }` (`sources[0]`, `operations[0]`, `resources[0]`, `connectionId`, `query.*`) |
| `window` | `{lookback} \| {from,to}`? | `validated.window` |
| `moduleId` | string? | `validated.moduleId` |
| `sha256` | string? | `validated.sha256` |
| `executor` | `{ kind: 'inprocess' \| 'sandbox-worker' \| 'memory' }` | resolved `WIDGET_EXECUTOR` |
| `seqs` | `{ requested?, validated?, executed?, failed? }` (numbers) | event seqs, for "linked into the timeline" |
| `requestedAt`, `validatedAt`, `executedAt` | ISO? | event `occurredAt` |
| `firstRender` | `{ fetchedAt, window?, provenance, status }`? | `executed` payload |
| `sourceSeqs` | number[]? | `executed.sourceSeqs` |
| `failure` | `{ stage, error }`? | latest `failed` |

Validation: `widgetId` must match `[A-Za-z0-9_.:-]{1,128}` (path param). 404 when no event names it.
Never includes `data` (the batched endpoint owns data).

## 2. `WidgetVM` additions (client, `libs/warroom-ui/src/widgets/types.ts`)

| Field | Type | Set by |
|---|---|---|
| `lastRender?` | `{ fetchedAt?: string; window?: {from,to}; provenance?: { moduleId, hash, pluginCalls: [{source, operation, fetchedAt, partial?}] }; connection?: unknown }` | `mergeLiveWidgets`, from `WidgetDataResult.provenance/window/connection` of the latest cycle |

Existing fields `window`, `pinned`, `versions`, `provenance`, `resource`, `fetchedAt`, `capturedAt`,
`attribution`, `sourceSeqs`, `moduleId` are unchanged and become the panel's inputs.

## 3. `CanvasHidden` (client, per viewer, localStorage)

```
key:   landfall.warroom.canvasHidden.<slug>.<incident>.<scope>
value: { v: 1, ids: string[] }
```

Rules: `pruneHidden(hidden, presentIds)` drops ids not on the canvas (called on save and on load);
protected item ids are never written; corrupt or wrong-version values load as empty.

## 4. Info-view UI state (client, in-memory)

```
infoWidgetId: string | null      // which widget the panel shows
infoReturnFocus: HTMLElement | null  // the ⋯ button to refocus on close
```

Held in `CanvasPanel` (component state), not the global store: the panel belongs to one canvas view.

## 5. Composer prefill (client, `warroomStore`)

```
composerPrefill: { text: string; nonce: number } | null
prefillComposer(text: string): void   // increments nonce
```

## 6. Widget reference token (plain text in chat)

`about widget "<title>" [<widgetId>]: ` — title for people, id for agents. Not parsed by anything in
this feature.

## 7. Flat data table (client, derived)

`flattenWidgetData(type, data) → { columns: string[]; rows: (string | number | null)[][] }`, one arm
per catalogue type (research R9). `toCsv(columns, rows) → string` (RFC-4180 quoting, `\r\n` rows, UTF-8
with BOM so spreadsheets read it).

## State transitions

Menu: `closed → open` (trigger) → `closed` (Escape, outside, Tab, activation). Focus returns to the
trigger on every close.

Panel: `closed → open(A)` → `open(B)` (Info on another card; no close) → `closed` (Escape, close
button, trigger focus restore). Mode is derived from viewport width each render: `docked` (≥ 900px) or
`overlay` (< 900px); switching mode keeps `infoWidgetId`.

Hidden set: `ids ∪ {id}` on Hide; `ids \ {id}` on Show; `∅` on Show all; pruned against present ids
on every canvas projection.
