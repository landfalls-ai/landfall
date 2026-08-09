# Research: Azure Monitor Source Plugin

## R1 — Plugin shape: mirror `DatadogPlugin`/`CloudWatchPlugin` exactly

**Decision**: Implement `AzureMonitorPlugin implements SourcePlugin` (`libs/signals/src/plugins/azure-monitor/azure-monitor.plugin.ts`), registered into `createPluginRegistry` via a new optional `azure?: AzureMonitorPluginConfig` slot on `SignalsProxyConfig` (`libs/signals/src/proxy/proxy.ts`).

**Rationale**: `SourcePlugin` (`libs/signals/src/plugins/plugin.ts`) is a two-method read-only contract (`operations()` + `invoke()`) already proven for two providers with genuinely different SDK shapes (AWS SDK v3 clients vs. the Datadog API client package). Azure has no comparable first-party Node SDK with the specific data-plane surfaces needed (`azure-monitor-query` exists but pulls in `@azure/identity`, a broader dependency surface than this feature needs for two REST calls); this plugin uses direct `fetch` against Azure's REST APIs, matching the `verify()` method's own existing precedent in `libs/integrations/src/azure-adapter.ts` (which already does token exchange + an ARM probe via raw `fetch`, no SDK). Zero new npm dependency (Principle I).

**Alternatives considered**:
- `@azure/monitor-query` + `@azure/identity` SDK — rejected: pulls in a credential-chain abstraction (`ClientSecretCredential`, MSAL) this feature doesn't need (the token exchange is a single documented REST call, already implemented once in `azure-adapter.ts`), and would be the first Azure SDK dependency in a codebase that currently talks to Azure exclusively via raw `fetch`.
- A generic "cloud" plugin spanning AWS+Azure+GCP — rejected: `SourcePlugin.source` is a single string identity (`'cloudwatch'`, `'datadog'`) that becomes the provenance tag on every `RawResult` and the key `SOURCE_TO_INTEGRATION` maps from; collapsing providers would break that 1:1 story and contradicts the "no cross-provider normalization" requirement at a structural level, not just a payload level.

## R2 — Token exchange happens once, in `TenantCredentialResolver.buildRegistry`, not per-read

**Decision**: `TenantCredentialResolver.buildRegistry()` gains an `azure` branch that performs the OAuth2 client-credentials token exchange (the same `POST https://login.microsoftonline.com/<tenantId>/oauth2/v2.0/token` call `AzureIntegrationAdapter.verify()` already performs) and constructs `AzureMonitorPlugin` with the resulting bearer token baked in — mirroring the AWS branch's STS `AssumeRole` call happening in the same place (`tenant-credential-resolver.ts:240-262`) rather than inside the plugin's `invoke()`.

