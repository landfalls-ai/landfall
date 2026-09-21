# Contract: per-widget windows on the batched data request

`POST /o/:slug/incidents/:incidentId/widgets/data` (existing route; guards unchanged)

## Request

```json
{
  "widgetIds": ["w-5xx", "w-top", "w-lat"],
  "window": { "lookback": "3h" },
  "windows": {
    "w-5xx": { "from": "2026-09-21T14:02:00.000Z", "to": "2026-09-21T14:19:00.000Z" }
  }
}
```

- `windows` is optional. Each key MUST appear in `widgetIds` (else 400 `windows names a widget not
  in widgetIds: <id>`). Each value is a `TimeWindow` (`{lookback}` or `{from,to}`), parsed with the
  same rules as `window` (else 400 `window for <id> rejected: <reason>`).
- A widget with an entry is rendered for that window; every other widget for `window` (or the
  incident window when `window` is absent).
- Cache: the existing per-tenant key already includes the resolved bounds, so overridden and canvas
  reads never collide.

## Response (unchanged shape)

```json
{
  "window": { "from": "…", "to": "…", "label": "last 3h" },
  "fetchedAt": "…",
  "widgets": {
    "w-5xx": { "widgetId": "w-5xx", "status": "rendered", "data": { … }, "window": { "from": "…14:02…", "to": "…14:19…" }, "provenance": { … }, "fetchedAt": "…" },
    "w-top": { "…": "rendered for the batch window" }
  }
}
```

`widgets[id].window` reports the window that widget was actually rendered for; the card labels its
range from it.

## Client (`libs/warroom-ui/src/api/warroom.ts`)

`getWidgetsData(slug, incident, widgetIds, window?, windows?)`; `useLiveWidgets` reads the viewer's
overrides from a ref inside `queryFn` (never from the query key) and sends `windows` restricted to
`ids`; `refetchOne(id)` sends `[id]` with that widget's own window in `windows` when overridden, with
a per-widget sequence token so a superseded response is dropped. Last-good entries are keyed
`widgetId|from..to` for an overridden widget and `widgetId|<canvas windowKey>` otherwise.

## Server-side resolution (`apps/core-api/src/dashboards/live-resource-catalog.ts`)

The mapped CloudWatch route computes `Period` from the requested bounds
(`stepSecondsFor({fromMs, toMs}, 60)`) instead of the fixed 60, so a narrower window gets finer
points; the generic route already does this through `applyWindow` for operations with a step
descriptor.
