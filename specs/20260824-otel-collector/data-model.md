# Data Model: OpenTelemetry Collector + Prometheus Integration

> **Corrected 2026-08-21** (mandatory senior design review, constitution v1.3.0). The original
> version described a dedup mechanism and a credential model that do not exist in this codebase,
> and put core-api's metrics endpoint on the wrong port. All three are fixed below.

This feature introduces **one** new persisted column (the webhook secret hash, below) and no new
tenant-scoped tables. Everything else is either transient (traces/metrics passing through) or lives
in Prometheus's own local TSDB, never Landfall's own event-sourced data model.

## AlertmanagerWebhookPayload

The body Alertmanager POSTs to `https://api-dev.landfalls.ai/triggers/alertmanager` when a group
fires or resolves — Alertmanager's own standard `webhook_configs` receiver format (schema version
`4`), not something this feature invents.

| Field | Type | Notes |
|---|---|---|
| `version` | string | Alertmanager's payload schema version (`"4"`). Anything else is accepted and ignored rather than 4xx'd — a non-2xx makes Alertmanager retry with backoff. |
| `status` | `"firing" \| "resolved"` | `firing` opens or attaches; `resolved` never opens. |
| `groupKey` | string | Alertmanager's own grouping key — stable across repeat notifications for the same group. **This is the attach identity** (see below). |
| `truncatedAlerts` | number | How many alerts were dropped from `alerts` by `max_alerts`. |
| `receiver` / `groupLabels` / `commonLabels` / `commonAnnotations` / `externalURL` | — | Standard fields; `externalURL` gives a responder a link back. |
| `alerts` | array | The individual alerts in this notification batch. |
| `alerts[].status` | `"firing" \| "resolved"` | Per-alert, may differ from the batch status. |
| `alerts[].labels` | record<string,string> | Includes `alertname` and any rule-defined labels (`severity`, `service`, `job`, …). |
| `alerts[].annotations` | record<string,string> | Human-readable `summary`/`description`, carried into the incident's opening context. |
| `alerts[].startsAt` / `endsAt` | ISO 8601 | Alert lifecycle timestamps. |
| `alerts[].fingerprint` | string | Alertmanager's per-alert identity. |

**Treat the whole body as untrusted, even after the secret check.** This matches
`normalize.ts`'s own posture for every other source: a valid credential proves *who* sent the
webhook, not that its content is trustworthy. In particular no tenant identifier is ever read from
the body — the tenant comes from the guard (see below).

## Attach / dedup identity

**Corrected.** The original draft said dedup happens "by `groupKey` + `alertname` the same way
other sources dedup, via `multi-source.service.ts`". Neither half is true:

- `apps/core-api/src/triggers/multi-source.service.ts` is feature 011's **session-authenticated
  preview** service — `normalize()`, `similar()`, `pageDraft()`. It never creates an incident and
  contains no dedup logic. Incidents are created by `TriggersService`'s private `ingest()` core.
