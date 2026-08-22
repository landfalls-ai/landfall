# Data Model: Self-Hosted Loki Log Aggregation

This feature introduces **no new persisted state** — no Prisma migration, no new column, no new
tenant-scoped table. Log data lives in Loki's own local storage (filesystem chunks + TSDB index,
bounded by retention via `compactor.retention_enabled: true`, not `limits_config.retention_period`
alone — research.md R4, corrected by the senior design review), never Landfall's own event-sourced
data model. Incident triggering (User Story 3 ships — research.md R6/R10) reuses the prior
feature's existing `alertmanagerWebhookSecretHash` authentication material verbatim — nothing new
to add there either.

## LokiLogStream

Not a Landfall entity — Loki's own native concept, described here because it's what the signals
plugin (below) queries against. A stream is a unique combination of labels; every log line
belongs to exactly one stream.

| Label | Source | Notes |
|---|---|---|
| `container` | Promtail's `docker_sd_configs` + a relabel rule stripping the leading `/` Docker's API prepends | e.g. `landfall-core-api-1`. The label the `describeLogGroups` operation (below) lists values of. |
| `job` | Same relabel chain, set equal to `container` | Kept for LogQL query ergonomics/consistency with Prometheus's own `job` label vocabulary; not independently meaningful here. |
| (log line content) | The container's raw stdout/stderr line | core-api's lines are its own structured JSON (`{"level":...,"message":...,"context":...,"timestamp":...,"traceId":...,"spanId":...}`) — Loki stores it as opaque text; LogQL's own JSON-parsing pipeline stage can be applied at query time, not ingest time (no schema imposed at write).

## LokiPluginConfig (signals plugin, transient)

The credentialed config the `LokiPlugin` (below) is constructed with per query — never persisted
by the plugin itself; owned by whatever configured the connection (Landfall's own dev instance:
`http://loki:3100` hardcoded in local wiring, matching Prometheus's own dogfooding pattern; a
customer's own Loki: their saved integration config, read back per query the same way Prometheus's
is).

| Field | Type | Notes |
|---|---|---|
| `baseUrl` | string | Origin only; the plugin appends `/loki/api/v1/...` itself — same shape as `PrometheusPluginConfig.baseUrl`. |
| `tenantId` | string, optional | **Added by the senior design review (research.md R11).** Sent as `X-Scope-OrgID` on every request when present. Landfall's own dev instance runs `auth_enabled: false` and needs none; a customer's Loki (including Grafana Cloud's) is frequently multi-tenant and requires one — without this field FR-005 is unshippable for most real-world Loki deployments. |
| `bearerToken` | string, optional | Sent as `Authorization: Bearer`, mirrors Prometheus. |
| `basicAuth` | `{ username, password }`, optional | Mirrors Prometheus; bearer takes precedence when both are present. |

## LokiIntegrationConfig (persisted, per-organization)

Stored the same way every other integration's config is stored (the existing generic
integrations-config mechanism — no new table), keyed by the `loki` integration id.

| Field | Type | Required | Notes |
|---|---|---|---|
| `baseUrl` | url | yes | e.g. `http://loki:3100` for this deployment's own dogfooding; a customer's own Loki has the same reachability caveat already documented for Prometheus (spec.md Assumptions, mirrored here). |
| `tenantId` | text | no | Added by research.md R11 — see `LokiPluginConfig.tenantId` above. |
| `bearerToken` | secret | no | — |
| `basicAuthUsername` | text | no | — |
| `basicAuthPassword` | secret | no | Ignored when a bearer token is set. |

`verify()` MUST call `GET /loki/api/v1/labels` (with whatever auth/tenant headers the submitted
config implies), **not** `/ready` — `/ready` responds before Loki checks tenancy or auth at all,
so a misconfigured `tenantId` would verify as "connected" and then reject every real query, which
is precisely the "configured but unverified" outcome spec.md US2 acceptance scenario 2 forbids
(research.md R11).

