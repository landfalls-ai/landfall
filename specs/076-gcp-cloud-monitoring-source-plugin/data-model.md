# Data Model: GCP Cloud Monitoring Source Plugin

No database schema change (no migration, no new Prisma model) — this feature is entirely new
in-process code (a plugin + a factory + a proxy-config slot) plus two additive `classifyRaw`
branches. The "entities" below are TypeScript interfaces, not persisted rows.

## `GcpMonitoringPluginConfig` (new — `libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.plugin.ts`)

| Field | Type | Notes |
|---|---|---|
| `accessToken` | `string` | The already-exchanged bearer token, resolved by the factory using the CORRECTED scope (below) — the plugin never performs the JWT-bearer exchange itself. |
| `projectId` | `string` | The GCP project to query, read from the service-account key's own `project_id` field (research.md R5). |
| `monitoringBase` | `string?` | Override for `https://monitoring.googleapis.com` — test-only (R7). |
| `loggingBase` | `string?` | Override for `https://logging.googleapis.com` — test-only (R7). |

No secret (service-account private key) reaches this type — only the bearer token and the
(non-secret) project id, held for the plugin's lifetime (bounded by the existing 60s cache entry),
matching FR-014.

## `SignalsProxyConfig.gcp` (extended — `libs/signals/src/proxy/proxy.ts`)

