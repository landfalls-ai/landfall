# Research: Azure Monitor Source Plugin

**Re-verified 2026-09-11 against `origin/dev` in this worktree** (`275-azure-gcp-telemetry`,
based on `dev` @ `bff795c2`), not against this document's own 2026-08-09 snapshot. `dev` moved
significantly in between: `specs/20260906-202137-pluggable-core` replaced the per-source `if`
ladders this document's R1/R2/R6 assumed with a `SourcePluginFactory` registry, and
`specs/20260910-152334-aws-security-signals` (epic #627) shipped three more AWS-backed plugins
through that new registry, discovering and fixing a class of registration-list/cache-keying bugs
along the way that this document must apply the lessons of.

**Senior design review (2026-09-11, second pass, adversarial)** found two of this document's
"verified against docs" claims were **factually wrong** (M1 below) and one registration-list
count was incomplete (M3, folded into R9). Both are corrected in place, marked **CORRECTED
2026-09-11 (senior review)**, rather than silently rewritten — the review's own text is quoted
where it pins down the exact mechanism, since getting this fact right matters more than tidy
prose.

## R0 (NEW) — The credential-proxy mechanism is a factory registry, not an `if` ladder

**What changed underneath this plan**: `TenantCredentialResolver.buildRegistry` (referenced by
R2/R6 below) no longer exists as a per-source `if (source === 'x')` chain. Every source
(`libs/signals/src/plugins/<x>/factory.ts`) now implements `SourcePluginFactory<C>`
(`libs/signals/src/plugins/factory.ts`): `sourceId`, `integrationId`, `proxyKey`,
`credentialSchema` (zod), `buildFrom(config, secrets, deps, target?)` (stored connection →
credentialed plugin, may be async, throws `SourceConfigError` on refusal), `create(pluginConfig,
deps?)` (typed config → plugin), and optionally `contextHint`/`entitlementFlag`/`memberAccounts`.
`SOURCE_TO_INTEGRATION` (`tenant-credential-resolver.ts:83-84`) is now `Object.fromEntries` over
the registered factories — it is a *read*, not a hand-maintained map — and
`TenantCredentialResolver.resolve()` is `this.factories.get(source)` + `factory.buildFrom(...)`,
naming no source anywhere in its own body (`source-factories.spec.ts` asserts this literally: "the
resolver names no source" and greps the file for `source === '` / `createPluginRegistry(`).
`proxy.ts`'s `createPluginRegistry` is likewise now `for (const factory of factories.list())
registry.register(factory.create(byKey[factory.proxyKey], deps))` — no per-source constructor
call.

**CORRECTED 2026-09-11 (senior review S1) — `sourceId` is `'azure-monitor'`, not `'azure'`.**
The original re-plan set `sourceId === integrationId === proxyKey === 'azure'`, reasoning Azure is
its own integration with no sibling source (unlike AWS's four sharing `'aws'`). The review's S1
finding: this claims the *whole provider namespace* for one source, the same shape of bug epic
#627's own M1 finding fixed for AWS — the first future Azure-side source (Sentinel, Defender for
Cloud, Resource Graph, all natural follow-ons to a first Azure Monitor plugin) would force a
`PRIMARY_SOURCE_OVERRIDES` entry and a re-derivation of every `INTEGRATION_TO_SOURCE` consumer,
exactly the migration #627's fix exists to avoid repeating — and it costs nothing to avoid now.
**Decision**: `AzureMonitorSourceFactory.sourceId = 'azure-monitor'` (matches the plugin class
name, `AzureMonitorPlugin`, the existing naming convention for every other source's `sourceId`),
`integrationId = 'azure'` (the stored connection / `IntegrationAdapter.id`, unchanged),
`proxyKey = 'azure'` (the `SignalsProxyConfig` key — **also** integration-shaped, not
source-shaped, per the review's S1: "proxyKey should be the INTEGRATION-shaped key... per #627's
M2 lesson" — `GuardDutySourceFactory.proxyKey` is `'aws'`, not `'guardduty'`, for the identical
reason: it indexes the one stored-connection shape per integration, shared by every source that
reads it). `SOURCE_TO_INTEGRATION['azure-monitor'] = 'azure'` and
`INTEGRATION_TO_SOURCE['azure'] = 'azure-monitor'` are both derived automatically, exactly as
`guardduty`→`aws` already is — no `PRIMARY_SOURCE_OVERRIDES` entry needed today (Azure has only
one source), but the naming no longer forecloses adding one later without a rename.

Every functional decision below (token exchange happens once per 60s window, no plaintext
credential in Redis, raw passthrough, discovery before query) is preserved from the original plan;
only the file this feature edits, and now the exact id strings, change.

## R1 — Plugin shape: mirror `DatadogPlugin` (not "CloudWatchPlugin as the only precedent")

**Decision**: Implement `AzureMonitorPlugin implements MetricsSource, LogsSource`
(`libs/signals/src/plugins/azure-monitor/azure-monitor.plugin.ts`) plus a sibling `factory.ts`
(`AzureMonitorSourceFactory implements SourcePluginFactory<AzureMonitorPluginConfig>`), matching
`libs/signals/src/plugins/coralogix/{coralogix.plugin.ts,factory.ts}` as the closest
single-integration-per-source precedent.

**Rationale**: `SourcePlugin` (`libs/signals/src/plugins/plugin.ts`) is a two-method read-only
contract already proven for providers with genuinely different SDK/auth shapes (AWS SDK v3
clients, the Datadog API client package). Azure has no comparable first-party Node SDK for the
specific data-plane surfaces needed without pulling in `@azure/identity`'s broader credential-chain
abstraction; this plugin uses direct `fetch`, matching `AzureIntegrationAdapter.verify()`'s
existing precedent. Zero new npm dependency (Principle I).

**CORRECTED 2026-09-11 (senior review S2) — the "only other dual-kind plugin" claim was wrong.**
The original draft said "CloudWatchPlugin is the only existing plugin backing two kinds
(metrics+logs) off one class" to justify mirroring CloudWatch's shape. That is false:
`DatadogPlugin implements MetricsSource, LogsSource` already exists (so does the dev-only
`FakeSourcePlugin`). Datadog is the **better** reference for this plugin specifically — it is
HTTP/`fetch`-based with a bearer-style credential and an `apiBase` override, exactly this plugin's
shape, versus CloudWatch's AWS-SDK-client construction, which has nothing analogous to override
for tests. **Decision**: mirror `DatadogPlugin`'s file/constructor/dispatch shape (injected
`fetchImpl`, a base-URL override field, a `dispatch(operation, params)` switch), while still
implementing both `MetricsCapability` and `LogsCapability` the way `CloudWatchPlugin` does (that
part of the original reasoning — "implement both canonical capabilities" — was correct; only the
"CloudWatch is the sole precedent for HTTP shape" framing was wrong).

**Alternatives considered**:
- `@azure/monitor-query` + `@azure/identity` SDK — rejected: pulls in MSAL/credential-chain
  machinery this feature doesn't need (the token exchange is one documented REST call, already
  implemented once in `azure-adapter.ts`), and would be the first Azure SDK dependency in a
  codebase that currently talks to Azure exclusively via raw `fetch`.
- A generic "cloud" plugin spanning AWS+Azure+GCP — rejected: `SourcePlugin.source` is a
  single-string identity that becomes the provenance tag on every `RawResult` and the key
  `SOURCE_TO_INTEGRATION` maps from; collapsing providers would break that 1:1 story.

## R2 — Token exchange happens once, per cache miss, inside the factory

**CORRECTED 2026-09-11 (R0)**: the exchange lives in `AzureMonitorSourceFactory.buildFrom(config,
secrets, deps)`, which `TenantCredentialResolver.build()` calls exactly once per cache miss,
bounded by `CREDENTIAL_CACHE_TTL_MS` (60s) — the same boundary FR-013 requires. Azure's OAuth2
client-credentials POST needs no host-level `FactoryDeps` field (unlike AWS's STS hop, which needs
`deps.aws`): `buildFrom` performs it directly with `deps.fetchImpl ?? fetch`, the same
injected-fetch convention `AzureIntegrationAdapter.verify()` already uses, and returns a plugin
constructed with the resulting bearer token via `this.create(...)`.

**Alternatives considered**: exchanging the token inside `invoke()` on every call (rejected —
multiplies Azure AD token requests by call volume) and a second, Azure-specific token cache
(rejected — the existing 60s credential cache already bounds "how long a resolved credential may
be reused" for every source).

## R3 — Two REST surfaces become one host, one token, one addressing scheme

**Decision (ORIGINAL)**: `AzureMonitorPlugin.operations()` advertises `discover`/`queryMetrics`
against Azure Resource Manager's Microsoft.Insights metrics surface, and `queryLogs` against Log
Analytics' dedicated data-plane host (`api.loganalytics.io`).

**CORRECTED 2026-09-11 (senior review M1 — WRONG FACT, fixed) — `api.loganalytics.io` is dropped
entirely; Log Analytics is queried through Azure Resource Manager instead.** The original R5 below
claimed the Log Analytics data-plane query API "accepts the same ARM-scoped bearer token" as the
management API. **That claim is false and would have caused a silent 401 in production**: Entra ID
access tokens are audience-bound (the `aud` claim baked into the token at mint time by the
`scope`/`resource` requested during exchange) — a token minted with `scope=
https://management.azure.com/.default` carries `aud: https://management.azure.com` and is rejected
outright by `api.loganalytics.io`, which expects `aud: https://api.loganalytics.io`. Authorization
(what a role lets a principal do) and audience (whether a token is even accepted as intended for
this API at all) are different axes; no role assignment fixes an audience mismatch.

The review offered two fixes: (a) exchange a second token for the `api.loganalytics.io/.default`
scope, or (b) drop the separate host and use Log Analytics' own ARM-proxied query route, which
accepts the identical ARM-scoped token every other operation already uses. **This plan takes (b)**,
per the review's own steer ("probably safer than juggling two token audiences") and because it
also resolves S3 below (discovery and query addressing become the same shape) for free, at the
cost of nothing — Microsoft documents this route ("Query Logs using Resource Manager") as a first-
class alternative to the dedicated data-plane API, not a workaround:

```
POST https://management.azure.com/{workspaceResourceId}/api/query?api-version=2017-10-01
Authorization: Bearer {access_token}   (the SAME ARM-scoped token discover/queryMetrics use)
Content-Type: application/json

{ "query": "{kql}", "timespan": "{iso8601interval}" }
```

where `workspaceResourceId` is the workspace's own ARM resource path,
`/subscriptions/{subscriptionId}/resourceGroups/{resourceGroup}/providers/Microsoft.OperationalInsights/workspaces/{workspaceName}`
— the exact same three-segment addressing `discoverLogs` (below) already needs to enumerate a
workspace's tables. **One token, one audience, one host, for all four operations.**
`AzureMonitorPluginConfig` therefore keeps exactly the one `accessToken` field the original plan
had (no second token field is ever needed) plus one base-URL override, `armBase` (test-only,
defaults to `https://management.azure.com`) — `logAnalyticsBase` from the original draft is
removed; there is no second host.

`AzureMonitorPlugin.operations()` advertises four operations, all against `armBase`:
- `discover` (`kind: 'metrics'`, `canonical: 'list'`) — `GET
  {armBase}/{resourceUri}/providers/Microsoft.Insights/metricDefinitions?api-version=2018-01-01`
  — Azure Monitor's real "what metrics exist for this resource" endpoint, the direct analogue of
  CloudWatch's `ListMetrics`.
- `queryMetrics` (`kind: 'metrics'`, `canonical: 'range'`) — `GET
  {armBase}/{resourceUri}/providers/Microsoft.Insights/metrics?api-version=2018-01-01&metricnames=
  {names}&timespan={start}/{end}&interval={duration}`.
- `discoverLogs` (`kind: 'logs'`, `canonical: 'streams'`) — `GET
  {armBase}/subscriptions/{subscriptionId}/resourceGroups/{resourceGroup}/providers/Microsoft.OperationalInsights/workspaces/{workspaceName}/tables?api-version=2022-10-01`
  — ARM's real "Tables - List" operation (the original draft's "no discovery endpoint for logs"
  claim was never checked against Microsoft's docs and was wrong — `LogsCapability.streams()` is a
  **required** method on any `LogsSource`, so this is not optional polish, it is load-bearing).
- `queryLogs` (`kind: 'logs'`, `canonical: 'range'`) — the ARM-proxied query route above, taking
  the SAME `subscriptionId`/`resourceGroup`/`workspaceName` triple `discoverLogs` takes (composed
  internally into `workspaceResourceId`) — **this is S3's fix**: an agent that just called
  `discoverLogs` with a given `(subscriptionId, resourceGroup, workspaceName)` already has exactly
  the parameters `queryLogs` needs, with no extra GUID lookup in between.

**Alternatives considered**: Azure Resource Graph as a discovery source — rejected as out of scope
(a different Azure surface with its own auth/query semantics); a second token audience (option
(a)) — rejected per the review's own risk framing, and because it would have left `discoverLogs`
and `queryLogs` addressed differently (S3) unless `discoverLogs` were also made to surface the
workspace's data-plane customer GUID, an extra field this ARM-only design needs nowhere.

## R4 — `classifyRaw` fallback branches + the canonical capability objects (mandatory mechanism)

**Decision**: `AzureMonitorPlugin implements MetricsSource, LogsSource`
(`libs/signals/src/plugins/kinds.ts`) — the PRIMARY shape-detection mechanism
(`libs/dashboard-engine/src/host/host.ts:254-255`'s own comment: "the RAW FALLBACK classifier...
asks here only when the adapter answered nothing"). Both capabilities delegate every canonical call
to `invoke()` (kinds.ts: "Canonical calls ALWAYS delegate to `invoke()`"). `classifyRaw`
(`libs/dashboard-engine/src/widget-plan/widget-plan.ts`) gains two additive, secondary-fallback
branches for a caller that bypasses the capability object via raw `invoke()`:
- Azure Monitor metrics: `value[].timeseries[]` present → `'metric-series'`.
- Log Analytics: `tables[].columns` + `tables[].rows` present → `'log-events'`.

**CORRECTED 2026-09-11 (senior review M4 — WRONG window-param scheme, three artifacts disagreed).**
The original drafts of research.md/data-model.md/the contract gave THREE different, mutually
inconsistent window-param shapes for the same operation (`timespan-start`/`timespan-end` vs.
`timespanStart`/`timespanEnd` vs. a single combined `timespan` param) — and none of them could
actually work: `window.spec.ts` asserts a `WINDOWS` entry's `start`/`end` strings appear VERBATIM
as keys in the operation's own `params`, and `WindowSpec.applyWindow` unconditionally writes TWO
separate keys (`out[spec.start]`, `out[spec.end]`) — there is no representation for a single
combined range param in this codebase's window model. But Azure Monitor's real `metrics` API (and,
per R3's fix, the ARM-proxied Log Analytics `query` API) both take ONE combined
`timespan=<start>/<end>` string. **Fix**: declare two SYNTHETIC params on the descriptor,
`timespanStart`/`timespanEnd` (documented in the contract as synthetic — not Azure's own literal
param name), and have `invoke()`'s dispatch compose them into the real `timespan=${start}/${end}`
string immediately before the actual HTTP call, deleting the two synthetic keys from what's sent.
All three artifacts (research/data-model/contract) now agree on this one scheme:

```ts
static readonly WINDOWS: Record<string, WindowSpec> = {
  queryMetrics: { start: 'timespanStart', end: 'timespanEnd', format: 'iso' },
  queryLogs: { start: 'timespanStart', end: 'timespanEnd', format: 'iso' },
  // discover / discoverLogs: no window key at all (pure listing calls) — the key is
  // OMITTED, never written as `undefined`, per the review's nit on `WINDOWS`'s Record type.
};
```

registered via `registerWindows('azure-monitor', AzureMonitorPlugin.WINDOWS)` at module load
(required for `libs/signals/src/plugins/index.ts`'s barrel import to have an effect at all).

Shape adapters (both pure static functions of `raw` alone — no credential dependency, so both are
also registered in `libs/signals/src/plugins/shape-registry.ts`'s `STATIC_SHAPE_BY_SOURCE`, see
R9 item 7):
- `metrics.toSeries(raw)`: maps `value[].timeseries[].data[]` (`.average ?? .total ?? .count ??
  .minimum ?? .maximum`, keyed by `.timeStamp`) into one `RawSeries` per `value[]` entry, named by
  `.name.value`; `undefined` for a non-metrics-shaped raw.
- `logs.toEntries(raw)`: maps `tables[0].rows[]` (field names from `tables[0].columns[].name`) into
  `LogEntry[]`, locating a `TimeGenerated`-named column for `t` and joining the remaining columns
  into `line`; `undefined` for a non-Log-Analytics-shaped raw.

Every operation's `kind`: `discover`/`queryMetrics` → `'metrics'`; `discoverLogs`/`queryLogs` →
`'logs'` — no new `SourceKind` value needed (Azure's two data types map onto the existing
four-value vocabulary exactly).

## R5 — Config: no new wizard field

**Decision**: Reuse `AzureIntegrationAdapter.configSchema` unchanged (`tenantId`, `clientId`,
`clientSecret`).

**CORRECTED 2026-09-11 (senior review M1) — the wrong claim this section made is now removed.**
The original text asserted "Log Analytics' data-plane query API accepts the same ARM-scoped bearer
token when the caller's service principal has the Log Analytics Reader role" as a **confirmed
fact against Microsoft's docs**. It was never actually checked and is false (R3's correction
above has the full mechanism). This section's actual FR-009 conclusion — no new wizard field — is
still correct, but for a different reason now: R3's ARM-proxy fix means Log Analytics needs no
second scope/audience at all, so the existing three-field service-principal connection remains
sufficient by construction, not by an unverified audience assumption.

**Alternatives considered**: a stored `workspaceId` wizard field for Log Analytics — rejected, a
resource identifier is supplied per-read as `invoke()` params
(`subscriptionId`/`resourceGroup`/`workspaceName`), exactly how CloudWatch's log-group name is
supplied per-call rather than stored at connection time.

## R6 — `AzureIntegrationAdapter.capabilities` gains `telemetry` only in this feature, not before

**Decision**: `capabilities = ['cloud']` becomes `['telemetry', 'cloud']`, landing together with
the plugin.

**CORRECTED 2026-09-11 (Clarifications Q1)**: sibling story #276 (the cross-provider standing
regression test FR-016 originally cited) has not shipped (still open, 0/12 sub-issues — `gh issue
view 276`), so this feature carries its own local, self-contained assertion of the same invariant
(`AzureIntegrationAdapter.capabilities.includes('telemetry') === true` AND
`createDefaultSourceFactoryRegistry().has('azure-monitor') === true`, asserted together),
forward-compatible with #276 landing later.

## R7 — Test strategy: local HTTP stub, no real Azure credential, mirrors `startDatadogStub`

**Decision**: `startAzureStub()` in `apps/core-api/test/integration/signals.integration-spec.ts`
serves two routes now (not three, per R3's fix — no separate Log Analytics host): the token
endpoint (`POST /:tenantId/oauth2/v2.0/token`) and every `armBase`-hosted route (metrics,
metricDefinitions, tables, and the ARM-proxied `api/query` route), returning canned, realistically
shaped Azure responses. `AzureMonitorPluginConfig` carries an optional `armBase`/token-endpoint
override (mirroring `datadogApiBase()`'s override pattern).

**CORRECTED 2026-09-11 (R0/R9)**: this feature also needs a plugin-local
`azure-monitor.factory.spec.ts` and `azure-monitor.conformance.spec.ts` under
`libs/signals/src/plugins/azure-monitor/`, the per-plugin unit-test convention epic #627's R1/R11
confirmed every existing source follows. The integration-spec `startAzureStub()` stays for the
end-to-end resolver→factory→plugin path; the plugin-local specs cover
`operations()`/`invoke()`/the shape adapters/`WINDOWS` table in isolation, with a stubbed
`fetchImpl`, no container.

## R9 (NEW) — Registration is NINE hardcoded lists, not four or six

**CORRECTED 2026-09-11 (senior review M3) — the original count (first "four", then revised to
"six" during the 2026-09-11 re-plan) was still short by three.** Register
`AzureMonitorSourceFactory` (and its plugin, where the list is plugin-keyed rather than
factory-keyed) in every one of the following NINE independent, differently-shaped hardcoded lists.
Items 1-6 were already identified; **items 7-9 are the review's finding**, each a real gap that
would make this feature's own stated correction (R4: "toSeries/toEntries is now primary,
classifyRaw is fallback") silently false for Azure in shipped code:

1. `libs/signals/src/registry/default-factories.ts`'s `defaultSourceFactories()` array (the lib's
   own canonical list).
2. `apps/core-api/src/signals/tenant-signals.module.ts`'s `buildSourceFactoryRegistry()`
   `.register(...)` chain.
3. `apps/core-api/src/signals/source-factories.spec.ts`'s hardcoded, ORDERED `sourceId` array.
4. `libs/signals/test/kinds.spec.ts`'s `PLUGINS`/`EXPECTED_KINDS` maps (keyed `'azure-monitor'`).
5. `libs/signals/src/plugins/index.ts`'s barrel export (required for the `WINDOWS` table's
   module-load-time `registerWindows` side effect to run at all).
6. `apps/core-api/test/integration/signals.integration-spec.ts`'s hardcoded all-connected-sources
   assertions (e.g. `toEqual(['cloudwatch', 'datadog', 'guardduty', 'securityhub', 'wafv2'])`) —
   MUST gain `'azure-monitor'` in the correct sorted position wherever a test builds a registry
   that includes it.
7. **`libs/signals/src/plugins/shape-registry.ts`'s `STATIC_SHAPE_BY_SOURCE`** — the
   credential-free source→`toSeries`/`toEntries` lookup the dashboard engine wires at DI time
   (`libs/signals/test/shape-registry.spec.ts` asserts the exact key set with `toEqual([...].sort())`
   and must gain `'azure-monitor'` too). `AzureMonitorPlugin`'s adapters are pure static functions
   of `raw` alone (R4) — exactly the shape this registry exists for — so omitting them here means
   the dashboard host's synchronous, DI-time-constructed render path never reaches Azure's shape
   adapter (only the async, credentialed per-tenant path would), silently falling back to
   `classifyRaw` on that path specifically. `guardduty`/`securityhub`/`wafv2` are the ONLY
   documented exemption (all `kind: 'changes'`, nothing to adapt) — that exemption does not extend
   to Azure, which is exactly metrics+logs.
8. **`libs/signals/test/window.spec.ts`'s `WINDOWED` map** — a DISTINCT hardcoded per-plugin table
   from `kinds.spec.ts`'s `PLUGINS` list (different file, different purpose: this one audits window
   param names against advertised operations). A plugin with a `WINDOWS` static not added here has
   its window table completely unaudited by that spec's three assertions.
9. **`apps/core-api/src/marketplace/marketplace.service.ts`'s `PLUGIN_BY_INTEGRATION`** — epic
   #627's own PR touched this same map. FR-015 flips `AzureIntegrationAdapter.capabilities` to
   include `telemetry`, which puts Azure into the marketplace catalogue's telemetry-capable set —
   but `kindsForIntegration` returns `[]` for any integration id absent from this map, so without
   an `azure: [AzureMonitorPlugin]` entry, Azure would appear in the marketplace listing as a
   telemetry source with an EMPTY kinds column, a direct, foreseeable, and otherwise-silent
   consequence.

**Sequencing note (senior review S5, sharpened)**: this feature and sibling story #279 (GCP) land
on the same branch. The real risk is not "one story reverting the other" (both are additive array
insertions; git merges them fine) — it is that three specific EXACT-EQUALITY test assertions fail
unless BOTH entries land in the SAME edit: `source-factories.spec.ts`'s `toEqual([...])` (item 3),
`shape-registry.spec.ts`'s `toEqual([...].sort())` (item 7), and
`signals.integration-spec.ts`'s hardcoded sources arrays (item 6). Both `'azure-monitor'` and
`'gcp-monitoring'` must be added to each of these three assertions in one combined edit, in the
same sorted/declared order plan.md's Project Structure section fixes.

## R10 (NEW) — Story #276's status is a planning input, not a blocker

See Clarifications Q1 and R6's CORRECTED block: `gh issue view 276` (2026-09-11) shows the sibling
story this feature's FR-016/US3 originally cited as its regression test is still open with 0/12
sub-issues complete. This feature does not depend on #276 landing first — it carries its own local
assertion of the same invariant, scoped to `azure-monitor` only, both sufficient for this
feature's own Definition of Done and forward-compatible with #276 landing later.

## R11 (NEW) — Integration Definition-of-Done (constitution v1.2.0/v1.3.0, senior review M6)

**Finding**: neither this feature nor sibling story #279 originally carried any of the four
mandatory Integration DoD items as explicit FRs, required because this materially changes an
externally-facing integration (Azure gains real telemetry reads, not just verify-only). Epic #627
(merged this session) is the live precedent for all four; this feature follows it item for item.

1. **Docs guide update** (`apps/docs/src/pages/integrations/Azure.tsx`, already exists from
   feature 018h/20260818) — add the required IAM role (`Reader` at minimum; `Monitoring Reader` +
   `Log Analytics Reader` for the least-privilege recommendation) to the "Grant a read-only role"
   step, and note in the Reference table that the same service principal now backs live telemetry
   reads, not just the connection health check. Screenshot convention: this page already ships
   `screenshot-pending` placeholder frames with a tracked-follow-up caption (the same convention
   every other integrations doc page in this repo uses today, since no annotated-screenshot
   pipeline exists yet) — this feature adds no new screenshot debt beyond what the page already
   carries; a real connection flow was never captured for this page yet, and remains a tracked
   follow-up, not a regression this feature introduces.
2. **Dynamic agent access** — free via the factory registry: `azure-monitor` reaches the
   investigator agent through `get_signal_catalog`/`query_signals`'s existing dynamic discovery,
   with zero agent-side special-casing, the moment the factory is registered (R9 items 1-2). This
   feature's own local assertion (R6/R10) is the proof.
3. **Incident-triggering — explicit, re-derived deferral, not silence.** Azure Monitor has real
   webhook-shaped triggers (Action Groups calling a webhook on an alert), but wiring one into
   `libs/triggers`/`apps/core-api/src/triggers` (the PagerDuty/Opsgenie webhook-guard pattern) is
   separate provider-integration work with its own auth/payload-shape research, out of scope for a
   read-plugin story. Filed as a follow-up issue (referenced in the PR, the same way epic #627
   filed #2204 for its own deferred incident-triggering work) rather than left as silent scope
   creep or silent omission.
4. **Architecture page update** — `apps/docs/src/pages/architecture/Integrations.tsx`'s existing
   Azure row (currently describing it as cloud-config/verify-only) is corrected to reflect the new
   telemetry-read capability, consistent with every other row on that page describing what a
   connected integration can actually do today.

No Complexity Tracking entry needed — this is documentation and a one-line capability/table
addition, not a new mechanism.

## R8 — Constitution Check

All 7 principles evaluated:
- **I (Buy/Adopt)**: no new npm dependency; direct `fetch`, matching the existing `verify()`
  precedent. PASS.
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
