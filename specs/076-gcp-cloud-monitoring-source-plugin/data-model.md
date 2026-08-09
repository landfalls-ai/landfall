# Data Model: GCP Cloud Monitoring Source Plugin

No database schema change (no migration, no new Prisma model) — this feature is entirely new
in-process code (a plugin + a resolver branch + a config-slot type) plus two additive lines on an
existing structural-classification function. The "entities" below are TypeScript interfaces, not
persisted rows.

## `GcpMonitoringPluginConfig` (new — `libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.plugin.ts`)

The connection details `GcpMonitoringPlugin`'s constructor needs. Mirrors `AwsPluginConfig`/`DatadogPluginConfig`/sibling story #278's `AzureMonitorPluginConfig` shape: everything the plugin needs to talk to Google, resolved once by `TenantCredentialResolver.buildRegistry` and never re-derived by the plugin itself.

| Field | Type | Notes |
|---|---|---|
| `accessToken` | `string` | The already-exchanged bearer token, resolved by `buildRegistry` — the plugin never performs the JWT-bearer exchange itself. |
| `projectId` | `string` | The GCP project to query, read from the service-account key's own `project_id` field (research.md R5) — not a separately-entered value. |
| `monitoringBase` | `string?` | Override for `https://monitoring.googleapis.com` — test-only (R7), defaults to the real host. |
| `loggingBase` | `string?` | Override for `https://logging.googleapis.com` — test-only (R7), defaults to the real host. |

No secret (service-account private key) reaches this type — only the bearer token and the (non-secret) project id, held for the plugin's lifetime (bounded by the existing 60s cache entry), matching FR-014.

## `SignalsProxyConfig.gcp` (extended — `libs/signals/src/proxy/proxy.ts`)

One new optional field, `gcp?: GcpMonitoringPluginConfig`, alongside the existing `aws?`/`datadog?` (and sibling story #278's `azure?`). Absent means the organization has not configured GCP (or GCP's token exchange failed) — `createPluginRegistry` simply does not register a GCP plugin, identical in shape to the existing sources.

## `TenantCredentialResolver` additions (`apps/core-api/src/signals/tenant-credential-resolver.ts`)

- `SOURCE_TO_INTEGRATION` gains `gcp: 'gcp'` (source name and integration id coincide, same as `datadog: 'datadog'` and story #278's `azure: 'azure'`).
- `buildRegistry()` gains a `gcp` branch: parses `serviceAccountJson` off the resolved connection config, signs an RS256 JWT-bearer assertion (mirroring `GcpIntegrationAdapter.verify()`'s `signAssertion()`), exchanges it for a bearer token, and on success constructs `GcpMonitoringPlugin` with the resulting token and the key's own `project_id`. A token-exchange failure (bad/revoked key, unreachable token endpoint, non-2xx) returns `{ reason: ... }`, which the existing `resolve()` caller already turns into an `invalid-config` refusal — no new refusal branch needed (R2).

No change to `ResolvedSource` / `RefusedSource` / `SourceResolution` — GCP fits the existing four-outcome shape (`not-configured` / `ambiguous` / `unknown-connection` / `invalid-config` / `ok`) with zero new states.

## `RawResult` payload shapes (provider-native, never normalized)

Two distinct native shapes flow through the unchanged `RawResult<T>` envelope (`source: 'gcp'`), consistent with feature 013's raw-passthrough contract:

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

## `classifyRaw` additions (`libs/dashboard-engine/src/widget-plan/widget-plan.ts`)

Two additive structural-detection branches (R4), ordered alongside the existing checks (and independent of sibling story #278's own two additive branches for Azure — the two stories' branches touch the same function but different, non-overlapping field names, so they merge cleanly in either order):

- `timeSeries[]` present → `'metric-series'`.
- `entries[]` present, with at least one entry carrying `textPayload`, `jsonPayload`, or `severity` → `'log-events'`.

No existing branch is modified; both new checks are pure additions evaluated after the existing ones, so no provider's current classification can change.
