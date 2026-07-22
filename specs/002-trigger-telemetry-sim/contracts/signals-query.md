# Contract: Read-Only, Credential-Proxied Source Plugins — RAW data (feature 002)

**Requirement**: FR-005–FR-011. The way to fetch provider data for an incident — **raw, not normalized**. This is the seam feature 003's sandboxed agent code calls. **Read-only**; callers never hold source credentials.

## Design principle: raw pass-through

Plugins return the **provider's native response**, wrapped only in a thin provenance envelope. There is **no cross-provider normalization** — a provider changing its metric/log shape must not break the platform; the agent's generated code adapts to the raw shape (and self-debugs). Normalization is an explicit anti-goal.

## Envelope

Every plugin read returns:

```ts
interface RawResult<T = unknown> {
  source: string;        // 'cloudwatch' | 'datadog'
  operation: string;     // the plugin operation invoked, e.g. 'getMetricStatistics' | 'filterLogEvents' | 'queryMetrics'
  params: Record<string, unknown>; // the params passed (for provenance/audit/replay)
  fetchedAt: string;     // RFC3339
  raw: T;                // the provider's RAW native response — verbatim, un-normalized
  partial?: boolean;     // true if this source failed/was unavailable
  error?: string;        // present when partial: what went wrong (graceful degradation)
}
```

## Plugin interface (`@landfall/signals`)

```ts
interface SourcePlugin {
  readonly source: string;                 // 'cloudwatch' | 'datadog'
  operations(): OperationDescriptor[];      // supported read operations + their param schema (for the registry)
  invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult>;
}

interface PluginRegistry {
  list(): { source: string; operations: OperationDescriptor[] }[]; // enumerate connected plugins (agent picks by context)
  get(source: string): SourcePlugin | undefined;
  invoke(source: string, operation: string, params, ctx): Promise<RawResult>;
}
```

- Every `invoke` is **tenant-scoped** (from `ctx`) and **audited** (source, operation, params — not the raw body).
- The plugin delegates to the **credential-proxy**, which owns the provider clients (creds from the secret store); the caller passes only operation + params and gets back the envelope. Callers **never** receive credentials (FR-008).
- **Read-only**: plugins expose only read operations; no operation mutates any external system (FR-007/FR-022).
- **Graceful degradation** (FR-010): a failed/unavailable source returns a `RawResult` with `partial:true` + `error` rather than throwing; it is never a silent empty "healthy" result.

## Plugin operations (Phase 0)

- **`cloudwatch`** (AWS SDK v3 read clients → LocalStack via endpoint config): e.g. `getMetricStatistics`/`getMetricData`, `filterLogEvents`, `describeTargetHealth`, `describeServices`, `lookupEvents` (CloudTrail), CloudFront reads. `raw` = the SDK response object verbatim.
- **`datadog`** (`@datadog/datadog-api-client`, base URL → mock): e.g. `queryMetrics`, `listLogs`. `raw` = the Datadog API response verbatim.

## Thin read endpoint (for clients/agent)

```
GET  /o/{slug}/plugins                                  # list connected plugins + operations
POST /o/{slug}/incidents/{id}/plugins/{source}/invoke   # body: { operation, params } → RawResult
```

- Guarded by `SessionAuthGuard` + active membership (or the agent's scoped context); read-only (the invoke only *reads* from the provider — the POST verb is transport, not a mutation of provider state).
- Returns the `RawResult` envelope as-is. The incident's context (entity hints) is available to help the caller choose params, but the platform does not reshape the provider payload.

## Note on the simulator
The `@landfall/simulation` harness seeds the mock (LocalStack / mock Datadog); the plugins read it back **raw**. The read-only guarantee governs the plugins (product path); the simulator writing to the mock is dev/CI-only.
