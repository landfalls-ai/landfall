# Research: GCP Cloud Monitoring Source Plugin

**Re-verified 2026-09-11 against `origin/dev` in this worktree** (`275-azure-gcp-telemetry`,
based on `dev` @ `bff795c2`), not against this document's 2026-08-09 snapshot — the identical
re-verification sibling story #278 (Azure) underwent. `specs/20260906-202137-pluggable-core`
replaced the per-source `if` ladders this document's R1/R2/R6 assumed with a `SourcePluginFactory`
registry, and `specs/20260910-152334-aws-security-signals` (epic #627) proved that registry out
with three more sources, fixing a class of registration-list/cache-keying bugs this feature must
not reintroduce.

**Senior design review (2026-09-11, second pass, adversarial)** found this document's OAuth-scope
claim was **factually wrong** (M2 below — the feature's own headline capability would have 403'd
in production) and its window-vocabulary claim for logs was structurally broken (M5 — it would
have silently disabled log shaping). Both are corrected in place, marked **CORRECTED 2026-09-11
(senior review)**.

## R0 (NEW) — The credential-proxy mechanism is a factory registry, not an `if` ladder

Identical situation to sibling story #278's R0: every source implements `SourcePluginFactory<C>`
(`libs/signals/src/plugins/factory.ts`), registered in a `SourcePluginFactoryRegistry`.
`SOURCE_TO_INTEGRATION` is derived from the registry; `TenantCredentialResolver.resolve()`/
`proxy.ts`'s `createPluginRegistry` are both pure lookups over it.

**CORRECTED 2026-09-11 (senior review S1) — `sourceId` is `'gcp-monitoring'`, not `'gcp'`.**
Same finding, same fix as sibling story #278's Azure plugin: claiming the bare `'gcp'` source id
for one source forecloses a future second GCP-side source (Cloud Asset Inventory, Security Command
Center) without a rename + `PRIMARY_SOURCE_OVERRIDES` migration. **Decision**:
`GcpMonitoringSourceFactory.sourceId = 'gcp-monitoring'` (matches the plugin class name,
`GcpMonitoringPlugin`), `integrationId = 'gcp'` (the stored connection, unchanged), `proxyKey =
'gcp'` (the `SignalsProxyConfig` key — integration-shaped, per #627's M2 lesson, mirroring
`GuardDutySourceFactory.proxyKey === 'aws'`). `SOURCE_TO_INTEGRATION['gcp-monitoring'] = 'gcp'` and
`INTEGRATION_TO_SOURCE['gcp'] = 'gcp-monitoring'` are both derived automatically — no
`PRIMARY_SOURCE_OVERRIDES` entry needed today, but the naming no longer forecloses one later.

Every functional decision below (token exchange once per 60s window, no plaintext credential in
Redis, raw passthrough, discovery before query) is preserved from the original plan; only the file
this feature edits, and now the exact id strings and scopes, change.

## R1 — Plugin shape: mirror `DatadogPlugin` (not "CloudWatchPlugin as the sole precedent")

**Decision**: Implement `GcpMonitoringPlugin implements MetricsSource, LogsSource`
(`libs/signals/src/plugins/gcp-monitoring/gcp-monitoring.plugin.ts`) plus a sibling `factory.ts`
(`GcpMonitoringSourceFactory implements SourcePluginFactory<GcpMonitoringPluginConfig>`), matching
`libs/signals/src/plugins/coralogix/{coralogix.plugin.ts,factory.ts}` and sibling story #278's
`azure-monitor/{azure-monitor.plugin.ts,factory.ts}`.

**Rationale**: GCP has no first-party Node SDK this codebase already depends on for
Monitoring/Logging, and `@google-cloud/monitoring`/`@google-cloud/logging` would each pull in
`google-auth-library`'s own credential machinery, duplicating what `gcp-adapter.ts` already
hand-rolls for the identical JWT-bearer flow. This plugin follows that precedent: direct `fetch` +
`node:crypto`'s `createSign` (already imported by `gcp-adapter.ts` — genuinely zero new
dependency).

