# Contract: New Timeline Event Types (feature 002)

**Requirement**: FR-002, FR-020, FR-021. This feature emits new event `type`s onto feature 001's existing append-only `TimelineEvent` store (no schema change) and they propagate over the existing realtime channel. Every event carries `actorType` and **provenance** (the query/signal it derived from) — no unsourced entries.

Common envelope (existing `TimelineEvent`): `{ id, tenantId, incidentId, seq, type, actorType, actorId, payload, occurredAt }`.

## Event types

### `incident.triggered`
The first event on a triggered incident (FR-002).
- `actorType`: `system`, `actorId`: the source (`datadog` | `cloudwatch` | `manual` | user id)
- `payload`: `{ source, title, entity: {kind,id}, rawSummary, ingest: 'token'|'session' }`

### `severity.proposed`
The auto-proposed severity from the trigger (FR-003).
- `payload`: `{ severity, basis }`  (basis = which payload fields/thresholds drove it — provenance)

### `signal.threshold_crossed`
A monitored signal crossed a defined threshold during a scenario (FR-020).
- `actorType`: `system`, `actorId`: `signals`
- `payload`: `{ metric, entity: {kind,id}, value, threshold, direction: 'above'|'below', window, provenance: { source, query } }`

### `change.detected`
A correlated change (e.g. the "14:32 deploy") surfaced for the incident's entity (FR-020).
- `payload`: `{ changeType: 'deploy'|'config'|'infra', at, entity, summary, provenance: { source } }`

## Ordering, realtime & provenance
- Events are appended in the existing total order per incident (`seq`); read-back and replay are unchanged (feature 001).
- They are delivered to subscribed clients over the existing realtime channel within the < 2 s budget (SC-010, FR-021).
- **Provenance is mandatory**: each derived event's `payload.provenance` links it to the `SignalQuery`/source it came from — satisfying constitution Principle IV (no unsourced assertions).
- All appends here are read-only with respect to external systems — they record *observations*, they do not act.
