# Data Model: Azure Monitor Source Plugin

No database schema change (no migration, no new Prisma model) — this feature is entirely new
in-process code (a plugin + a factory + a proxy-config slot) plus two additive `classifyRaw`
branches. The "entities" below are TypeScript interfaces, not persisted rows.

## `AzureMonitorPluginConfig` (new — `libs/signals/src/plugins/azure-monitor/azure-monitor.plugin.ts`)

| Field | Type | Notes |
|---|---|---|
| `accessToken` | `string` | The already-exchanged **ARM-scoped** bearer token (`scope=https://management.azure.com/.default`), resolved by the factory — the plugin never performs the token exchange itself. |
| `armBase` | `string?` | Override for `https://management.azure.com` — test-only (R7), defaults to the real ARM host. |

**Corrected 2026-09-11 (research.md R3, senior review M1)**: there is only ONE base-URL field and
ONE token. The original draft's `logAnalyticsBase` field is removed — Log Analytics is queried
through the same ARM host (`api/query` route) as everything else, so there is no second host and
no second token audience. No secret (client secret) reaches this type — only the bearer token,
held for the plugin's lifetime (bounded by the existing 60s cache entry), matching FR-014.

## `SignalsProxyConfig.azure` (extended — `libs/signals/src/proxy/proxy.ts`)

