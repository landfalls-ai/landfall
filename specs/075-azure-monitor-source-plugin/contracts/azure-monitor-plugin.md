# Contract: Azure Monitor `SourcePlugin`

This is an in-process TypeScript interface contract (feature 002's `SourcePlugin`), not a network
API this feature exposes — the network contracts consumed *by* this plugin are Azure's own
published REST APIs (Azure AD token endpoint, Azure Resource Manager), documented below for the
tests/stub to match.

## `SourcePlugin` conformance

```ts
class AzureMonitorPlugin implements MetricsSource, LogsSource {
  readonly source = 'azure-monitor'; // matches SourcePluginFactory.sourceId (data-model.md, R0/S1)
  readonly metrics: MetricsCapability;
  readonly logs: LogsCapability;
  static readonly WINDOWS: Record<string, WindowSpec>;
  operations(): OperationDescriptor[]; // ['discover', 'queryMetrics', 'discoverLogs', 'queryLogs']
  invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult>;
}
```

**2026-09-11 correction (senior review M1)**: this plugin talks to exactly ONE Azure host —
`management.azure.com` — for all four operations, including Log Analytics queries (see below).
There is no `api.loganalytics.io` call anywhere in this plugin.

### `operations()`

| operation | `kind` | description | params | window params |
|---|---|---|---|---|
| `discover` | `metrics` | List available Azure Monitor metric definitions for a resource — what exists to query. | `resourceUri` (required) | none |
| `queryMetrics` | `metrics` | Fetch Azure Monitor metric time-series data for a resource. | `resourceUri` (required), `metricnames` (required), `interval` (optional, ISO 8601 duration) | `timespanStart`, `timespanEnd` — **synthetic** (see "Window synthesis" below) |
| `discoverLogs` | `logs` | List Log Analytics tables (log categories) with recent data in a workspace — what exists to query. | `subscriptionId`, `resourceGroup`, `workspaceName` (all required) | none |
| `queryLogs` | `logs` | Run a KQL query against a Log Analytics workspace, via Azure Resource Manager. | `subscriptionId`, `resourceGroup`, `workspaceName` (all required, same triple `discoverLogs` takes), `query` (required, KQL) | `timespanStart`, `timespanEnd` — synthetic |

### Window synthesis (research.md R4, senior review M4)

`window.spec.ts` requires a `WindowSpec`'s `start`/`end` strings to appear verbatim as descriptor
param keys, and `applyWindow` always writes exactly two separate keys — there is no representation
for Azure's real, single combined `timespan=<start>/<end>` param in this codebase's window model.
So `queryMetrics`/`queryLogs` declare two SYNTHETIC params, `timespanStart`/`timespanEnd` (ISO 8601
timestamps, `format: 'iso'`) — these are NOT Azure's own literal query-string/body field name.
`invoke()`'s dispatch reads `params.timespanStart`/`params.timespanEnd`, composes Azure's actual
`timespan=${timespanStart}/${timespanEnd}` string, and never forwards the two synthetic keys
themselves to Azure.

### `invoke()` behavior

- Throws on an unknown operation (registry catches into a `partial` envelope — unchanged framework behavior).
- Throws on a transport/provider failure (401/403/5xx/network error) — same graceful-degradation contract every other plugin already has (FR-009/FR-010, User Story 2).
- Never throws on a well-formed provider response, regardless of whether the resource/workspace has data — an empty `value`/`tables` array is a valid, successful `RawResult`, not a failure.
- Returns the provider's JSON response completely unmodified as `RawResult.raw` (FR-003).

## Upstream network contracts (Azure's own APIs — consumed, not produced, by this feature)

### Token exchange (already implemented in `AzureIntegrationAdapter.verify()`, reused here — ONE token, ONE audience, used by all four operations)

```
POST https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&client_id={clientId}&client_secret={clientSecret}&scope=https%3A%2F%2Fmanagement.azure.com%2F.default
```
→ `200 { access_token, expires_in, token_type }` (`aud: https://management.azure.com`) or non-2xx
with `{ error, error_description }`.

### Discover / query metrics

```
GET https://management.azure.com/{resourceUri}/providers/Microsoft.Insights/metricDefinitions?api-version=2018-01-01
Authorization: Bearer {access_token}
```
```
GET https://management.azure.com/{resourceUri}/providers/Microsoft.Insights/metrics?api-version=2018-01-01&metricnames={names}&timespan={timespanStart}/{timespanEnd}&interval={iso8601duration}
Authorization: Bearer {access_token}
```
→ `200` with the metrics/metricDefinitions JSON body (see data-model.md), or `401`/`403` (no ARM access / role missing) or other non-2xx.

### Discover Log Analytics tables

```
GET https://management.azure.com/subscriptions/{subscriptionId}/resourceGroups/{resourceGroup}/providers/Microsoft.OperationalInsights/workspaces/{workspaceName}/tables?api-version=2022-10-01
Authorization: Bearer {access_token}
```
→ `200` with `{ value: [{ id, name, type, properties }] }` (see data-model.md), or `401`/`403`/other non-2xx — same host and bearer token as every other operation.

### Query Log Analytics — via Azure Resource Manager (senior review M1's chosen fix, option (b))

```
POST https://management.azure.com/{workspaceResourceId}/api/query?api-version=2017-10-01
Authorization: Bearer {access_token}   (the SAME ARM-scoped token as every other operation)
Content-Type: application/json

{ "query": "{kql}", "timespan": "{timespanStart}/{timespanEnd}" }
```
where `workspaceResourceId` is
`/subscriptions/{subscriptionId}/resourceGroups/{resourceGroup}/providers/Microsoft.OperationalInsights/workspaces/{workspaceName}`
— the SAME triple `discoverLogs` takes, composed identically.
→ `200 { tables: [...] }`, or `400` (malformed KQL) / `403` (no Log Analytics Reader role) / other non-2xx.

**Why not `api.loganalytics.io` (the original draft's design)**: that host requires a token whose
`aud` claim is `https://api.loganalytics.io`, a DIFFERENT audience from the ARM-scoped token above
— Entra ID tokens are audience-bound at mint time by the `scope` requested, and no role assignment
can make an ARM-audience token accepted there. This route avoids the whole issue: one token, one
audience, one host.

## Test double (R7)

`startAzureStub()` (test-only, `apps/core-api/test/integration/signals.integration-spec.ts`)
serves the token endpoint plus every `armBase`-hosted route above (no separate Log Analytics host)
against canned, realistically-shaped fixtures, with `armBase`/token-endpoint overrides threaded
through `AzureMonitorPluginConfig`/the factory — no real Azure AD tenant is contacted in tests.
