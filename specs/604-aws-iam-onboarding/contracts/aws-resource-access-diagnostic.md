# Contract: AWS post-connect resource-access diagnostic (Story 5 / issue #609)

## `POST /o/:slug/integrations/aws/connections/:connectionId/resource-access-check`

Runs live against the named connection's **already-saved, already-authenticating** role. Never
called automatically by `configure()`/`addConnection()`/`healthCheck()` (FR-025).

**Request body**: none (`{}`).

**Response 200**:

```jsonc
{
  "checkedAt": "2026-09-10T12:00:00.000Z",
  "metrics": { "reachable": true },
  "logs": { "reachable": false, "error": "User: arn:aws:sts::111122223333:assumed-role/landfall-readonly/landfall-telemetry-read is not authorized to perform: logs:DescribeLogGroups ..." }
}
```

**Response 404**: `connectionId` does not exist or is not `configured:true` for this organization —
matches the existing `resolveConnection` `unknown-connection`/`not-configured` shape other
connection-scoped routes already return.

**Response 409**: the connection does not currently authenticate at all (`AwsIntegrationAdapter
.verify()` against the connection's stored config fails). The diagnostic MUST NOT report both
capabilities as `blocked` in this case — spec Edge Cases explicitly calls out that doing so would
misrepresent an authentication failure as a permissions problem. Implementation calls
`AwsIntegrationAdapter.verify(effective, { tenantId })` directly (the exact call `verify()`/
`healthCheck()` already make — **not** `IntegrationsService.healthCheck()` itself, which has side
effects — `recordHealth`, `notifyStaleIntegration` — this on-demand diagnostic must not trigger,
per FR-025) and only proceeds to the two probe calls below if that succeeds.

**Behavior — revised 2026-09-10 (senior design review S7)**: the plan's first draft had this service
construct its own `CloudWatchClient`/`CloudWatchLogsClient` directly against
`@aws-sdk/client-cloudwatch`/`@aws-sdk/client-cloudwatch-logs`. That drops the LocalStack `endpoint`
override entirely (nothing in a bespoke client construction would know to point at LocalStack in
dev/CI) — directly contradicting this plan's own Constitution Check claim of being locally runnable
via the existing LocalStack-backed client construction. Fixed: both probes now go through the
**existing** signals path, exactly as every other production read does:
- `TenantPluginRegistry.invoke('cloudwatch', 'listMetrics', {}, ctx)` — no `Namespace` filter, the
  cheapest possible call, already what `CloudWatchPlugin`'s own `listMetrics` operation issues.
- `TenantPluginRegistry.invoke('cloudwatch', 'describeLogGroups', { limit: 1 }, ctx)`.

  where `ctx: TenantContext = { tenantId, actorId: 'system:aws-resource-access-diagnostic',
  connectionId }`. `TenantPluginRegistry.invoke()` resolves credentials through
  `TenantCredentialResolver` → `CloudWatchSourceFactory.buildFrom()` — the same LocalStack endpoint
  override, member-account credential chaining, and 60s credential cache every other read through
  this path already gets, with zero new code to provide any of it. A capability-level failure
  surfaces through `PluginRegistry.invoke()`'s own existing `{ partial: true, error }` graceful-
  degradation envelope; `reachable: !partial`, `error: result.error` when blocked. Because the
  pre-flight `verify()` call above already confirmed authentication succeeds, a `partial: true`
  result from either `invoke()` call here is unambiguously a permissions-scoped denial for that one
  capability, not an authentication failure — resolving the auth-vs-permission distinction
  structurally, by ordering, rather than by inspecting the AWS exception type.
- Re-runnable any number of times (FR-024) — nothing about this call is cached or persisted
  (data-model.md §5).
- Does not write to `lastHealthStatus`/`lastHealthCheckAt` — those columns stay reserved for
  `verify()`'s own outcome via the ordinary health-check path (FR-025); this diagnostic's own
  pre-flight `verify()` call above is a plain, side-effect-free read.
