# Research: GCP Cloud Monitoring Source Plugin

## R1 — Plugin shape: mirror `DatadogPlugin`/`CloudWatchPlugin`/`AzureMonitorPlugin` exactly

**Decision**: Implement `GcpMonitoringPlugin implements SourcePlugin` (`libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.plugin.ts`), registered into `createPluginRegistry` via a new optional `gcp?: GcpMonitoringPluginConfig` slot on `SignalsProxyConfig` (`libs/signals/src/proxy/proxy.ts`).

**Rationale**: `SourcePlugin` (`libs/signals/src/plugins/plugin.ts`) is a two-method read-only contract already proven for three providers with genuinely different SDK/auth shapes (AWS SDK v3 clients, the Datadog API client package, and — per sibling story #278 — a direct-`fetch` OAuth2-client-credentials plugin for Azure). GCP has no first-party Node SDK this codebase already depends on for Monitoring/Logging, and pulling in `@google-cloud/monitoring`/`@google-cloud/logging` would be the first Google Cloud SDK dependency in a codebase that currently talks to GCP exclusively via raw `fetch` + hand-rolled JWT signing (`GcpIntegrationAdapter.verify()`, `libs/integrations/src/gcp-adapter.ts`). This plugin follows that same precedent: direct `fetch`, `node:crypto`'s `createSign` for the JWT assertion (already imported by `gcp-adapter.ts`, so genuinely zero new dependency). Principle I is satisfied by continuing what's already there, not introducing a new pattern.

**Alternatives considered**:
- `@google-cloud/monitoring` + `@google-cloud/logging` SDKs — rejected: each pulls in `google-auth-library` and its own credential-resolution machinery, duplicating what `gcp-adapter.ts` already hand-rolls for the identical JWT-bearer flow; adopting them here would leave two different GCP auth code paths in the same codebase.
- A shared "cloud" plugin spanning AWS+Azure+GCP — rejected for the same reason story #278 rejected it: `SourcePlugin.source` is a single-string provenance identity that `SOURCE_TO_INTEGRATION` maps 1:1 from; collapsing providers breaks that and the no-cross-provider-normalization requirement at a structural level.

## R2 — Token exchange happens once, in `TenantCredentialResolver.buildRegistry`, not per-read

**Decision**: `TenantCredentialResolver.buildRegistry()` gains a `gcp` branch that performs the same JWT-bearer token exchange `GcpIntegrationAdapter.verify()` already performs (sign an RS256 assertion with the service account's `private_key`, POST it to `token_uri`, receive a bearer `access_token`) and constructs `GcpMonitoringPlugin` with the resulting token baked in — mirroring the AWS branch's STS `AssumeRole` call and sibling story #278's Azure OAuth2 exchange, both of which already happen in this exact seam (`tenant-credential-resolver.ts:240-280`) rather than inside the plugin's `invoke()`.

**Rationale**: FR-013 requires the exchange to be bounded by the existing 60-second credential cache, not repeated per read. `buildRegistry` is already that boundary for two other providers — reusing it for GCP needs zero new caching mechanism, and keeps the signing/exchange logic in exactly one place per provider family (this resolver), never duplicated into the plugin.

**Alternatives considered**:
- Exchange the token inside `GcpMonitoringPlugin.invoke()` on every call — rejected: multiplies Google token requests (and RS256 signing operations) by call volume for no benefit, and is the literal hot-path placement FR-013 rules out.
- A dedicated GCP token cache separate from the existing 60s credential cache — rejected: the existing cache already bounds "how long a resolved credential may be reused" for every source; a token is exactly that, no new mechanism needed.

## R3 — Two REST surfaces, two operations, no shared envelope beyond `RawResult`

**Decision**: `GcpMonitoringPlugin.operations()` advertises three operations:
- `discover` — `GET https://monitoring.googleapis.com/v3/projects/{projectId}/metricDescriptors` — Cloud Monitoring's real "what metric types exist" endpoint, the direct analogue of CloudWatch's `ListMetrics` and Azure Monitor's `metricDefinitions` (sibling story #278).
- `queryMetrics` — `GET https://monitoring.googleapis.com/v3/projects/{projectId}/timeSeries?filter=...&interval.startTime=...&interval.endTime=...`, returning Cloud Monitoring's native `{ timeSeries: [...] }` response verbatim.
- `queryLogs` — `POST https://logging.googleapis.com/v2/entries:list` with a body naming `resourceNames: ["projects/{projectId}"]` + a filter, returning Cloud Logging's native `{ entries: [...] }` response verbatim.

`projectId` is read from the already-pasted service-account JSON key's own `project_id` field (research.md R5) — never a second, separately-entered field.

**Rationale**: This is feature 013's raw-passthrough contract applied identically to a fourth provider — same shape of decision sibling stories #277 (Coralogix) and #278 (Azure) already made. `metricDescriptors` genuinely exists (Google Cloud Monitoring REST API, confirmed) and requires the same bearer token and project scope as `timeSeries`, so it costs nothing extra to wire.

**Alternatives considered**: Cloud Logging has no equivalent "list what's queryable" endpoint (mirrors Azure Monitor/Log Analytics' identical asymmetry per story #278) — discovery for logs is out of scope beyond what `metricDescriptors` already surfaces for metrics, recorded as an Assumption rather than invented.

## R4 — `classifyRaw` needs two new structural branches (a real, load-bearing gap)

**Decision**: `classifyRaw` (`libs/dashboard-engine/src/widget-plan/widget-plan.ts:28`) gains two additive branches for GCP's shapes, alongside the two sibling story #278 already adds for Azure:
- Cloud Monitoring metrics: `arr(r.timeSeries).length` → `'metric-series'`.
- Cloud Logging: `arr(r.entries).some(e => isObj(e) && ('textPayload' in e || 'jsonPayload' in e || 'severity' in e))` → `'log-events'`.

**Rationale**: This is a real gap the story's own acceptance criteria ("a Cloud Logging payload is never classified as a numeric metric series") exposed during planning, not an assumption — confirmed by reading `classifyRaw`'s existing branches (`MetricDataResults`/`Datapoints` for CloudWatch, `series`/`events` for Datadog, and story #278's `value[].timeseries`/`tables` for Azure), none of which recognize GCP's `timeSeries`/`entries` field names. Without this fix both shapes fall through to `'unknown'`, which technically satisfies "never conflated with each other" but fails the acceptance criterion's actual intent (the investigator's widget gets no chart/table hint at all) and leaves SC-005 untestable as a positive assertion. This stays entirely inside feature 013's existing "detect the shape of a raw provider payload by structure — no fixed assumption" pattern — two more `if` branches, no new abstraction, no touch to any existing provider's branch (including the two story #278 is adding, which land independently of this story and can merge in either order).

**Alternatives considered**: Leaving `classifyRaw` untouched and accepting `'unknown'` for both GCP payload types — rejected for the same reason story #278 rejected it for Azure: technically non-conflating but a strictly worse investigator experience than every other configured source, with no counterbalancing benefit.

## R5 — Config: no new wizard field

**Decision**: Reuse `GcpIntegrationAdapter.configSchema` unchanged (a single `serviceAccountJson` field — already required today for `verify()`). `TenantCredentialResolver.buildRegistry`'s new `gcp` branch parses that same JSON (`client_email`, `private_key`, `token_uri`, `project_id`) off the resolved connection config, the same way the `datadog` branch already reads `apiKey`/`appKey`/`site` off Datadog's stored config, and the way story #278's `azure` branch reads `tenantId`/`clientId`/`clientSecret`.

**Rationale**: Feature 046 FR-009 requires that a source gaining read capability must not force existing connections to be re-entered. The service account's existing `cloud-platform.read-only` scope (already requested by `verify()`'s token exchange) covers both Cloud Monitoring and Cloud Logging reads per Google's own scope documentation, and `project_id` is already embedded in the pasted key — so no second field, scope, or re-consent step is needed.

**Alternatives considered**: Adding a separate `projectId` field to the wizard, in case an organization wants to query a project other than the service account's home project — rejected as unnecessary scope creep beyond what the story asks for; the home project is the one the service account key names, consistent with how `verify()`'s own Resource Manager probe already treats it. A future story could add multi-project support if a real need surfaces.

## R6 — `GcpIntegrationAdapter.capabilities` gains `telemetry` only in this feature, not before

**Decision**: `libs/integrations/src/gcp-adapter.ts:41`'s `capabilities = ['cloud']` becomes `capabilities = ['telemetry', 'cloud']`, changed as part of this feature's own task set (not a separate story), landing together with the plugin so the two are never independently true/false of each other in the shipped code.

**Rationale**: Identical reasoning to sibling story #278's R6 — story #276's standing regression test asserts every provider claiming `telemetry` is genuinely readable. Landing both together is the only ordering that keeps that invariant true throughout.

## R7 — Test strategy: local HTTP stub, no real Google credential, mirrors `startDatadogStub`

**Decision**: A new `startGcpStub()` helper in `apps/core-api/test/integration/signals.integration-spec.ts` serves three routes: the token endpoint (`POST /token`, matching whatever `tokenUri` override the test config points at), the `metricDescriptors`/`timeSeries` endpoints, and the `entries:list` endpoint — returning canned, realistically-shaped GCP responses. `GcpMonitoringPluginConfig` carries an optional `monitoringBase`/`loggingBase`/token-endpoint override (mirroring `AwsPluginConfig.endpoint`, `datadogApiBase()`'s override, and story #278's `armBase`/`logAnalyticsBase`) so the stub is reachable in tests without touching any real Google Cloud project. The RS256 JWT signature itself is signed with a test-fixture RSA keypair (mirroring `gcp-adapter.spec.ts`'s existing "ephemeral keypair against injected-fetch fixtures" convention, confirmed by reading that file) — the stub does not need to verify the signature cryptographically, only accept the request.

**Rationale**: Zero real Google credential is available to (or should be reachable by) this pipeline, matching every other source plugin's test posture and the existing `gcp-adapter.spec.ts` convention for testing this exact JWT-bearer flow without a real Google call.

## R8 — Constitution Check

All 7 principles evaluated:
- **I (Buy/Adopt)**: no new npm dependency; direct `fetch` + `node:crypto`, matching the existing `verify()` precedent. PASS.
- **II (Security/Isolation)**: credential resolution reuses `TenantCredentialResolver`'s existing per-tenant cache key and RLS-backed `ConfigStore` read — no new isolation mechanism. PASS.
- **III (Scale/Statelessness)**: the plugin holds only an in-memory bearer token inside the per-resolution-cache-entry plugin instance, bounded by the same 60s TTL as every other source — no new persistent or cross-request state. PASS.
- **IV (Event-Sourced Truth)**: no new event type; `RawResult`'s provenance envelope is unchanged. PASS.
- **V (Human-in-the-Loop)**: read-only, no write operation exposed. PASS.
- **VI (Monorepo/NestJS)**: pure addition inside `libs/signals` + a `TenantCredentialResolver` branch inside `apps/core-api`; no new service. PASS.
- **VII (Spec-Driven/Test-Backed)**: this document; tasks.md enumerates test coverage per FR/SC. PASS.

No Complexity Tracking entry needed — no principle is deviated from.