- There is no generic cross-source dedup. Each source brings its own, and there are exactly two
  shapes in the codebase:
  1. **`externalRef`** (PagerDuty, GitHub) — `ExternalTriggerRefSchema` = `{ system, id,
     deliveryId, url? }`, stamped onto the `incident.triggered` payload. `id` is the **attach**
     identity (find the open incident, don't open a second one); `deliveryId` is the separate
     **replay** identity. The per-source webhook service owns the lookup that reads it back.
  2. **A link row** (Opsgenie) — `OpsgenieAlertLink`, `@@unique([tenantId, opsgenieAlertId])`,
     written inside the incident's own transaction via `ingest()`'s `afterCreate` hook precisely so
     no redelivery can land in a window where the incident exists and the link does not.

**Decision for this feature**: use `externalRef`, the lighter of the two, since Alertmanager
already supplies both identities:

```
externalRef = {
  system: 'alertmanager',
  id: <groupKey>,                        // stable across repeat notifications for the group
  deliveryId: <groupKey>:<alerts[0].startsAt or the batch's own hash>,  // per-delivery
  url: <externalURL>,
}
```

A `resolved` batch opens nothing. Whether it also closes or annotates the linked incident is a
product decision left to `/speckit-tasks`; note the Opsgenie precedent deliberately appends a
distinct timeline event rather than changing incident status (`OPSGENIE_ALERT_CLOSED`, and FR-008
of that story explicitly forbids the status change).

## Authentication material (new persisted state)

Per research.md R4, the applicable precedent is Opsgenie's, which means this feature adds:

| Thing | Where | Notes |
|---|---|---|
| `alertmanagerWebhookSecretHash` | a nullable column on `Organization` (Prisma migration) | SHA-256 hex digest only; the raw secret is returned exactly once at issue time and never read back. NULL = the route is inert for that organization, which is the fail-closed default. |
| `resolveOrgByAlertmanagerSecretHash` | `@landfall/persistence` | Must be `SECURITY DEFINER`. A bare `organization.findFirst({...})` here is a **pre-tenant** read and matches zero rows under the FORCE-RLS `landfall_app` role — the exact defect that broke both the ingest-token guard and the Opsgenie guard on live dev. |
| issue/rotate method | `TriggersService`, beside `issueOpsgenieWebhookSecret` | 32 random bytes, hash persisted, raw returned once, audited as `trigger.alertmanager_webhook_secret.issued` (the audit records *that* a secret was issued, never which one). Re-issuing overwrites, with no dual-valid window — same deliberate trade as Opsgenie's. |

**Validation ordering**, matching `opsgenie-webhook.guard.ts`: header present → plausibly sized →
hashed → by-hash tenant lookup. Cheap string/CPU work first so an unauthenticated flood is shed
before it reaches Postgres. Every failure returns the byte-identical, reason-free
`401 {"error":"unauthorized"}`; the reason goes to
`WebhookRejectionAudit.record(source, reason, sourceIp, metadata)`.

## TriggerSource (extended)

`libs/contracts/src/trigger-events.ts` gains **two** additive members, not one:

- `TriggerSourceSchema` gains `'alertmanager'`, alongside `datadog`, `cloudwatch`, `manual`,
  `edge-investigation`, `pagerduty`, `opsgenie`, `coralogix`, `github`, `sentry`.
- `IncidentTriggeredPayloadSchema.ingest` gains `'alertmanager'`, alongside `token`, `session`,
  `sns`, `pagerduty`, `opsgenie`, `github` — a distinct credential with a distinct blast radius
  (it admits Alertmanager payloads only, never the general ingest surface), which is the stated
  reason `opsgenie` is its own member rather than reusing `token`.

`TriggersService`'s `IngestPath` type gains the same member. `libs/triggers/src/types.ts`'s
separate `TriggerSource` union (`datadog | coralogix | grafana | pagerduty`) is **not** touched —
see research.md R5.

## Metric-export endpoints (configuration, not application data)

| Endpoint | Address | Notes |
|---|---|---|
| core-api's direct Prometheus exporter | `core-api:9464/metrics` | **Corrected** from `core-api:3001/metrics`. `PrometheusExporter` runs its **own** HTTP server; `DEFAULT_OPTIONS` is `{ port: 9464, endpoint: '/metrics' }`, overridable only via `OTEL_EXPORTER_PROMETHEUS_PORT` / `OTEL_EXPORTER_PROMETHEUS_HOST`. It is not on the Nest router and not behind Caddy. |
| Collector, republished metrics | `otel-collector:8889/metrics` | The `prometheus` exporter already configured in `deploy/observability/otel-collector-config.yaml`. Carries both OTLP-received metrics and the `spanmetrics`-derived RED metrics. |
| Collector, internal telemetry | `otel-collector:8888/metrics` | Pipeline throughput/drops. Already a scrape job in the existing `prometheus.yml`. |

## Alerting-rule signals (spec.md FR-007's basis)

Not a data model Landfall owns — the Collector's and Prometheus's own standard internal metrics,
used as-is:

- `otelcol_receiver_accepted_spans` / `otelcol_receiver_refused_spans`
- `otelcol_receiver_accepted_metric_points` / `otelcol_receiver_refused_metric_points`
- `otelcol_exporter_send_failed_spans` / `otelcol_exporter_send_failed_metric_points`
- `otelcol_processor_dropped_spans` / `otelcol_processor_dropped_metric_points` (the
  `memory_limiter` processor's own drop counters — the visible half of the backpressure edge case
  in spec.md)
- `up{job="otel-collector"}` / `up{job="core-api"}` / `up{job="otel-collector-internal"}`
- For the application-level rule: the `spanmetrics` connector's
  `traces_spanmetrics_calls_total` (by `http.response.status_code`) and
  `traces_spanmetrics_duration_milliseconds_bucket` — the RED metrics that exist precisely because
  core-api's own instrumentation emits spans rather than hand-rolled counters.
