# Contract: Azure Monitor `SourcePlugin`

This is an in-process TypeScript interface contract (feature 002's `SourcePlugin`), not a network
API this feature exposes — the network contracts consumed *by* this plugin are Azure's own
published REST APIs (Azure AD token endpoint, Azure Resource Manager, Log Analytics), documented
below for the tests/stub to match.

## `SourcePlugin` conformance

`AzureMonitorPlugin implements SourcePlugin`:

```ts
class AzureMonitorPlugin implements SourcePlugin {
  readonly source = 'azure';
  operations(): OperationDescriptor[]; // ['discover', 'queryMetrics', 'queryLogs']
  invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult>;
}
```

### `operations()`

| operation | description | params |
|---|---|---|
| `discover` | List available Azure Monitor metric definitions for a resource — what exists to query. | `resourceUri` (required) |
| `queryMetrics` | Fetch Azure Monitor metric time-series data for a resource. | `resourceUri` (required), `metricnames` (required), `timespan` (required, ISO 8601 interval), `interval` (optional, ISO 8601 duration) |
| `queryLogs` | Run a KQL query against a Log Analytics workspace. | `workspaceId` (required), `query` (required, KQL), `timespan` (optional, ISO 8601 interval) |

### `invoke()` behavior

- Throws on an unknown operation (registry catches into a `partial` envelope — unchanged framework behavior).
- Throws on a transport/provider failure (401/403/5xx/network error) — same graceful-degradation contract every other plugin already has (FR-009/FR-010, User Story 2).
- Never throws on a well-formed provider response, regardless of whether the resource/workspace has data — an empty `value`/`tables` array is a valid, successful `RawResult`, not a failure.
- Returns the provider's JSON response completely unmodified as `RawResult.raw` (FR-003).

## Upstream network contracts (Azure's own APIs — consumed, not produced, by this feature)

### Token exchange (already implemented in `AzureIntegrationAdapter.verify()`, reused here)

```
POST https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&client_id={clientId}&client_secret={clientSecret}&scope=https%3A%2F%2Fmanagement.azure.com%2F.default
```
→ `200 { access_token, expires_in, token_type }` or non-2xx with `{ error, error_description }`.

### Discover / query metrics

```
GET https://management.azure.com/{resourceUri}/providers/Microsoft.Insights/metricDefinitions?api-version=2018-01-01
Authorization: Bearer {access_token}
```
```
GET https://management.azure.com/{resourceUri}/providers/Microsoft.Insights/metrics?api-version=2018-01-01&metricnames={names}&timespan={iso8601interval}&interval={iso8601duration}
Authorization: Bearer {access_token}
```
→ `200` with the metrics/metricDefinitions JSON body (see data-model.md), or `401`/`403` (no ARM access / role missing) or other non-2xx.

### Query Log Analytics

```
POST https://api.loganalytics.io/v1/workspaces/{workspaceId}/query
Authorization: Bearer {access_token}
Content-Type: application/json

{ "query": "{kql}", "timespan": "{iso8601interval}" }
```
→ `200 { tables: [...] }`, or `400` (malformed KQL) / `403` (no Log Analytics Reader role) / other non-2xx.

## Test double (R7)

`startAzureStub()` (test-only, `apps/core-api/test/integration/signals.integration-spec.ts`) serves all three routes above against canned, realistically-shaped fixtures, with `armBase`/`logAnalyticsBase`/token-endpoint overrides threaded through `AzureMonitorPluginConfig` / the resolver's Azure branch — no real Azure AD tenant or subscription is contacted in tests.
