# Contract: widget data endpoints (core-api)

All under `/o/:slug/incidents/:incidentId`, session-authenticated, `member` on the organization.

## `POST widgets/data` (new, batched)

Request: `{ widgetIds: string[] (1..40), window?: TimeWindow }`

Response `200`:
```json
{
  "window": { "from": "2026-09-04T12:00:00Z", "to": "2026-09-04T13:00:00Z", "label": "last 1h" },
  "fetchedAt": "2026-09-04T13:00:02Z",
  "widgets": {
    "w-cloudwatch-query": { "widgetId": "...", "type": "chart", "status": "rendered", "data": { ... }, "provenance": { ... }, "connection": { ... }, "window": { "from": "...", "to": "..." }, "fetchedAt": "..." },
    "w-other": { "widgetId": "...", "type": "stat", "status": "failed", "error": { "kind": "runtime-throw", "message": "..." } }
  }
}
```
- `status`: `rendered | no-data | failed`; `no-data` means the provider answered with nothing inside the window.
- A window outside the bounds → `400 { message }`; nothing is resolved.
- Unknown widget ids are reported per id as `failed` with `kind: 'not-found'`, the rest still resolve.
- Cached per tenant for 5 s (same widget, same effective window bucket, same connection).

## `GET widgets/:widgetId/data?from&to` (existing, widened)

Same per-widget shape; `from`/`to` optional ISO strings bounded like the batched call.

## `GET /o/:slug/widgets/catalog` (new)

Response: `{ types: WidgetCatalogEntry[] }` — the full catalog (with examples). Static per build.

## Edge context frame (existing `GET .../edge/context/frame`)

Adds `widgetCatalog: { types: Array<{ type, label, purpose, bestFor, dataShape }> }`.