One new optional field, `gcp?: GcpMonitoringPluginConfig` (the key is the factory's `proxyKey`,
`'gcp'` — integration-shaped, per research.md R0's S1 correction, not `'gcp-monitoring'`).

## `GcpMonitoringSourceFactory` (new — `libs/signals/src/plugins/gcp-monitoring/factory.ts`)

`GcpMonitoringSourceFactory implements SourcePluginFactory<GcpMonitoringPluginConfig>`:

| Field/method | Value |
|---|---|
| `sourceId` | `'gcp-monitoring'` (**corrected 2026-09-11, research.md R0/S1** — was `'gcp'`; matches the plugin class name and doesn't claim the whole `gcp` integration namespace for one source) |
| `integrationId` | `'gcp'` (the stored connection / `IntegrationAdapter.id`) |
| `proxyKey` | `'gcp'` (integration-shaped, per #627's M2 lesson) |
| `credentialSchema` | zod: `{ serviceAccountJson: string (min 1) }.passthrough()` — the one key `GcpIntegrationAdapter.configSchema` already collects |
| `create(pluginConfig, deps?)` | `new GcpMonitoringPlugin(pluginConfig, deps?.fetchImpl)` |
| `buildFrom(config, secrets, deps)` | `async`: validates via `credentialSchema`; `JSON.parse`s `serviceAccountJson` (throws `SourceConfigError('invalid-config', ...)` on malformed JSON or a missing `client_email`/`private_key`); signs an RS256 JWT-bearer assertion whose `scope` claim is **`'https://www.googleapis.com/auth/monitoring.read https://www.googleapis.com/auth/logging.read'`** (space-delimited — **corrected 2026-09-11, research.md R5/M2**, NOT `cloud-platform.read-only`), using `deps.now ?? Date.now`; POSTs it to `token_uri` (`deps.fetchImpl ?? fetch`); on a non-2xx or missing `access_token`, throws `SourceConfigError('invalid-config', ...)`; on success, calls `this.create({ accessToken: tok.access_token, projectId: sa.project_id }, deps)`. |
| `entitlementFlag` | none |
| `memberAccounts` | none |

`TenantCredentialResolver.build()` (unchanged) calls `factory.buildFrom(...)` exactly once per
cache miss and caches the result under `` `${tenantId}|gcp-monitoring|${connectionId}|${accountId}` ``
for `CREDENTIAL_CACHE_TTL_MS` (60s, FR-013). `SOURCE_TO_INTEGRATION['gcp-monitoring']` and
`INTEGRATION_TO_SOURCE['gcp']` both become their respective values automatically once the factory
is registered — no `PRIMARY_SOURCE_OVERRIDES` entry (GCP has a single source today).

**Scope divergence, recorded explicitly (research.md S6)**: `GcpIntegrationAdapter.verify()`
(`libs/integrations`) requests `cloud-platform.read-only` for its own health-check probe; this
factory (`libs/signals`) requests `monitoring.read logging.read` for its own reads — genuinely
different scopes for the same connection, since `libs/signals` cannot import `libs/integrations`
to share one constant. Both files carry a comment cross-referencing the other so this divergence
is never mistaken for a bug by a future reader.

No change to `ResolvedSource`/`RefusedSource`/`SourceResolution` — GCP fits the existing
four-outcome shape with zero new states.

## `GcpMonitoringPlugin` capability objects (`libs/signals/src/plugins/kinds.ts`)

`GcpMonitoringPlugin implements MetricsSource, LogsSource`, mirroring `CloudWatchPlugin`'s
two-kind-per-class shape (file/constructor shape mirrors `DatadogPlugin`'s `fetch`-based
convention instead — research.md R1/S2):

| Capability | Canonical calls | `window` (`WindowSpec`) | Shape adapter |
|---|---|---|---|
| `metrics: MetricsCapability` | `list` → `invoke('discover', {filter?})`; `range` → `invoke('queryMetrics', {filter, 'interval.startTime', 'interval.endTime'})` | `{ start: 'interval.startTime', end: 'interval.endTime', format: 'iso' }` — these are GCP's OWN real, literal query-string param names (`timeSeries.list` genuinely takes two separate `interval.startTime`/`interval.endTime` params — no runtime composition needed, unlike Azure's combined `timespan`). | `toSeries(raw)`: maps `timeSeries[].points[]` (`.value.doubleValue ?? Number(.value.int64Value)`, keyed by `.interval.endTime`) into one `RawSeries` per `timeSeries[]` entry named by `.metric.type`; `undefined` for a non-Cloud-Monitoring-shaped raw. |
| `logs: LogsCapability` | `streams` → `invoke('discoverLogs', {})`; `range` → `invoke('queryLogs', {filter?, startTime, endTime})` | `{ start: 'startTime', end: 'endTime', format: 'iso' }` — **corrected 2026-09-11, research.md R4/M5**: was `undefined` in the original draft, which is a REQUIRED-field violation (`LogsCapability.window` has no `?`) that silently made `isLogsSource()` return `false` for this plugin. `startTime`/`endTime` are SYNTHETIC params (not a literal Cloud Logging field); `invoke()` folds them into the `filter` string as an appended `timestamp >= "{startTime}" AND timestamp <= "{endTime}"` clause. | `toEntries(raw)`: maps `entries[]` into `LogEntry[]` (`t` from `.timestamp`, `line` from `.textPayload ?? JSON.stringify(.jsonPayload)`, `labels` from `.resource.labels`); `undefined` for a non-Cloud-Logging-shaped raw. |

`static readonly WINDOWS: Record<string, WindowSpec>` carries BOTH `queryMetrics` and `queryLogs`
entries (`discover`/`discoverLogs` carry no key — omitted, never `undefined`) and is registered via
`registerWindows('gcp-monitoring', GcpMonitoringPlugin.WINDOWS)` at module load.

Every operation's `OperationDescriptor.kind`: `discover`/`queryMetrics` → `'metrics'`;
`discoverLogs`/`queryLogs` → `'logs'` (no new `SourceKind` value).

## `RawResult` payload shapes (provider-native, never normalized)

**Cloud Monitoring metrics** (`queryMetrics`, `discover`):
```
{
  timeSeries: [{
    metric: { type: string, labels: Record<string,string> },
    resource: { type: string, labels: Record<string,string> },
    metricKind: string, valueType: string,
    points: [{ interval: { startTime, endTime }, value: { doubleValue?: number, int64Value?: string, ... } }]
  }]
}
// discover:
{ metricDescriptors: [{ name, type, metricKind, valueType, unit, description, displayName }] }
```

**Cloud Logging** (`queryLogs`):
```
{
  entries: [{
    logName: string, resource: { type, labels }, timestamp: string, severity: string,
    textPayload?: string, jsonPayload?: Record<string, unknown>
  }],
  nextPageToken?: string
}
```

**Cloud Logging log names list** (`discoverLogs`, `logs.list`):
```
{
  logNames: string[],
  nextPageToken?: string
}
```

## `classifyRaw` additions (`libs/dashboard-engine/src/widget-plan/widget-plan.ts`) — fallback only

Secondary, defensive fallback. Two additive structural-detection branches (independent of, and
non-overlapping with, sibling story #278's own Azure branches):

- `timeSeries[]` present → `'metric-series'`.
- `entries[]` present, with at least one entry carrying `textPayload`, `jsonPayload`, or `severity` → `'log-events'`.

No existing branch is modified.

## `libs/signals/src/plugins/shape-registry.ts` addition (research.md R9 item 7)

`STATIC_SHAPE_BY_SOURCE['gcp-monitoring'] = { toSeries: GcpMonitoringPlugin.toSeries, toEntries:
GcpMonitoringPlugin.toEntries }`.

## `apps/core-api/src/marketplace/marketplace.service.ts` addition (research.md R9 item 9)

`PLUGIN_BY_INTEGRATION['gcp'] = [GcpMonitoringPlugin]` — without this, `kindsForIntegration('gcp')`
returns `[]` even after FR-015 flips `GcpIntegrationAdapter.capabilities` to include `telemetry`.