One new optional field, `azure?: AzureMonitorPluginConfig` (the key is the factory's `proxyKey`,
`'azure'` — integration-shaped, per research.md R0's S1 correction, not `'azure-monitor'`).
Absent means the organization has not configured Azure (or the token exchange failed).

## `AzureMonitorSourceFactory` (new — `libs/signals/src/plugins/azure-monitor/factory.ts`)

`AzureMonitorSourceFactory implements SourcePluginFactory<AzureMonitorPluginConfig>`:

| Field/method | Value |
|---|---|
| `sourceId` | `'azure-monitor'` (**corrected 2026-09-11, research.md R0/S1** — was `'azure'`; matches the plugin class name, mirrors every other source's `sourceId` convention, and does not claim the whole `azure` integration namespace for one source) |
| `integrationId` | `'azure'` (the stored connection / `IntegrationAdapter.id`) |
| `proxyKey` | `'azure'` (integration-shaped, per #627's M2 lesson — indexes the one stored-connection shape, not the source) |
| `credentialSchema` | zod: `{ tenantId: string (min 1), clientId: string (min 1), clientSecret: string (min 1) }.passthrough()` — the same three keys `AzureIntegrationAdapter.configSchema` already collects |
| `create(pluginConfig, deps?)` | `new AzureMonitorPlugin(pluginConfig, deps?.fetchImpl)` |
| `buildFrom(config, secrets, deps)` | `async`: validates via `credentialSchema` (throws `SourceConfigError('invalid-config', ...)` on the first zod issue); performs the OAuth2 client-credentials token exchange directly (`deps.fetchImpl ?? fetch`, `POST https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token`, `scope=https://management.azure.com/.default`) — no host dependency needed; on a non-2xx or missing `access_token`, throws `SourceConfigError('invalid-config', ...)`; on success, calls `this.create({ accessToken: tok.access_token }, deps)`. |
| `entitlementFlag` | none (not vendor-status-gated) |
| `memberAccounts` | none (Azure has no AWS-Organizations-style member-account concept) |

`TenantCredentialResolver.build()` (unchanged) calls `factory.buildFrom(...)` exactly once per
cache miss and caches the result under `` `${tenantId}|azure-monitor|${connectionId}|${accountId}` ``
for `CREDENTIAL_CACHE_TTL_MS` (60s, FR-013). `SOURCE_TO_INTEGRATION['azure-monitor']` and
`INTEGRATION_TO_SOURCE['azure']` both become their respective values automatically once the
factory is registered — no manual map edit, and no `PRIMARY_SOURCE_OVERRIDES` entry (Azure has a
single source today).

No change to `ResolvedSource`/`RefusedSource`/`SourceResolution` — Azure fits the existing
four-outcome shape with zero new states.

## `AzureMonitorPlugin` capability objects (`libs/signals/src/plugins/kinds.ts`)

`AzureMonitorPlugin implements MetricsSource, LogsSource`, mirroring `CloudWatchPlugin`'s
two-kind-per-class shape (file/constructor shape mirrors `DatadogPlugin`'s `fetch`-based
convention instead — research.md R1/S2):

| Capability | Canonical calls | `window` (`WindowSpec`) | Shape adapter |
|---|---|---|---|
| `metrics: MetricsCapability` | `list` → `invoke('discover', {resourceUri})`; `range` → `invoke('queryMetrics', {resourceUri, metricnames, timespanStart, timespanEnd, interval?})` | `{ start: 'timespanStart', end: 'timespanEnd', format: 'iso' }` — **synthetic params** (research.md R4/M4): `invoke()` composes them into Azure's real combined `timespan=${start}/${end}` string immediately before the HTTP call; they are never sent to Azure literally. | `toSeries(raw)`: maps `value[].timeseries[].data[]` (`.average ?? .total ?? .count ?? .minimum ?? .maximum`, keyed by `.timeStamp`) into one `RawSeries` per `value[]` entry named by `.name.value`; `undefined` for a non-metrics-shaped raw. |
| `logs: LogsCapability` | `streams` → `invoke('discoverLogs', {subscriptionId, resourceGroup, workspaceName})`; `range` → `invoke('queryLogs', {subscriptionId, resourceGroup, workspaceName, query, timespanStart, timespanEnd})` | `{ start: 'timespanStart', end: 'timespanEnd', format: 'iso' }` — same synthetic-param composition as metrics. | `toEntries(raw)`: maps `tables[0].rows[]` (field names from `tables[0].columns[].name`) into `LogEntry[]`, locating a `TimeGenerated`-named column for `t` and joining the remaining columns into `line`; `undefined` for a non-Log-Analytics-shaped raw. |

`static readonly WINDOWS: Record<string, WindowSpec>` carries `queryMetrics`/`queryLogs`'s entries
(`discover`/`discoverLogs` carry NO key at all — omitted, never written as `undefined`, per the
review's nit) and is registered via `registerWindows('azure-monitor', AzureMonitorPlugin.WINDOWS)`
at module load — required for `libs/signals/src/plugins/index.ts`'s barrel to have an effect (R0).

Every operation's `OperationDescriptor.kind`: `discover`/`queryMetrics` → `'metrics'`;
`discoverLogs`/`queryLogs` → `'logs'` (no new `SourceKind` value — both fit the existing
four-value closed vocabulary exactly).

**`discoverLogs`/`queryLogs` share identical addressing** (research.md R3, fixing senior review
S3): both take the same `subscriptionId`/`resourceGroup`/`workspaceName` triple, internally
composed into the workspace's ARM resource path,
`/subscriptions/{subscriptionId}/resourceGroups/{resourceGroup}/providers/Microsoft.OperationalInsights/workspaces/{workspaceName}`
— an agent that just discovered a workspace's tables already holds exactly the parameters needed
to query it, with no separate data-plane GUID lookup in between.

## `RawResult` payload shapes (provider-native, never normalized)

**Azure Monitor metrics** (`queryMetrics`, `discover`):
```
{
  cost: number,
  timespan: string,
  interval: string,
  value: [{
    id: string, type: string, name: { value, localizedValue },
    unit: string,
    timeseries: [{ metadatavalues: [...], data: [{ timeStamp: string, average?: number, total?: number, ... }] }]
  }]
}
```

**Log Analytics query** (`queryLogs`, via the ARM-proxied `api/query` route — research.md R3):
```
{
  tables: [{
    name: string,
    columns: [{ name: string, type: string }],
    rows: unknown[][]
  }]
}
```

**Log Analytics tables list** (`discoverLogs`, ARM "Tables - List"):
```
{
  value: [{
    id: string, name: string, type: string,
    properties: { retentionInDays?: number, totalRetentionInDays?: number, schema?: { name: string, columns?: [...] } }
  }]
}
```

## `classifyRaw` additions (`libs/dashboard-engine/src/widget-plan/widget-plan.ts`) — fallback only

Secondary, defensive fallback — the primary shape-detection mechanism is `AzureMonitorPlugin`'s own
`MetricsCapability.toSeries`/`LogsCapability.toEntries` adapters (above), which
`libs/dashboard-engine/src/host/host.ts` consults first. `classifyRaw` is only reached for a caller
that bypasses the capability object and calls `invoke()` directly. Two additive structural-detection
branches, ordered alongside the existing checks:

- `value[].timeseries[]` present → `'metric-series'`.
- `tables[].columns` + `tables[].rows` present → `'log-events'`.

No existing branch is modified.

## `libs/signals/src/plugins/shape-registry.ts` addition (research.md R9 item 7)

`STATIC_SHAPE_BY_SOURCE['azure-monitor'] = { toSeries: AzureMonitorPlugin.toSeries, toEntries:
AzureMonitorPlugin.toEntries }` — both are pure static functions of `raw` alone, the exact shape
this credential-free registry requires, so the dashboard engine's DI-time-constructed synchronous
render path reaches Azure's shape adapter, not only the async per-tenant path.

## `apps/core-api/src/marketplace/marketplace.service.ts` addition (research.md R9 item 9)

`PLUGIN_BY_INTEGRATION['azure'] = [AzureMonitorPlugin]` — without this, `kindsForIntegration('azure')`
returns `[]` even after FR-015 flips `AzureIntegrationAdapter.capabilities` to include `telemetry`,
showing Azure in the marketplace catalogue with an empty kinds column.
