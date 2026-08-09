# Data Model: Azure Monitor Source Plugin

No database schema change (no migration, no new Prisma model) — this feature is entirely new
in-process code (a plugin + a resolver branch + a config-slot type) plus two additive lines on an
existing structural-classification function. The "entities" below are TypeScript interfaces, not
persisted rows.

## `AzureMonitorPluginConfig` (new — `libs/signals/src/plugins/azure-monitor/azure-monitor.plugin.ts`)

The connection details `AzureMonitorPlugin`'s constructor needs. Mirrors `AwsPluginConfig`/`DatadogPluginConfig`'s shape: everything the plugin needs to talk to Azure, resolved once by `TenantCredentialResolver.buildRegistry` and never re-derived by the plugin itself.

| Field | Type | Notes |
|---|---|---|
| `accessToken` | `string` | The already-exchanged ARM-scoped bearer token (`Bearer <token>`), resolved by `buildRegistry` — the plugin never performs the token exchange itself. |
| `armBase` | `string?` | Override for `https://management.azure.com` — test-only (R7), defaults to the real ARM host. |
| `logAnalyticsBase` | `string?` | Override for `https://api.loganalytics.io` — test-only (R7), defaults to the real host. |

No secret (client secret) reaches this type — only the bearer token, held for the plugin's lifetime (bounded by the existing 60s cache entry), matching FR-014.

## `SignalsProxyConfig.azure` (extended — `libs/signals/src/proxy/proxy.ts`)

One new optional field, `azure?: AzureMonitorPluginConfig`, alongside the existing `aws?`/`datadog?`. Absent means the organization has not configured Azure (or Azure's token exchange failed) — `createPluginRegistry` simply does not register an Azure plugin, identical in shape to the existing two sources.

## `TenantCredentialResolver` additions (`apps/core-api/src/signals/tenant-credential-resolver.ts`)

- `SOURCE_TO_INTEGRATION` gains `azure: 'azure'` (source name and integration id happen to coincide, same as `datadog: 'datadog'`).
- `buildRegistry()` gains an `azure` branch: reads `tenantId`/`clientId`/`clientSecret` off the resolved connection config (the same three keys `AzureIntegrationAdapter.configSchema` already collects), performs the OAuth2 client-credentials token exchange, and on success constructs `AzureMonitorPlugin` with the resulting token. A token-exchange failure (bad secret, unreachable AD endpoint, non-2xx) returns `{ reason: ... }`, which the existing `resolve()` caller already turns into an `invalid-config` refusal — no new refusal branch needed (R2).

No change to `ResolvedSource` / `RefusedSource` / `SourceResolution` — Azure fits the existing four-outcome shape (`not-configured` / `ambiguous` / `unknown-connection` / `invalid-config` / `ok`) with zero new states.

## `RawResult` payload shapes (provider-native, never normalized)

Two distinct native shapes flow through the unchanged `RawResult<T>` envelope (`source: 'azure'`), consistent with feature 013's raw-passthrough contract:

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

**Log Analytics** (`queryLogs`):
```
{
  tables: [{
    name: string,
    columns: [{ name: string, type: string }],
    rows: unknown[][]
  }]
}
```

## `classifyRaw` additions (`libs/dashboard-engine/src/widget-plan/widget-plan.ts`)

Two additive structural-detection branches (R4), ordered alongside the existing CloudWatch/Datadog checks:

- `value[].timeseries[]` present → `'metric-series'`.
- `tables[].columns` + `tables[].rows` present → `'log-events'`.

No existing branch is modified; both new checks are pure additions evaluated after the existing ones, so no provider's current classification can change.