**CORRECTED 2026-09-11 (senior review S2, same finding as sibling story #278)**: `DatadogPlugin`
(HTTP/`fetch`-based, bearer-style credential, `apiBase` override), not `CloudWatchPlugin`, is the
closer shape reference for this plugin's file/constructor/dispatch layout — `CloudWatchPlugin` is
still the reference for implementing *both* `MetricsCapability` and `LogsCapability` off one class
(the only other plugin doing so besides Datadog and sibling story #278's own `AzureMonitorPlugin`),
but its AWS-SDK-client construction has nothing analogous to override for tests the way an
HTTP-based plugin's base-URL override does.

**Alternatives considered**:
- `@google-cloud/monitoring` + `@google-cloud/logging` SDKs — rejected: would leave two different
  GCP auth code paths (the hand-rolled one in `gcp-adapter.ts`, a second inside the SDK) in the
  same codebase.
- A shared "cloud" plugin spanning AWS+Azure+GCP — rejected for the same structural reason sibling
  story #278 rejected it.

## R2 — Token exchange happens once, per cache miss, inside the factory

**CORRECTED 2026-09-11 (R0)**: the RS256 signing + token exchange moves into
`GcpMonitoringSourceFactory.buildFrom(config, secrets, deps)`, called exactly once per cache miss
by `TenantCredentialResolver.build()`, bounded by `CREDENTIAL_CACHE_TTL_MS` (60s) — FR-013's
requirement. `buildFrom` signs the assertion with `node:crypto`'s `createSign` (mirroring
`GcpIntegrationAdapter.verify()`'s `signAssertion()`, using `deps.now ?? Date.now` for the
injectable clock) and performs the exchange via `deps.fetchImpl ?? fetch`, then calls
`this.create({ accessToken, projectId }, deps)`. No host-level `FactoryDeps` field is needed.

**Alternatives considered**: exchanging the token inside `invoke()` per call (rejected — multiplies
Google token requests and RS256 signing operations by call volume); a second GCP-specific token
cache (rejected — redundant with the existing 60s credential cache).

## R3 — Two REST surfaces, four operations, no shared envelope beyond `RawResult`

**Decision**: `GcpMonitoringPlugin.operations()` advertises:
- `discover` (`kind: 'metrics'`, `canonical: 'list'`) — `GET
  https://monitoring.googleapis.com/v3/projects/{projectId}/metricDescriptors` — Cloud Monitoring's
  real "what metric types exist" endpoint.
- `queryMetrics` (`kind: 'metrics'`, `canonical: 'range'`) — `GET
  https://monitoring.googleapis.com/v3/projects/{projectId}/timeSeries?filter=...&interval.startTime=
  ...&interval.endTime=...`, returning `{ timeSeries: [...] }` verbatim.
- `discoverLogs` (`kind: 'logs'`, `canonical: 'streams'`) — `GET
  https://logging.googleapis.com/v2/projects/{projectId}/logs` — Cloud Logging's real `logs.list`
  method ("Lists the logs in projects... Only logs that have entries are listed"), the direct
  analogue of `metricDescriptors`. The original draft's "no discovery endpoint for logs" claim was
  never checked against Google's API reference and was wrong — `LogsCapability.streams()` is a
  **required** method on any `LogsSource`, so this is load-bearing, not optional.
- `queryLogs` (`kind: 'logs'`, `canonical: 'range'`) — `POST
  https://logging.googleapis.com/v2/entries:list` with `{ resourceNames: ["projects/{projectId}"],
  filter, pageSize }`, returning `{ entries: [...] }` verbatim.

`projectId` is read from the pasted service-account key's own `project_id` field (R5) — never a
second, separately-entered field.

**Rationale**: feature 013's raw-passthrough contract applied identically to a fourth provider.

**Alternatives considered**: none beyond what's recorded above — both discovery endpoints are
genuine, documented Google API methods costing nothing extra to wire alongside their query
counterparts.

## R4 — `classifyRaw` fallback branches + the canonical capability objects (mandatory mechanism)

**Decision**: `GcpMonitoringPlugin implements MetricsSource, LogsSource`, mirroring
`CloudWatchPlugin` and sibling story #278's `AzureMonitorPlugin`. `classifyRaw`
(`libs/dashboard-engine/src/widget-plan/widget-plan.ts`) gains two additive, secondary-fallback
branches (independent of, and non-overlapping with, sibling story #278's own two Azure branches —
different field names, merge cleanly in either order):
- Cloud Monitoring metrics: `timeSeries[]` present → `'metric-series'`.
- Cloud Logging: `entries[]` present, at least one entry carrying `textPayload`/`jsonPayload`/
  `severity` → `'log-events'`.

**CORRECTED 2026-09-11 (senior review M5 — WRONG, would silently disable log shaping).** The
original plan gave `logs.window` the value `undefined`, reasoning "Cloud Logging's filter syntax
embeds time bounds, no separate window needed," and cited the Coralogix precedent for support.
**Both the value and the citation are wrong.** `LogsCapability.window` is declared as a
**non-optional** field on the real interface (`libs/signals/src/plugins/kinds.ts`:
`readonly window: WindowSpec;`, no `?`), and the runtime type guard `isLogsSource()` checks
`typeof record['window'] === 'object'` — `logs.window === undefined` makes that check return
`false` for `typeof undefined === 'object'` (it's `'undefined'`), so `isLogsSource(gcpPlugin)`
would return **`false`**, and the shape-adapter gate that depends on that guard means GCP's log
shaping would **never run** on the per-tenant path — the exact primary mechanism R4 exists to wire
up would be silently dead for GCP specifically. And the cited precedent doesn't support the
"no window needed" conclusion either: `CoralogixPlugin` DOES carry a real, non-undefined window
(`{ start: 'startDate', end: 'endDate', format: 'iso' }`, `coralogix.plugin.ts`) despite Coralogix's
DataPrime query language *also* embedding time bounds inside its own query metadata — Coralogix
still declares synthetic-looking param names for the window mechanism to drive, it just happens
that those same names (`startDate`/`endDate`) are also DataPrime's real field names.

**Fix**: give `queryLogs` a real, non-undefined `WindowSpec` using the identical synthetic-param
pattern sibling story #278 (M4) applies for Azure. Cloud Logging's `entries:list` accepts explicit
`timestamp >= "..." AND timestamp <= "..."` clauses inside its `filter` string — so:

```ts
static readonly WINDOWS: Record<string, WindowSpec> = {
  queryMetrics: { start: 'interval.startTime', end: 'interval.endTime', format: 'iso' },
  queryLogs: { start: 'startTime', end: 'endTime', format: 'iso' },
  // discover / discoverLogs: no window key at all (pure listing calls) — omitted, not `undefined`.
};
```

`queryMetrics`'s window uses GCP's OWN real, literal param names (`interval.startTime`/
`interval.endTime` — Cloud Monitoring's `timeSeries.list` genuinely takes these as two separate
query-string params, so no runtime composition is needed here, unlike Azure's single combined
`timespan` string). `queryLogs`'s window uses two SYNTHETIC params, `startTime`/`endTime`
(documented as synthetic in the contract, not a literal Cloud Logging field name); `invoke()`'s
dispatch reads them and folds them into the `filter` string as an appended
`timestamp >= "{startTime}" AND timestamp <= "{endTime}"` clause (ANDed with the caller's own
`filter`, when present) before calling `entries:list`, then omits the two synthetic keys from the
literal request body. Registered via `registerWindows('gcp-monitoring',
GcpMonitoringPlugin.WINDOWS)` at module load.

Shape adapters (both pure static functions of `raw` alone — registered in
`libs/signals/src/plugins/shape-registry.ts`'s `STATIC_SHAPE_BY_SOURCE`, R9 item 7):
- `metrics.toSeries(raw)`: maps `timeSeries[].points[]` (`.value.doubleValue ??
  Number(.value.int64Value)`, keyed by `.interval.endTime`) into one `RawSeries` per `timeSeries[]`
  entry, named by `.metric.type`; `undefined` for a non-Cloud-Monitoring-shaped raw.
- `logs.toEntries(raw)`: maps `entries[]` into `LogEntry[]` (`t` from `.timestamp`, `line` from
  `.textPayload ?? JSON.stringify(.jsonPayload)`, `labels` from `.resource.labels`); `undefined`
  for a non-Cloud-Logging-shaped raw.

Every operation's `kind`: `discover`/`queryMetrics` → `'metrics'`; `discoverLogs`/`queryLogs` →
`'logs'` — no new `SourceKind` value needed.

## R5 — Config: no new wizard field, but `verify()`'s scope and this feature's scope now DIVERGE

**Decision**: Reuse `GcpIntegrationAdapter.configSchema` unchanged (`serviceAccountJson`).
`GcpMonitoringSourceFactory.buildFrom` parses the same JSON (`client_email`, `private_key`,
`token_uri`, `project_id`) off the resolved connection config.

**CORRECTED 2026-09-11 (senior review M2 — WRONG FACT, fixed) — `cloud-platform.read-only` does
NOT authorize Cloud Monitoring reads; this would have 403'd the feature's own headline
capability.** The original text claimed "`cloud-platform.read-only` covers both Cloud Monitoring
and Cloud Logging reads per Google's own scope documentation" as a verified fact. Checking Google's
actual per-method OAuth scope tables: **the logs half of that claim is correct** —
`logging.googleapis.com`'s `entries.list`/`projects.logs.list` DO accept
`cloud-platform.read-only`. **The metrics half is false** — `monitoring.googleapis.com`'s
`projects.timeSeries.list` and `projects.metricDescriptors.list` accept only three scopes:
`cloud-platform`, `monitoring`, or `monitoring.read` — `cloud-platform.read-only` is not among
them. Since FR-005/SC-001's headline capability *is* metrics reads, shipping the original scope
would have made `queryMetrics`/`discover` fail with 403 insufficient-scope on every real GCP
project, unconditionally.

**Fix**: `GcpMonitoringSourceFactory.buildFrom` mints its **own** token independently of
`verify()`'s (confirmed by reading both call sites — the factory never reuses `verify()`'s
token or scope), so this is a one-line, zero-wizard-change fix: request

```
scope: 'https://www.googleapis.com/auth/monitoring.read https://www.googleapis.com/auth/logging.read'
```

(space-delimited in the JWT assertion's `scope` claim, RFC 6749 §3.3's multi-scope convention,
the same claim shape `signAssertion()` already builds — just a different string) instead of
`cloud-platform.read-only`. `monitoring.read` and `logging.read` are both real, documented, viewer
scopes narrower than `cloud-platform` — consistent with the least-privilege posture `verify()`'s
own read-only scope choice already established, just correctly scoped to what this feature
actually calls.

**CORRECTED 2026-09-11 (senior review S6) — `verify()` and this factory now hold genuinely
DIFFERENT scopes for the same connection, on purpose; this is now recorded explicitly rather than
left implicit.** Since `libs/signals` cannot import `libs/integrations` (a layering rule, not an
oversight), the scope string is necessarily duplicated rather than shared as one constant — so a
comment is added at BOTH call sites cross-referencing the other:
`gcp-adapter.ts`'s `SCOPE` constant gets a comment noting the factory (`libs/signals`) requests a
different, narrower pair of scopes for its own reads; the factory's scope constant gets a comment
noting `verify()`'s health-check probe uses `cloud-platform.read-only` instead. This is deliberate
so a green health check (`verify()` succeeding) never misleadingly implies the read path can
authenticate — the two scope grants are genuinely independent, and a service account that passes
`verify()` today is not guaranteed to already have `monitoring.read`/`logging.read` if an org's
Google Cloud IAM policy was scoped narrowly per-role rather than broadly — hence R11 item 1's docs
requirement to name the two IAM roles explicitly.

**Rationale for no new wizard field**: `project_id` is already embedded in the pasted key, and the
scope requested is a factory-internal implementation detail, not something a wizard needs to
collect — FR-009 (no re-entry) holds regardless of which scope string the factory requests.

**Alternatives considered**: a separate `projectId` wizard field for querying a project other than
the service account's home project — rejected as unnecessary scope creep beyond what this story
asks for.

## R6 — `GcpIntegrationAdapter.capabilities` gains `telemetry` only in this feature, not before

**Decision**: `capabilities = ['cloud']` becomes `['telemetry', 'cloud']`, landing together with
the plugin.

**CORRECTED 2026-09-11 (Clarifications Q1)**: identical situation to sibling story #278 — #276 is
still open (0/12 sub-issues), so this feature carries its own local, self-contained assertion
(`GcpIntegrationAdapter.capabilities.includes('telemetry') === true` AND
`createDefaultSourceFactoryRegistry().has('gcp-monitoring') === true`), forward-compatible with
#276 landing later.

## R7 — Test strategy: local HTTP stub, no real Google credential, mirrors `startDatadogStub`

**Decision**: `startGcpStub()` in `apps/core-api/test/integration/signals.integration-spec.ts`
serves the token endpoint (`POST /token`), the `metricDescriptors`/`timeSeries` endpoints, and the
`logs`/`entries:list` endpoints, returning canned, realistically-shaped GCP responses.
`GcpMonitoringPluginConfig` carries `monitoringBase`/`loggingBase`/token-endpoint overrides
(mirroring `AwsPluginConfig.endpoint`, `datadogApiBase()`, and sibling story #278's `armBase`). The
RS256 JWT signature is signed with a test-fixture RSA keypair (mirroring `gcp-adapter.spec.ts`'s
existing convention) — the stub accepts any well-formed request without verifying the signature
cryptographically, and separately asserts the request's `scope` field equals the corrected
`monitoring.read logging.read` string (R5), so a regression back to the wrong scope fails a test,
not just a production 403.

**CORRECTED 2026-09-11 (file layout, R0/R9)**: also needs a plugin-local
`gcp-monitoring.factory.spec.ts` and `gcp-monitoring.conformance.spec.ts` under
`libs/signals/src/plugins/gcp-monitoring/`, mirroring sibling story #278's identical correction.

## R9 (NEW) — Registration is NINE hardcoded lists, not four or six

**CORRECTED 2026-09-11 (senior review M3)** — identical finding and fix to sibling story #278's
R9 (same architectural seam, same nine lists). Register `GcpMonitoringSourceFactory` (and its
plugin, where the list is plugin-keyed) in:

1. `libs/signals/src/registry/default-factories.ts`'s `defaultSourceFactories()` array.
2. `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()`
   `.register(...)` chain.
3. `apps/core-api/src/signals/source-factories.spec.ts`'s hardcoded, ORDERED `sourceId` array.
4. `libs/signals/test/kinds.spec.ts`'s `PLUGINS`/`EXPECTED_KINDS` maps (keyed `'gcp-monitoring'`).
5. `libs/signals/src/plugins/index.ts`'s barrel export.
6. `apps/core-api/test/integration/signals.integration-spec.ts`'s hardcoded all-connected-sources
   assertions.
7. `libs/signals/src/plugins/shape-registry.ts`'s `STATIC_SHAPE_BY_SOURCE` (+
   `shape-registry.spec.ts`'s exact key-set assertion) — `GcpMonitoringPlugin`'s adapters are pure
   static functions of `raw` alone, exactly this registry's shape.
8. `libs/signals/test/window.spec.ts`'s `WINDOWED` map.
9. `apps/core-api/src/marketplace/marketplace.service.ts`'s `PLUGIN_BY_INTEGRATION` (`gcp:
   [GcpMonitoringPlugin]`) — FR-015 puts GCP into the marketplace's telemetry-capable set; without
   this entry `kindsForIntegration('gcp')` returns `[]`, showing GCP with an empty kinds column.

**Sequencing note (senior review S5, sharpened)**: see sibling story #278's R9 — both
`'azure-monitor'` and `'gcp-monitoring'` must land in the SAME edit to each of the three
EXACT-EQUALITY assertions (`source-factories.spec.ts`, `shape-registry.spec.ts`,
`signals.integration-spec.ts`'s hardcoded arrays), in the same combined ordering plan.md's Project
Structure section fixes for both features together.

## R10 (NEW) — Story #276's status is a planning input, not a blocker

See Clarifications Q1 and R6's CORRECTED block: `gh issue view 276` (2026-09-11) shows the sibling
story this feature's FR-016/US3 originally cited is still open with 0/12 sub-issues complete. This
feature carries its own local assertion of the same invariant, scoped to `gcp-monitoring` only —
sufficient for this feature's own Definition of Done and forward-compatible with #276 landing
later.

## R11 (NEW) — Integration Definition-of-Done (constitution v1.2.0/v1.3.0, senior review M6)

Identical finding to sibling story #278's R11 (neither feature originally carried these FRs).
Epic #627 is the live template; this feature follows it item for item:

1. **Docs guide update** (`apps/docs/src/pages/integrations/Gcp.tsx`, already exists from feature
   018i/20260818) — add the required IAM roles to a "Grant read access" step:
   `roles/monitoring.viewer` and `roles/logging.viewer` (least-privilege pair matching R5's
   corrected scope pair exactly — a service account passing `verify()` today with only Resource
   Manager viewer access is NOT guaranteed to already have these; this is safety-critical
   documentation, not decoration, since the alternative is a silent 403 the operator has no way to
   self-diagnose without this page naming the exact roles). Same screenshot-pending convention as
   every other integrations doc page (no annotated-screenshot pipeline exists yet in this repo; not
   a regression this feature introduces).
2. **Dynamic agent access** — free via the factory registry (R9 items 1-2); this feature's own
   local assertion (R6/R10) is the proof.
3. **Incident-triggering — explicit, re-derived deferral, filed as a follow-up issue.** GCP
   Monitoring has notification channels (including webhook) that could feed
   `libs/triggers`/`apps/core-api/src/triggers`, but that is separate provider-integration work
   with its own payload-shape research, out of scope for a read-plugin story — filed as a follow-up
   issue referenced in the PR, mirroring epic #627's #2204 and sibling story #278's own R11 item 3.
4. **Architecture page update** — `apps/docs/src/pages/architecture/Integrations.tsx`'s existing
   GCP row (currently cloud-config/verify-only) is corrected to reflect the new telemetry-read
   capability.

No Complexity Tracking entry needed.

## R8 — Constitution Check

All 7 principles evaluated:
- **I (Buy/Adopt)**: no new npm dependency; direct `fetch` + `node:crypto`, matching the existing
  `verify()` precedent. PASS.
- **II (Security/Isolation)**: credential resolution reuses `TenantCredentialResolver`'s existing
  per-tenant cache key and RLS-backed `ConfigStore` read — no new isolation mechanism. PASS.
- **III (Scale/Statelessness)**: the plugin holds only an in-memory bearer token inside the
  per-resolution-cache-entry plugin instance, bounded by the same 60s TTL as every other source —
  no new persistent or cross-request state. PASS.
- **IV (Event-Sourced Truth)**: no new event type; `RawResult`'s provenance envelope is unchanged.
  PASS.
- **V (Human-in-the-Loop)**: read-only, no write operation exposed. PASS.
- **VI (Monorepo/NestJS)**: pure addition inside `libs/signals` + `apps/core-api` +
  `libs/integrations`; no new service. PASS.
- **VII (Spec-Driven/Test-Backed)**: this document; tasks.md enumerates test coverage per FR/SC,
  including the nine-list registration (R9) and the Integration DoD (R11). PASS.

No Complexity Tracking entry needed — no principle is deviated from.
