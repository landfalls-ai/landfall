# @landfall/signals

Read-only, credential-proxied **source plugins** for fetching provider telemetry — **RAW, not normalized**.

## Why raw

Each plugin returns the provider's native response verbatim, wrapped only in a thin provenance envelope:

```ts
RawResult = { source, operation, params, fetchedAt, raw, partial?, error? }
```

There is **no cross-provider normalization** (no common `MetricSeries`/`LogEntry`). Rationale: a provider changing its metric/log shape must not break the platform — the agent's generated dashboard code (feature 003) adapts to the raw shape and self-debugs. See `specs/002-trigger-telemetry-sim/contracts/signals-query.md`.

## Shape

- `SourcePlugin` — `{ source, operations(), invoke(operation, params, ctx): RawResult }`, read-only.
- Plugins: `cloudwatch` (AWS SDK v3 read clients → endpoint-configurable, e.g. LocalStack), `datadog` (Datadog API client → configurable base URL).
- `PluginRegistry` (`createPluginRegistry(config)`) — the **credential-proxy**: owns the provider clients (creds from config/secret store, never exposed to callers), and `list()` / `get(source)` / `invoke(source, operation, params, ctx)` with graceful degradation (a failed source → `partial: true` + `error`, never a throw or silent-empty).

## Guarantees

- **Read-only**: only read commands are imported/reachable — no `Put`/`Update`/`Delete`/`Create` (FR-007/FR-022).
- **Credential-proxied**: callers (incl. feature 003's sandboxed code) pass queries only; they never hold source/prod credentials (FR-008).
- Tenant-scoped + audited by the consuming `core-api` `SignalsService`.
