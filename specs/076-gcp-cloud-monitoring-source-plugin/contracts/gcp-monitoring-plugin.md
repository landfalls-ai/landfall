# Contract: GCP Cloud Monitoring `SourcePlugin`

This is an in-process TypeScript interface contract (feature 002's `SourcePlugin`), not a network
API this feature exposes — the network contracts consumed *by* this plugin are Google's own
published REST APIs (the OAuth2 token endpoint, Cloud Monitoring, Cloud Logging), documented
below for the tests/stub to match.

## `SourcePlugin` conformance

`GcpMonitoringPlugin implements SourcePlugin`:

```ts
class GcpMonitoringPlugin implements SourcePlugin {
  readonly source = 'gcp';
  operations(): OperationDescriptor[]; // ['discover', 'queryMetrics', 'queryLogs']
  invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult>;
}
```

### `operations()`

| operation | description | params |
|---|---|---|
| `discover` | List available Cloud Monitoring metric descriptors for the project — what exists to query. | `filter` (optional, Monitoring filter syntax) |
| `queryMetrics` | Fetch Cloud Monitoring `timeSeries` data for the project. | `filter` (required, Monitoring filter syntax), `startTime`/`endTime` (required, RFC3339) |
| `queryLogs` | List Cloud Logging entries for the project. | `filter` (optional, Logging query syntax), `pageSize` (optional) |

### `invoke()` behavior

- Throws on an unknown operation (registry catches into a `partial` envelope — unchanged framework behavior).
- Throws on a transport/provider failure (401/403/5xx/network error) — same graceful-degradation contract every other plugin already has (FR-009/FR-010, User Story 2).
- Never throws on a well-formed provider response, regardless of whether the project has matching data — an empty `timeSeries`/`entries` array is a valid, successful `RawResult`, not a failure.
- Returns the provider's JSON response completely unmodified as `RawResult.raw` (FR-003).

## Upstream network contracts (Google's own APIs — consumed, not produced, by this feature)

### Token exchange (already implemented in `GcpIntegrationAdapter.verify()`, reused here)

```
POST {token_uri}  (default https://oauth2.googleapis.com/token)
Content-Type: application/x-www-form-urlencoded

grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion={signed RS256 JWT}
```
The assertion's claim set is `{ iss: client_email, scope: 'https://www.googleapis.com/auth/cloud-platform.read-only', aud: token_uri, iat, exp }`, signed with the service account's `private_key` — identical to `GcpIntegrationAdapter.signAssertion()`. → `200 { access_token, expires_in, token_type }` or non-2xx with `{ error, error_description }`.

### Discover / query metrics

```
GET https://monitoring.googleapis.com/v3/projects/{projectId}/metricDescriptors
Authorization: Bearer {access_token}
```
```
GET https://monitoring.googleapis.com/v3/projects/{projectId}/timeSeries?filter={filter}&interval.startTime={startTime}&interval.endTime={endTime}
Authorization: Bearer {access_token}
```
→ `200` with the `timeSeries`/`metricDescriptors` JSON body (see data-model.md), or `401`/`403` (no viewer role) or other non-2xx.

### Query Cloud Logging

```
POST https://logging.googleapis.com/v2/entries:list
Authorization: Bearer {access_token}
Content-Type: application/json

{ "resourceNames": ["projects/{projectId}"], "filter": "{filter}", "pageSize": {pageSize} }
```
→ `200 { entries: [...], nextPageToken? }`, or `400` (malformed filter) / `403` (no Logs Viewer role) / other non-2xx.

## Test double (R7)

`startGcpStub()` (test-only, `apps/core-api/test/integration/signals.integration-spec.ts`) serves all three routes above against canned, realistically-shaped fixtures, with `monitoringBase`/`loggingBase`/token-endpoint overrides threaded through `GcpMonitoringPluginConfig` / the resolver's `gcp` branch — no real Google Cloud project or service account is contacted in tests. The JWT assertion is signed with a test-fixture RSA keypair (`generateKeyPairSync`, mirroring `gcp-adapter.spec.ts`'s existing convention) — the stub accepts any well-formed request without cryptographically verifying the signature.
