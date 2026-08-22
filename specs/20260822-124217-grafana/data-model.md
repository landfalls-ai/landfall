# Data Model: Self-Hosted Grafana Integration

This feature introduces **no new persisted state** — no Prisma migration, no new column, no new
tenant-scoped table. Grafana's own dashboards/datasources/alerting config live in Grafana's own
storage (a docker named volume, ephemeral, matching every other service on this instance), never
Landfall's own event-sourced data model. Incident triggering (User Story 3 ships — research.md R4)
reuses the existing `alertmanagerWebhookSecretHash` authentication material verbatim — nothing new
to add there either, the same posture the Loki feature already established.

## GrafanaDatasource

Not a Landfall entity — Grafana's own native concept, described here because it's what the signals
plugin (below) discovers and queries against.

| Field | Notes |
|---|---|
| `uid` | Grafana's own stable identifier for the datasource — what a query must reference. |
| `name` | Human-readable name (e.g. "Prometheus"). |
| `type` | Grafana's own datasource type string (e.g. `prometheus`, `loki`, `tempo`, or any third-party plugin type a customer's Grafana has installed). |

## GrafanaPluginConfig (signals plugin, transient)

The credentialed config the `GrafanaPlugin` (below) is constructed with per query — never
persisted by the plugin itself.

| Field | Type | Notes |
|---|---|---|
| `baseUrl` | string | Origin only; the plugin appends `/api/...` itself — same shape as `PrometheusPluginConfig.baseUrl`/`LokiPluginConfig.baseUrl`. |
| `serviceAccountToken` | string | Sent as `Authorization: Bearer <token>` on every request — Grafana's own service-account-token mechanism (research.md R1/R3), not a generic bearer-token field reused from another provider's shape. |

## GrafanaIntegrationConfig (persisted, per-organization)

Stored the same way every other integration's config is stored — no new table, keyed by the
`grafana` integration id.

Field `type` values below are the real `ConfigField['type']` vocabulary
(`libs/integrations/src/types.ts:13` — `'text' | 'secret' | 'url' | 'select'`), verified during the
senior design review.

| Field | Type | Required | Notes |
|---|---|---|---|
| `baseUrl` | `url` | yes | e.g. `http://grafana:3000` for this deployment's own dogfooding; a customer's own Grafana has the same reachability caveat already documented for Prometheus/Loki (spec.md Assumptions). |
| `serviceAccountToken` | `secret` | yes | A Grafana service account token, `Viewer` role recommended (research.md R3 — Grafana itself enforces read-only at this role, independent of what Landfall calls). |

The stored config is read back by `TenantCredentialResolver.buildRegistry()`'s new `grafana` arm as
`config.baseUrl` / `config.serviceAccountToken` (the resolver merges `entry.nonSecrets` and
`entry.secrets` into one flat record before dispatching — `tenant-credential-resolver.ts:342`), so
the wizard's field keys and the plugin config's field names are the same strings by construction,
exactly as they are for `prometheus`/`loki`.

`verify()` MUST call `GET /api/datasources` — **not** `/api/health`, which answers before Grafana
checks the token at all (research.md R2, the identical trap Loki's `verify()` avoided by not using
`/ready`).

## Signal-catalog operations (`GrafanaPlugin`, research.md R5)

RAW passthrough, same posture as every other plugin in `libs/signals/src/plugins/` — no
cross-provider normalization, `invoke()` throws on an unknown operation or transport failure
(caught into `partial: true` by `PluginRegistry.invoke()`, not by the plugin itself). Neither
operation is reachable through a hardcoded shortcut tool (`discover_metrics`/`discover_log_groups`)
— both are reached through the fully generic `query_metric` tool, the same path Coralogix's own
`discover`/`query` operations already use (research.md R5).

| Operation | Grafana API called | Notes |
|---|---|---|
| `listDatasources` | `GET /api/datasources` | Lists configured datasources (uid/name/type) — the discovery step before `queryDatasource`. |
| `queryDatasource` | `POST /api/ds/query` | Proxies a query through Grafana to a named datasource UID. Returns Grafana's own **Data Frame** JSON verbatim (research.md R1) — a real, structural difference from Prometheus's/Loki's own native-API passthrough shapes, documented in the operation's own description so the agent isn't surprised by it. |

## Grafana "Alertmanager" contact point (transient — Grafana's own config, not Landfall data)

User Story 3 ships (research.md R4 — the decisive live test of this feature). One contact point
lives in Grafana's own alerting config, notifying the existing Alertmanager — Landfall never sees
Grafana's alert-rule definitions, only the resulting ingestion call Alertmanager already accepts.

| Field | Notes |
|---|---|
| Contact point type | `prometheus-alertmanager` (Grafana's own name for this integration — labeled "Alertmanager" in its UI) |
| `settings.url` | `http://alertmanager:9093` — the same, already-running Alertmanager container from the OTel Collector and Loki features. No new Landfall-facing endpoint. |
| Delivery mechanism | Grafana pushes the raw fired-alert array directly into Alertmanager's own `/api/v2/alerts` ingestion endpoint (confirmed live — research.md R4) — **not** a webhook call to a URL Landfall controls, despite Grafana's UI grouping this contact point type alongside webhook-shaped integrations. |
| Resulting incident provenance | **Alertmanager** — not a new "Grafana" provenance value, for the same reason a Loki-rule-sourced incident already reads "Alertmanager": Alertmanager is the actual, authenticated caller of Landfall's webhook in every case. |

**Three requirements the alert rule itself must satisfy** (research.md R4, corrected and extended
by the senior design review):
- The rule MUST set a `service:` label explicitly. Grafana's own reserved labels are `alertname`
  (the rule title) and `grafana_folder`; it adds no `service`. But `normalizeAlertmanager`
  (`normalize.ts:461-466`) falls back through `commonLabels.service` → `groupLabels.service` →
  `commonLabels.job` → `groupLabels.job` → `firstAlertLabels.job`, and a Grafana rule querying a
  Prometheus-type datasource propagates that series' labels — including `job` — onto its alert
  instances. So an unset `service` does not reliably produce *no* hint; it produces a
  series-shape-dependent one the rule author never chose. Setting it explicitly is what makes the
  entity hint deterministic.
- The rule MUST set a `severity:` label from the same `critical`/`warning` vocabulary the existing
  Prometheus/Loki rules use. This one genuinely has no fallback — `alertmanagerSeverity('')` returns
  `SEV-3` with basis `alertmanager severity=unknown` (`libs/triggers/src/alertmanager.ts:33-36`).
- The rule's **title** MUST be distinct from every existing Prometheus/Loki rule name. Alertmanager
  groups on `alertname`, and `findAlertmanagerIncidentByGroupKey` (`triggers.service.ts:407-426`)
  matches `groupKey` with no open/closed predicate — so a shared name permanently attaches the
  Grafana-sourced alert to the other engine's incident instead of opening its own
  (contracts/grafana-alertmanager-triggering.md).