## Signal-catalog operations (`LokiPlugin`, research.md R5)

RAW passthrough, same posture as every other plugin in `libs/signals/src/plugins/` — no
cross-provider normalization, `invoke()` throws on an unknown operation or transport failure
(caught into `partial: true` by `PluginRegistry.invoke()`, not by the plugin itself).

| Operation | Loki API called | Reachable via | Notes |
|---|---|---|---|
| `describeLogGroups` | `GET /loki/api/v1/label/<label>/values` (`label` defaults to `container`) | `discover_log_groups` shortcut tool **and** `query_metric` | Deliberately named to match the tool's hardcoded operation name (research.md R5). **Corrected by the senior design review**: the shortcut tool's callback sends `{ logGroupNamePrefix }`, not `{ label }` — the plugin MUST read `logGroupNamePrefix` and filter the returned label values by that prefix, or the agent's filter is silently dropped. A `label` param is accepted separately for direct `query_metric` callers wanting a label other than `container`. |
| `queryRange` | `GET /loki/api/v1/query_range` | `query_metric` (operation param) | The main read path — a LogQL query over a time range (`start`/`end`/`limit`/`direction` params passed through verbatim). Mirrors Prometheus's `rangeQuery` naming. |
| `queryInstant` | `GET /loki/api/v1/query` | `query_metric` | LogQL instant query — e.g. an aggregate count over the current moment, mirrors Prometheus's `instantQuery`. |
| `listLabels` | `GET /loki/api/v1/labels` | `query_metric` | Secondary discovery — which label *names* exist at all, for a caller building a more targeted LogQL query than `describeLogGroups` alone supports. |

## Loki ruler alerting rule (transient — Loki's own config, not Landfall data)

User Story 3 ships (research.md R6/R10). One rule group lives in Loki's own `ruler` config,
evaluated entirely inside Loki, notifying the existing Alertmanager — Landfall never sees Loki's
rule definitions, only the resulting webhook call Alertmanager already makes.

| Field | Notes |
|---|---|
| `ruler.alertmanager_url` | `http://alertmanager:9093` — the same, already-running Alertmanager container from the prior feature. No new Landfall-facing endpoint. |
| `ruler.enable_alertmanager_v2` | **`true` — mandatory, not optional (research.md R10).** Defaults to `false`, which posts to Alertmanager's v1 API; Alertmanager removed the v1 API in v0.27.0, and this stack pins v0.28.1. Left at the default, the rule fires and the notification silently 404s. |
| Rule file location | `<ruler.storage.local.directory>/fake/rules.yml` (research.md R10) — with `auth_enabled: false`, `fake` is the literal tenant id, and Loki's local ruler storage is tenant-scoped on disk. A file at the directory root loads zero rule groups. |
| Rule group | LogQL-based (e.g. elevated `level="error"` line rate for `container="landfall-core-api-1"` over 5m) — worked example in `quickstart.md`. MUST set `service:`/`job:` and `severity:` labels explicitly (see below). |
| Resulting incident provenance | **Alertmanager** (research.md R6) — not a new "Loki" provenance value; matches the existing Prometheus-sourced-incident precedent exactly. |

**Two label requirements the rule itself must satisfy** (research.md R6's verification table) —
these are not Landfall-side code changes, but they are load-bearing for the rule author:
- `normalizeAlertmanager` derives the incident's entity hint from `service`, falling back to
  `job`. Prometheus attaches `job` automatically (from the scrape target); a LogQL aggregation has
  no such default, so the rule MUST set `service:` (or `job:`) explicitly, or the incident opens
  with empty `entityHints`.
- `alertmanagerSeverity` buckets the raw `severity` label, flooring to `sev3` when absent — the
  rule MUST set `severity:` from the same `critical`/`warning` vocabulary the existing
  `prometheus-rules.yml.tftpl` uses.