**Rationale**: FR-013 requires the exchange to be bounded by the existing 60-second credential cache, not repeated per read. `buildRegistry` already IS that boundary for AWS (an assumed role's temporary credentials are resolved there, once, and reused by every `invoke()` call until the cache entry expires) — reusing the same seam for Azure's token needs zero new caching mechanism.

**Alternatives considered**:
- Exchange the token inside `AzureMonitorPlugin.invoke()` on every call — rejected: multiplies Azure AD token requests by call volume for no benefit, and is the literal hot-path placement FR-013 and the story's own design constraints rule out.
- A dedicated Azure token cache separate from the existing 60s credential cache — rejected: would be a second caching mechanism with its own TTL to keep in sync; the existing cache already bounds "how long a resolved credential may be reused" for every source (`CREDENTIAL_CACHE_TTL_MS`), and a token is exactly that.

## R3 — Two REST surfaces, two operations, no shared envelope beyond `RawResult`

**Decision**: `AzureMonitorPlugin.operations()` advertises two operations:
- `queryMetrics` — `GET https://management.azure.com/{resourceUri}/providers/Microsoft.Insights/metrics?api-version=2018-01-01&metricnames=...&timespan=...&interval=...`, returning Azure Monitor's native metrics response (`{ cost, timespan, interval, value: [{ id, name, unit, timeseries: [{ data: [...] }] }] }`) verbatim.
- `queryLogs` — `POST https://api.loganalytics.io/v1/workspaces/{workspaceId}/query` with a KQL `query` body, returning Log Analytics' native response (`{ tables: [{ name, columns, rows }] }`) verbatim.

Discovery is a third operation, `discover`, implemented as `GET https://management.azure.com/{resourceUri}/providers/Microsoft.Insights/metricDefinitions?api-version=2018-01-01` — Azure Monitor's real "what metrics exist for this resource" endpoint, the direct analogue of CloudWatch's `ListMetrics`. There is no equivalent dedicated "list what's queryable" endpoint for Log Analytics; discovery for logs is out of scope beyond what `metricDefinitions` already surfaces for metrics (recorded as an Assumption in spec.md).

**Rationale**: This is feature 013's raw-passthrough contract applied identically to a third provider — same shape of decision the Coralogix (#277) and Datadog plugins already made. `metricDefinitions` genuinely exists (confirmed in Azure Monitor REST API docs) and requires the same bearer token and resource scope as `queryMetrics`, so it costs nothing extra to wire.

**Alternatives considered**: Using Azure Resource Graph as a discovery source — rejected as out of scope; the epic and story name Azure Monitor metrics and Log Analytics specifically, and Resource Graph is a different Azure surface with its own auth/query semantics.

## R4 — `classifyRaw` needs two new structural branches (a real, load-bearing gap)

**Decision**: `classifyRaw` (`libs/dashboard-engine/src/widget-plan/widget-plan.ts:28`) gains two additive branches:
- Azure Monitor metrics: `arr(r.value).some(v => isObj(v) && Array.isArray((v as any).timeseries))` → `'metric-series'`.
- Log Analytics: `arr(r.tables).some(t => isObj(t) && Array.isArray((t as any).columns) && Array.isArray((t as any).rows))` → `'log-events'`.

**Rationale**: This is a real gap the story's own acceptance criteria ("a metrics payload and a log payload are classified distinctly by `classifyRaw`; neither becomes fake numbers") exposed during planning, not an assumption. `classifyRaw` detects shape **structurally**, by field name (`MetricDataResults`/`Datapoints` for CloudWatch, `series`/`events` for Datadog) — it has no knowledge of Azure's `value[].timeseries[].data` (metrics) or `tables[].columns`+`tables[].rows` (Log Analytics) shapes today, so both would silently fall through to `'unknown'` without this change. Falling to `'unknown'` would not violate "never conflated with each other" literally, but it would violate the acceptance criterion's actual intent (the investigator's widget gets no chart/table hint at all for a genuinely chart-able/table-able payload) and would make SC-005 untestable as a positive assertion. This stays entirely inside feature 013's existing "detect the shape of a raw provider payload by structure — no fixed assumption" pattern — two more `if` branches, no new abstraction, no touch to any other provider's branch.

**Alternatives considered**: Leaving `classifyRaw` untouched and accepting `'unknown'` for both Azure payload types — rejected: technically satisfies "never conflated into a single numeric series" but fails the spirit of SC-005 and produces a strictly worse investigator experience than every other configured source without any counterbalancing benefit.

## R5 — Config: no new wizard field

**Decision**: Reuse `AzureIntegrationAdapter.configSchema` unchanged (`tenantId`, `clientId`, `clientSecret` — already required today for `verify()`). `TenantCredentialResolver.buildRegistry`'s new `azure` branch reads exactly those three keys off the resolved connection config, the same way the `datadog` branch already reads `apiKey`/`appKey`/`site` off Datadog's stored config.

