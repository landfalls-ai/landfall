# Realtime & timeline events

Events the engine emits. Realtime deltas fan out over feature-001's multi-node bus (Redis pub/sub)
to all viewers of an incident; timeline events are appended to the event-sourced incident log
(feature 001) and are the source of truth for the versioned artifact.

All events are tenant-scoped and delivered only to authorized viewers of the incident.

## Realtime channel: `incident.{incidentId}.dashboard`

### `widget.data.updated`
Pushed after a widget's module re-runs (poll cadence or push signal) and produces contract-valid data.
```json
{
  "type": "widget.data.updated",
  "widgetId": "…",
  "version": 3,
  "data": { "…": "conforms to the WidgetType data contract" },
  "stale": false,
  "provenance": { "moduleId": "mod_…", "hash": "sha256:…", "pluginCalls": [ { "source": "cloudwatch", "operation": "getMetricData", "fetchedAt": "…", "partial": false } ] },
  "at": "…"
}
```

### `widget.data.error`
Pushed when a refresh fails; the renderer shows last-good data + an error badge (FR-015). Never removes the widget.
```json
{
  "type": "widget.data.error",
  "widgetId": "…",
  "error": { "kind": "timeout|oom|runtime-throw|scope-denied|contract-invalid|partial-plugin", "message": "…" },
  "stale": true,
  "at": "…"
}
```

### `dashboard.version.changed`
Pushed when a new dashboard version is committed (widget added / code revised / layout reshaped).
```json
{ "type": "dashboard.version.changed", "artifactId": "…", "version": 4, "timelineEventId": "…", "at": "…" }
```

## Timeline events (event-sourced, feature 001)

Appended to the incident timeline with actor + provenance. The artifact is a projection of these.

| Event | When | Payload highlights |
|---|---|---|
| `dashboard.created` | first dashboard for an incident | `artifactId`, `createdBy` |
| `dashboard.version.created` | any change → new version | `version`, `layout`, `widgetIds`, `createdBy` |
| `widget.module.published` | build-pipeline signs + publishes a widget module | `widgetId`, `moduleId`, `hash`, `scope`, `signedBy` |
| `widget.execution.recorded` | each sandbox execution (incl. self-debug attempts) | `widgetId`, `moduleId`, `attempt`, `outcome`, `pluginCalls`, `resourceUsage` |
| `widget.selfdebug.gaveup` | self-debug loop exhausted | `widgetId`, `attempts`, last `error` |

Every `widget.execution.recorded` is also an **audit** entry (actor/action/target/tenant/outcome,
feature 001) — this is how "each widget is traceable to the code + plugin calls that produced it"
(FR-013, SC-007) is satisfied.
