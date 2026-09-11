# Contract: GCP Cloud Monitoring `SourcePlugin`

This is an in-process TypeScript interface contract (feature 002's `SourcePlugin`), not a network
API this feature exposes — the network contracts consumed *by* this plugin are Google's own
published REST APIs (the OAuth2 token endpoint, Cloud Monitoring, Cloud Logging), documented below
for the tests/stub to match.

## `SourcePlugin` conformance

```ts
class GcpMonitoringPlugin implements MetricsSource, LogsSource {
  readonly source = 'gcp-monitoring'; // matches SourcePluginFactory.sourceId (data-model.md, R0/S1)
  readonly metrics: MetricsCapability;
  readonly logs: LogsCapability;
  static readonly WINDOWS: Record<string, WindowSpec>;
  operations(): OperationDescriptor[]; // ['discover', 'queryMetrics', 'discoverLogs', 'queryLogs']
  invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult>;
}
```

### `operations()`

| operation | `kind` | description | params | window params |
|---|---|---|---|---|
| `discover` | `metrics` | List available Cloud Monitoring metric descriptors for the project — what exists to query. | `filter` (optional, Monitoring filter syntax) | none |
| `queryMetrics` | `metrics` | Fetch Cloud Monitoring `timeSeries` data for the project. | `filter` (required, Monitoring filter syntax) | `interval.startTime`, `interval.endTime` — GCP's own real, literal param names (no synthesis needed) |
| `discoverLogs` | `logs` | List the log ids with entries in the project — what exists to query. | none required | none |
| `queryLogs` | `logs` | List Cloud Logging entries for the project. | `filter` (optional, Logging query syntax), `pageSize` (optional) | `startTime`, `endTime` — **synthetic** (see "Window synthesis" below) |

### Window synthesis for `queryLogs` (research.md R4, senior review M5)

`LogsCapability.window` is a REQUIRED field (`libs/signals/src/plugins/kinds.ts`: `readonly
window: WindowSpec`, no `?`), and `isLogsSource()`'s runtime guard checks `typeof window ===
'object'` — an `undefined` window (the original draft's design) makes that check false, silently
disabling this plugin's log shaping. `queryLogs` therefore declares SYNTHETIC params `startTime`/
`endTime` (ISO 8601 timestamps, `format: 'iso'`) — NOT a literal Cloud Logging field. `invoke()`'s
dispatch reads them and folds them into the `filter` string as an appended clause,
`timestamp >= "{startTime}" AND timestamp <= "{endTime}"` (ANDed with the caller's own `filter`
when present), before calling `entries:list`; the two synthetic keys are never sent as literal
request-body fields.

### `invoke()` behavior

- Throws on an unknown operation (registry catches into a `partial` envelope — unchanged framework behavior).
- Throws on a transport/provider failure (401/403/5xx/network error) — same graceful-degradation contract every other plugin already has (FR-009/FR-010, User Story 2).
- Never throws on a well-formed provider response, regardless of whether the project has matching data — an empty `timeSeries`/`entries` array is a valid, successful `RawResult`, not a failure.
- Returns the provider's JSON response completely unmodified as `RawResult.raw` (FR-003).

## Upstream network contracts (Google's own APIs — consumed, not produced, by this feature)

### Token exchange (this factory mints its OWN token, independent of `GcpIntegrationAdapter.verify()`'s)

```
POST {token_uri}  (default https://oauth2.googleapis.com/token)
Content-Type: application/x-www-form-urlencoded

grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion={signed RS256 JWT}
```

**Corrected 2026-09-11 (senior review M2 — WRONG FACT, fixed)**: the assertion's claim set is
`{ iss: client_email, scope: 'https://www.googleapis.com/auth/monitoring.read
https://www.googleapis.com/auth/logging.read', aud: token_uri, iat, exp }` — space-delimited,
**NOT** `cloud-platform.read-only` (the original draft's claim, and the scope
`GcpIntegrationAdapter.verify()` itself uses for its own probe). Google's per-method OAuth
authorization tables: `monitoring.googleapis.com`'s `projects.timeSeries.list`/
`projects.metricDescriptors.list` accept ONLY `cloud-platform`, `monitoring`, or `monitoring.read`
— `cloud-platform.read-only` is not among them, so the original scope would 403 on every real
metrics read (this feature's headline capability, FR-005/SC-001). `logging.googleapis.com`'s
`entries.list`/`projects.logs.list` DO accept `cloud-platform.read-only`, but this factory uses
`logging.read` anyway for a consistent, least-privilege scope pair. → `200 { access_token,
expires_in, token_type }` or non-2xx with `{ error, error_description }`.

### Discover / query metrics

```
GET https://monitoring.googleapis.com/v3/projects/{projectId}/metricDescriptors
Authorization: Bearer {access_token}
```
```
GET https://monitoring.googleapis.com/v3/projects/{projectId}/timeSeries?filter={filter}&interval.startTime={startTime}&interval.endTime={endTime}
Authorization: Bearer {access_token}
```
→ `200` with the `timeSeries`/`metricDescriptors` JSON body (see data-model.md), or `401`/`403` (missing `roles/monitoring.viewer`) or other non-2xx.

### Discover Cloud Logging log names

```
GET https://logging.googleapis.com/v2/projects/{projectId}/logs
Authorization: Bearer {access_token}
```
→ `200` with `{ logNames: string[], nextPageToken? }` — "Lists the logs in projects, organizations,
folders, or billing accounts. Only logs that have entries are listed" — or `401`/`403`/other
non-2xx, same host and bearer token as `queryLogs`.

### Query Cloud Logging

```
POST https://logging.googleapis.com/v2/entries:list
Authorization: Bearer {access_token}
Content-Type: application/json

{ "resourceNames": ["projects/{projectId}"], "filter": "{filter AND timestamp clause}", "pageSize": {pageSize} }
```
→ `200 { entries: [...], nextPageToken? }`, or `400` (malformed filter) / `403` (missing
`roles/logging.viewer`) / other non-2xx.

## Test double (R7)

`startGcpStub()` (test-only, `apps/core-api/test/integration/signals.integration-spec.ts`) serves
all three routes above against canned, realistically-shaped fixtures, with
`monitoringBase`/`loggingBase`/token-endpoint overrides threaded through
`GcpMonitoringPluginConfig`/the factory — no real Google Cloud project or service account is
contacted in tests. The JWT assertion is signed with a test-fixture RSA keypair
(`generateKeyPairSync`, mirroring `gcp-adapter.spec.ts`'s existing convention); the stub asserts
the request's `scope` field equals the corrected `monitoring.read logging.read` string, so a
regression to the wrong scope fails in CI rather than only in production.