**Rationale**: Feature 046 FR-009 requires that a source gaining read capability must not force existing connections to be re-entered. Azure Monitor metrics and Log Analytics REST APIs both sit under `management.azure.com`'s ARM scope (Log Analytics' data-plane query API accepts the same ARM-scoped bearer token when the caller's service principal has the `Log Analytics Reader` role — confirmed against Microsoft's published Log Analytics API auth docs), so no second token audience or wizard field is needed.

**Alternatives considered**: Adding a `workspaceId` field to the wizard for Log Analytics — rejected as a wizard-schema change; a workspace/resource identifier is instead supplied per-read as an `invoke()` param (`params.workspaceId` / `params.resourceUri`), exactly how CloudWatch's log-group name or Datadog's metric query string are already supplied per-call rather than stored at connection time. This keeps FR-009 satisfied by construction.

## R6 — `AzureIntegrationAdapter.capabilities` gains `telemetry` only in this feature, not before

**Decision**: `libs/integrations/src/azure-adapter.ts:21`'s `capabilities = ['cloud']` becomes `capabilities = ['telemetry', 'cloud']`, changed as part of this feature's own task set (not a separate story), landing together with the plugin so the two are never independently true/false of each other in the shipped code.

**Rationale**: Story #276's standing regression test asserts every provider claiming `telemetry` is genuinely readable (via `INTEGRATION_TO_SOURCE`/`SOURCE_TO_INTEGRATION`). Flipping the capability flag without the plugin would make that test fail for Azure the moment #276 merges after this story; flipping it in a later, separate story would leave Azure genuinely-readable-but-unadvertised for however long the gap lasts. Landing both together is the only ordering that keeps the invariant #276 enforces true throughout.

## R7 — Test strategy: local HTTP stub, no real Azure credential, mirrors `startDatadogStub`

**Decision**: A new `startAzureStub()` helper in `apps/core-api/test/integration/signals.integration-spec.ts` (or a plugin-local unit-test file, per T0-time discovery of the actual convention — `libs/signals` has no dedicated unit-test directory today, confirmed by grep; CloudWatch/Datadog are tested entirely through this one integration spec's local mock-HTTP-server pattern) serves three routes: the token endpoint (`POST /:tenantId/oauth2/v2.0/token`), the metrics/metricDefinitions endpoint, and the Log Analytics query endpoint — returning canned, realistically-shaped Azure responses. `AzureMonitorPluginConfig` carries an optional `loginBase`/`armBase`/`logAnalyticsBase` override (mirroring `datadogApiBase()`'s override pattern and AWS's `endpoint` override) so the stub is reachable in tests without touching any real Azure AD tenant.

**Rationale**: Zero real Azure credential is available to (or should be reachable by) this pipeline, matching every other source plugin's test posture. This is discovered as read-only, CI-safe, and consistent with feature 015/016's local-egress-mock precedent.

## R8 — Constitution Check

All 7 principles evaluated:
- **I (Buy/Adopt)**: no new npm dependency; direct `fetch`, matching the existing `verify()` precedent. PASS.
- **II (Security/Isolation)**: credential resolution reuses `TenantCredentialResolver`'s existing per-tenant cache key and RLS-backed `ConfigStore` read — no new isolation mechanism. PASS.
- **III (Scale/Statelessness)**: the plugin holds only an in-memory bearer token inside the per-resolution-cache-entry plugin instance, bounded by the same 60s TTL as every other source — no new persistent or cross-request state. PASS.
- **IV (Event-Sourced Truth)**: no new event type; `RawResult`'s provenance envelope is unchanged. PASS.
- **V (Human-in-the-Loop)**: read-only, no write operation exposed. PASS.
- **VI (Monorepo/NestJS)**: pure addition inside `libs/signals` + a `TenantCredentialResolver` branch inside `apps/core-api`; no new service. PASS.
- **VII (Spec-Driven/Test-Backed)**: this document; tasks.md enumerates test coverage per FR/SC. PASS.

No Complexity Tracking entry needed — no principle is deviated from.
