# Data Model — Trigger Gateway + Telemetry & Simulation Harness

**Feature**: `002-trigger-telemetry-sim` · **Date**: 2026-07-22

Most of this feature's "data" is **transient/normalized shapes** (signal queries/results, normalized triggers) and **code-defined config** (scenarios), not new persisted tables. The only persisted additions are a per-tenant ingest token and optional eval-run records. Incidents, timeline events, and audit come from feature 001 and are reused.

## Persisted (PostgreSQL)

### Organization (feature 001) — extended
Add one column for automated-trigger authentication:

| Field | Type | Notes |
|---|---|---|
| `triggerIngestTokenHash` | text? | `@map("trigger_ingest_token_hash")` — SHA-256 of the per-tenant ingest token (like `scimTokenHash`). Null = automated triggers disabled. Migration `0008`. |

### TimelineEvent (feature 001) — new event types
No schema change; this feature emits new `type` values onto the existing append-only store (see `contracts/timeline-events.md`): `incident.triggered`, `severity.proposed`, `signal.threshold_crossed`, `change.detected`. Each carries `actorType=system`, `actorId` (the source/adapter), and a `payload` including **provenance** (which query/signal it derived from).

### ScenarioRun / EvalResult *(optional, dev/CI convenience)*
Persisting eval runs is optional; the eval suite can report via test output. If persisted (for a history view later), tenant-scoped:

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `tenantId` | uuid | RLS |
| `scenarioKey` | text | e.g. `cloudfront-5xx` |
| `phase` | enum | `baseline` \| `fault` \| `recovery` |
| `startedAt` / `finishedAt` | timestamptz | |
| `outcome` | jsonb | eval assertions (expected vs observed), pass/fail |

## Transient shapes (not persisted)

### NormalizedTrigger
Parsed from a Datadog webhook, a CloudWatch-alarm (SNS) payload, or a manual trigger, into one shape before creating the incident.
- `source`: `datadog` \| `cloudwatch` \| `manual`
- `tenantId`: resolved from the ingest token (automated) or session (manual)
- `entityHints`: raw identifiers from the payload (distribution id, ARNs, monitor tags)
- `severityHints`: thresholds/priority from the payload
- `occurredAt`, `title`, `rawPayload`

### EntityRef
The resolved thing an incident is about; used to scope signal queries.
- `kind`: e.g. `cloudfront_distribution` \| `alb_target_group` \| `service`
- `id`: e.g. `E123`, an ARN, `web-edge`
- `relations`: resolved chain (distribution → origin ALB → service), best-effort from the payload

### PluginInvocation (input)
A read request to a source plugin — **no normalization**; caller passes the provider operation + params.
- `source`: `datadog` \| `cloudwatch`
- `operation`: the plugin's read op (e.g. `getMetricStatistics`, `filterLogEvents`, `queryMetrics`)
- `params`: operation-specific params (entity ids/dimensions, window, filter, metric name…), shaped for the provider
- `tenantId` (implicit from caller context)

### RawResult (output)
The provider's **raw native response** wrapped in a thin provenance envelope (see `contracts/signals-query.md`).
- `source`, `operation`, `params`, `fetchedAt`
- `raw`: the provider's response **verbatim, un-normalized**
- `partial?` + `error?`: set when the source failed/was unavailable (graceful degradation, FR-010)

### Plugin / PluginRegistry (code, `@landfall/signals`)
- A read-only `SourcePlugin` per provider, exposing `operations()` descriptors + `invoke()`.
- A `PluginRegistry` to `list()` connected plugins (agent picks relevant ones by context) and route `invoke()`.
- The credential-proxy owns the provider clients (creds from the secret store); plugins never expose creds to callers (FR-008). **No** cross-provider `MetricSeries`/`LogEntry`/`ChangeEvent` normalization.

### Scenario (code-defined, `@landfall/simulation`)
A named, versioned, deterministic definition — not a DB row.
- `key`: `cloudfront-5xx`
- `phases`: ordered `baseline → fault → recovery`, each declaring the metric series shapes, log seeds, ALB target-health, change events, and (for fault) the trigger to fire
- `expectations`: the eval assertions (entity, root-cause signals present in the fault window, recovery to baseline)
- Deterministic: timestamps/seeds injected, no wall-clock/random in logic (replayable — SC-008)

## Entity relationships

```text
Trigger (Datadog|CloudWatch|manual)
   └─(normalize + resolve)→ EntityRef, severity
        └─→ Incident (feature 001) ──< TimelineEvent (incident.triggered, severity.proposed,
                                                       signal.threshold_crossed, change.detected)
Caller / (future) sandbox ──PluginInvocation──▶ @landfall/signals credential-proxy ──▶ plugin (Datadog | CloudWatch/AWS→LocalStack)
                                              └──▶ RawResult { source, operation, params, fetchedAt, raw (verbatim) }
Scenario (code) ──▶ simulator ──writes──▶ LocalStack (mock)  ⇢ read back via the adapters
Organization.triggerIngestTokenHash authenticates automated triggers
```

## Traceability
- FR-001..004 → NormalizedTrigger, EntityRef, Organization.triggerIngestTokenHash, Incident/TimelineEvent.
- FR-005..011 → PluginInvocation/RawResult (raw envelope, no normalization), SourcePlugin/PluginRegistry, the credential-proxy (no persisted creds).
- FR-012..017 → Scenario + simulator (LocalStack), deterministic runner.
- FR-018..019 → Scenario.expectations + ScenarioRun/EvalResult (or test output).
- FR-020..021 → new TimelineEvent types with provenance + realtime (feature 001).
