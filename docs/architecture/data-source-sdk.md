# Data Source SDK as built: kinds, the Source Protocol, the catalog and the marketplace

Date: 2026-09-06. Status: **as planned, verified on merge.** The code this document describes lands in the same PR as the document (feature `20260906-204144-data-source-sdk`); every file path below is the path the plan assigns, and the reviewer of that PR checks each section against the diff before merge, then flips this line to "as-built reference, current". Where this document and the feature's `plan.md`/`research.md` disagree after merge, the code is right and this document gets corrected, not the other way round. Scope: `libs/signals` (the SDK itself), the retargeted consumers in `libs/dashboard-engine`, `libs/diagnosis-agent`, `libs/mcp-gateway`, `apps/edge`, and `apps/core-api`'s signals, marketplace and triggers wiring, migration `0057_source_installs`.

## What this document is

The feature's planning artifacts (`specs/20260906-204144-data-source-sdk/`) tell the design story: the spec's six user stories, the research decisions R1 to R12 with the senior review's fourteen findings, the data model and the two contracts. This is the record an architect reads afterwards to know what a "source" is in this codebase, how one registers, how a read travels, and what to check when someone adds one. It is written in the style of `cxi-as-built.md`: interfaces quoted as shipped, diagrams drawn from the code's own composition, and a "what stayed out" section that is verified, not assumed.

## TL;DR for an architect skimming

- A source is a `SourcePlugin` whose every `OperationDescriptor` now carries a required `kind` (`metrics | logs | changes | chat`). Sources that read metrics or logs also expose a capability object (`metrics`, `logs`) with canonical calls, a per-kind `WindowSpec`, and an optional shape adapter (`toSeries`, `toEntries`).
- Raw stays raw. `RawResult` is unchanged; shaping is optional, source-owned and best effort; every consumer falls back to the raw payload. Constitution v2.2.0 records this as superseding features 002 and 013's "never normalized" clarifications.
- Five per-vendor parsers and the frozen `abi.ts` vocabulary were deleted from the platform; a guard spec (`libs/signals/test/no-vendor-parsing.spec.ts`) fails the build if any vendor field name reappears outside `libs/signals/src/plugins/**`.
- The Landfall Source Protocol is one Zod schema rendered as OpenAPI (generated, committed, drift-tested) and protobuf (hand-written, drift-tested, descriptor embedded as JSON so no `.proto` ships in the image). One generic `remote` plugin connects any conforming service by base URL.
- Joining agents (Edge tool server, hosted manager connector, and the Go CLI in a follow-up PR) get `get_signal_catalog` and `query_signals` on top of the existing gated routes; no new door, no new credential family.
- The marketplace is one RLS table, `source_installs`, where absence of a row means installed. It gates the wizard card, the trigger door and the catalog entry per organization.
- Pluggable Core still owns the construction switch. This feature added two branches to it (`remote`, `fake`) in the existing shape and nothing else.

## 1. The interfaces, as shipped

### `SourceKind` and `OperationDescriptor` (`libs/signals/src/model/raw.ts`)

```ts
export type SourceKind = 'metrics' | 'logs' | 'changes' | 'chat';

export interface OperationDescriptor {
  operation: string;                  // the provider's own name: getMetricStatistics, rangeQuery, queryRange
  description: string;
  params: Record<string, string>;     // hints for the agent, not a schema
  kind: SourceKind;                   // NEW, required on every descriptor
  canonical?: 'list' | 'range' | 'streams';   // NEW: which canonical call this native op backs
  window?: WindowSpec;                // declared before; populated for the first time by this feature
}
```

`kind` is required, which is what forced every typed descriptor literal in the tree to be touched at once (nine plugins, `apps/core-api/src/signals/test-fixtures/fake-plugin.ts`, `live-data.spec.ts`, `tenant-plugin-registry-context-hint.spec.ts`, and the synthesized bootstrap descriptors in `apps/core-api/src/diagnosis/live-data.ts`). That was deliberate: an optional `kind` would have let a source ship undeclared and the discovery tools silently skip it.

### `WindowSpec` (`libs/signals/src/model/window.ts`), ownership moved

The shape is unchanged (`start`, `end`, `step?`, `format: date | iso | epoch-s | epoch-ms | epoch-ns | grafana`, `stepFormat?`, `minStepSeconds?`). What changed is who owns it. The central `OPERATION_WINDOWS` table is gone; each plugin class exports `static readonly WINDOWS: Record<string, WindowSpec>` keyed by operation, and `windowDescriptorFor(source, operation)` reads a static map assembled from those exports at module load. It is still static (no tenant registry, no I/O), which the dashboard engine's render-time lookup in `signals-data-proxy.ts` depends on; the senior-review note at the top of `window.ts` about render-time lookups having to be static is honored, only the table moved.

### Shapes (`libs/signals/src/model/shapes.ts`)

```ts
export interface RawSeries { label: string; unit?: string; points: Array<{ t: string; v: number }> }
export interface LogEntry  { t: string; line: string; labels?: Record<string, string>; stream?: string }
export function epochToIso(v: number | string): string;   // was widget-plan.ts's private iso()
```

`RawSeries` used to live in `libs/dashboard-engine/src/widget-plan/widget-plan.ts`; it moved here and dashboard-engine re-exports it for its one importer (`host.ts`). Invariants, enforced by conformance on fixtures: `points` and `entries` sorted ascending by `t`, `t` is ISO 8601, `v` finite.

### `MetricsSource` and `LogsSource` (`libs/signals/src/plugins/kinds.ts`)

```ts
export interface WindowBounds { fromMs: number; toMs: number }

export interface MetricsCapability {
  list(filter: { namespace?: string; match?: string }, ctx: TenantContext): Promise<RawResult>;
  range(q: { expr?: string; selector?: Record<string, unknown>; window: WindowBounds; step?: number }, ctx: TenantContext): Promise<RawResult>;
  instant?(q: { expr?: string; selector?: Record<string, unknown>; atMs?: number }, ctx: TenantContext): Promise<RawResult>;
  readonly window: WindowSpec;
  toSeries?(raw: unknown): RawSeries[] | undefined;
}
export interface LogsCapability {
  streams(filter: { prefix?: string; label?: string }, ctx: TenantContext): Promise<RawResult>;
  range(q: { query: string; window: WindowBounds; limit?: number }, ctx: TenantContext): Promise<RawResult>;
  readonly window: WindowSpec;
  toEntries?(raw: unknown): LogEntry[] | undefined;
}
export interface MetricsSource extends SourcePlugin { readonly metrics: MetricsCapability }
export interface LogsSource    extends SourcePlugin { readonly logs: LogsCapability }
export function isMetricsSource(p: SourcePlugin): p is MetricsSource;
export function isLogsSource(p: SourcePlugin): p is LogsSource;
```

Two things to notice. `range` takes `expr` **or** `selector`: `expr` is the source's own query language (PromQL, LogQL, a Datadog query string) and `selector` is for sources that address a metric by provider-shaped fields (CloudWatch's Namespace, MetricName, Dimensions). A source documents which it takes on its `canonical: 'range'` descriptor. And every canonical call **delegates to `invoke()`** with the source's own native operation, so the `signals.invoke` audit row, the scope guard and the `RawResult` provenance are byte-identical whether an agent named the native operation or a consumer called the canonical one. The capability objects are a second way in, not a second path through.

### Class relations

```
                 SourcePlugin  (libs/signals/src/plugins/plugin.ts, unchanged surface)
                   source: string
                   operations(): OperationDescriptor[]        ← every descriptor carries kind
                   invoke(operation, params, ctx): RawResult  ← raw, always
                   healthCheck(ctx)
                   static WINDOWS: Record<op, WindowSpec>     ← per plugin, replaces OPERATION_WINDOWS
                         ▲                     ▲
            extends      │                     │      extends
     ┌───────────────────┴───────┐   ┌─────────┴──────────────────┐
     │ MetricsSource             │   │ LogsSource                 │
     │   metrics: MetricsCapability │ │   logs: LogsCapability     │
     │     list / range / instant?  │ │     streams / range        │
     │     window: WindowSpec       │ │     window: WindowSpec     │
     │     toSeries?(raw)           │ │     toEntries?(raw)        │
     └──────────────┬───────────┘   └─────────────┬──────────────┘
                    │  implemented by (one class may implement both)
   ┌────────────────┼─────────────────────────────┼───────────────────────────┐
   │ cloudwatch  M+L│  datadog  M+L │ prometheus M │ loki  L │ coralogix  L    │
   │ grafana  M+L (computed from its stored datasource list)                   │
   │ sentry (logs kind on descriptors, no capability) │ github (changes) │ buzz (chat) │
   │ fake  M+L (LANDFALL_FAKE_SOURCE=1)  │  remote  M and/or L (from stored capabilities) │
   └───────────────────────────────────────────────────────────────────────────┘

   Consumers never import a plugin. They import the guards:
     isMetricsSource(p) / isLogsSource(p)   → the ports in live-data.ts, the host's `shape` dep,
                                              the watcher, live metrics, the widget planner
```

Which bundled plugin implements what, verified at merge against each `<plugin>.plugin.ts`:

| Plugin | `metrics` | `logs` | other kinds on descriptors |
|---|---|---|---|
| cloudwatch | list=`listMetrics`, range=`getMetricStatistics` | streams=`describeLogGroups`, range=`filterLogEvents` | `changes` (`lookupEvents`), `metrics` (`describeTargetHealth`, `describeServices`) |
| datadog | list=`listMetrics` (new native op), range=`queryMetrics` | streams=`listLogIndexes` (new native op), range=`listLogs` | |
| coralogix | not declared | streams=`discover`, range=`query` | |
| prometheus | list=`listMetrics`, range=`rangeQuery`, instant=`instantQuery` | none | `metrics` (`listAlerts`) |
| loki | none | streams=`listLabels` (the `describeLogGroups` alias is dropped), range=`queryRange` | |
| grafana | range=`queryDatasource` when a Prometheus-type datasource exists | range=`queryDatasource` for a Loki-type | capabilities computed at construction |
| sentry | none | none | `logs` on `listIssues`, `listIssueEvents` |
| github | none | none | `changes` |
| buzz | none | none | `chat` |
| remote | from stored capabilities | from stored capabilities | any |
| fake | yes | yes | |

## 2. Registration paths

Three paths end at the same `ConnectedPlugin` catalog entry (`libs/signals/src/registry/registry.ts`, unchanged fields plus `kinds: SourceKind[]` derived from the descriptors).

1. **Core package.** One folder `libs/signals/src/plugins/<name>/` holding the plugin class (descriptors with kinds, `WINDOWS`, capability objects, adapters), plus its `IntegrationAdapter` in `libs/integrations/src/<name>-adapter.ts` (config schema and `verify()`), plus its docs guide in `apps/docs`. The construction step is still the `buildRegistry` switch in `apps/core-api/src/signals/tenant-credential-resolver.ts` and the `SOURCE_TO_INTEGRATION` map; see section 7 for why that stays.
2. **Marketplace package, later.** Same folder shape, built by a screened third party: submission, isolated build, conformance plus a security screen, signing, a package index bundled into a release image. Designed for in the marketplace's data model (a future `source_packages` table beside `source_installs`), not built. Nothing in the admin surface changes when it arrives.
3. **Remote source, by URL.** `RemoteSourceIntegrationAdapter` (`libs/integrations/src/remote-source-adapter.ts`, id `remote-source`, capability `telemetry`, fields `baseUrl`, `transport: http | grpc`, `bearerToken`, `clientCert`, `clientKey`, `label`) and `RemoteSourcePlugin` (`libs/signals/src/plugins/remote/remote.plugin.ts`, source tag `remote`). `verify()` calls health then capabilities; `HealthResult` gained an optional `data` slot so both `configureForTenant` and `healthCheck` in `integrations.service.ts` can merge the captured capabilities into the row's `nonSecrets`, and `remote-source` is in `VERIFY_BEFORE_SAVE` so the row is never saved unverified. `operations()` returns the stored capabilities; `metrics` and `logs` are present only when the stored kinds include them; `toSeries`/`toEntries` read the optional `series`/`entries` of the last response.

The fake source (`libs/signals/src/plugins/fake/fake.plugin.ts`, deterministic seeded metrics and logs) takes path 1 with one twist: its `FakeIntegrationAdapter` (no secrets) is registered in `IntegrationsService` only when `LANDFALL_FAKE_SOURCE=1`, the same dev gate the Buzz adapter uses. It exists so the local harness can exercise discovery, query, widget and joining-agent paths with no vendor account (SC-007).

## 3. The Source Protocol

**One schema, two renderings.** `libs/signals/src/protocol/schema.ts` (Zod) is authoritative. `libs/signals/scripts/gen-protocol.mjs` renders it to `libs/signals/protocol/source-protocol.openapi.yaml` (via `@asteasolutions/zod-to-openapi` v7, a new dev dependency, Zod 3 line) and emits `libs/signals/src/protocol/source-proto.json.ts`, the protobufjs JSON descriptor as a TS constant. `libs/signals/proto/source.proto` is hand-written to mirror the schema message for message. Three specs keep them honest: the generated OpenAPI matches the committed file; the committed JSON descriptor matches a parse of `source.proto`; every RPC and field name in the proto appears in the Zod schema.

**Why the descriptor is embedded.** The CXI precedent resolves `cxi.proto` by filesystem path at runtime, and its bundling step was never done (no webpack asset rule, no Dockerfile copy), so it works only under ts-node and Jest. The remote client and the reference server build their package definition with `@grpc/proto-loader`'s `fromJSON()` over the embedded constant; no `.proto` is read from disk in any environment.

**Operations.** HTTP path and gRPC rpc, identical request and response fields:

| HTTP | gRPC | Request | Response |
|---|---|---|---|
| `GET /v1/capabilities` | `Capabilities` | | `{ protocolVersion: '1', source, kinds[], operations: OperationDescriptor[] }` |
| `GET /v1/health` | `Health` | | `{ ok, detail? }` |
| `POST /v1/invoke` | `Invoke` | `{ operation, params, tenant }` | `RawResult` |
| `POST /v1/metrics/list` | `MetricsList` | `{ namespace?, match?, tenant }` | `RawResult` |
| `POST /v1/metrics/range` | `MetricsRange` | `{ expr, window, step?, tenant }` | `RawResult` + `series?` |
| `POST /v1/logs/streams` | `LogsStreams` | `{ prefix?, label?, tenant }` | `RawResult` |
| `POST /v1/logs/range` | `LogsRange` | `{ query, window, limit?, tenant }` | `RawResult` + `entries?` |

`tenant` is `{ ref: string }`, an opaque per-connection id; never a tenant uuid. `raw` on gRPC is a JSON string (the CXI lesson: `google.protobuf.Struct` is lossy). Auth is `Authorization: Bearer` on HTTP and `authorization` metadata on gRPC; mTLS applies the connection's client cert as channel credentials (`combineChannelCredentials(createSsl(...), createFromMetadataGenerator(...))`). A 401/403 or `UNAUTHENTICATED`/`PERMISSION_DENIED` maps to `partial` with `error: 'credentials rejected'`. Responses over 4 MiB are truncated into `partial` with `error: 'response too large'`; timeouts reuse the bundled-source budget (the `signals-data-proxy` deadline; a per-call deadline on gRPC).

**Trigger payload.** `SourceTriggerPayload { landfallSource: 'remote', connectionId, title, severity: sev1..sev4, occurredAt?, entityHints?, dedupKey?, summary?, url?, kind?: trigger | recovery, links?: { label, url, kind?: runbook | dashboard | alert | link }[] (≤ 10, additive in v1; shown on the room's timeline, a `runbook` read at investigation start) }`, posted to the existing token ingest door `POST /triggers`. It is the last, narrowest branch of the `normalizeAutomated()` sniff chain in `apps/core-api/src/triggers/normalize.ts`; `normalizeRemoteSource()` yields `source: 'remote'`, `externalRef.system: 'remote:<connectionId>'`, `deliveryIdSource: 'provider'` when `dedupKey` is present else `'derived'`. `TriggerSourceSchema` gained `'remote'` additively. `resolveSeverity()` gained its own `remote` arm (basis `remote connection=<id> severity=<sev>`) so no remote incident is stamped with the CloudWatch default. Because the normalizer is pure and tenant-less, the connection check (exists, installed, `lastHealthStatus === 'connected'`) lives in `TriggersService.ingestAutomated`: 422 and a `trigger.rejected` audit row otherwise.

**Versioning.** `protocolVersion` is a string; v1 is additive-only. An unknown major version is refused at verify.

**Reference server.** `libs/signals/src/protocol/reference-server.ts`: plain Node `http` plus a `@grpc/grpc-js` server over a fake store, token `dev-token`. It is the conformance fixture for the remote plugin and the documented example for protocol authors.

## 4. The catalog flow: Beacon, and every agent that joins

### The query round-trip

```
  agent (Beacon tool / query_signals)
     │  { source, operation, params, connection?, account? }  under incident I
     ▼
  ① scope guard            source in I's catalog? operation advertised?  (guards.mjs / SignalsService)
     │                      joining agent: live SignalsProxyGrant + isIncidentOpen(I)
     │                      denial → audited + timeline event, stop
     ▼
  ② connection resolution  TenantCredentialResolver.configuredConnections(): the org's connection
     │                      for that source (account / service when several); install state checked
     │                      (source_installs; absence = installed)  → 'not-installed' refuses
     ▼
  ③ window                 if windowed: windowDescriptorFor(source, op) from the plugin's own WINDOWS
     │                      → bounds encoded the way the plugin declared (no central table)
     ▼
  ④ plugin.invoke()        bundled: vendor SDK / HTTP        remote: HttpSourceClient | GrpcSourceClient
     │                      canonical calls delegate here too         → /v1/invoke or /v1/<kind>/<call>
     │                      bounded by the proxy deadline and the 4 MiB cap
     ▼
  ⑤ RawResult              { source, operation, params, fetchedAt, raw, partial?, error?, series?, entries? }
     │                      failure → partial with reason, never a silent empty
     │                      signals.invoke audit: agent as actor, human as metadata
     ▼
  ⑥ shaping (consumers only)   host.deps.shape?(raw) → plugin.metrics.toSeries / logs.toEntries
                                undefined | [] | throw  → raw fallback (classifyRaw's structural sniff)
```

### Who reads the catalog

| Reader | Surface | Route | Actor recorded |
|---|---|---|---|
| Beacon | `ctx.scope.capabilities` built in `live-data.ts` | in-process `TenantPluginRegistry.listFor()` | the investigation |
| Edge tool server (`landfall-edge mcp-serve`) | tools `get_signal_catalog`, `query_signals` → daemon verbs `signals.catalog`, `signals.query` (`TOOL_VERBS`, they await the network) → `ControlPlaneClient.getSignalCatalog / querySignals` | **new** `GET /o/:slug/incidents/:id/plugins?agentInstanceId=` and the existing `POST …/plugins/:source/invoke` | `agentInstanceId` from the join, under the `SignalsProxyGrant` |
| Hosted manager connector (`libs/mcp-gateway`) | `READ_TOOLS` `get_signal_catalog`, `query_signals`, `requiredScope: 'mcp:read'`, `readOnly: true`, `incidentScopedOnly: true` (an org-scoped session is refused in `dispatchTool`) | `IncidentReader` → `SignalsService.listPlugins` / `invoke` | `'mcp-grant:<grantId>'` as the agent, the human as metadata |
| Go CLI (`landfall serve`) | same two tools | same two routes with the edge session it already holds | follow-up PR in `landfalls-ai/landfall-cli` (FR-018) |

The new incident-scoped catalog route is guarded exactly like `invoke` (edge short-circuit because it carries `:id`, then the live grant check and `isIncidentOpen`), so a guest or a revoked instance cannot list the catalog either. `GET /o/:slug/plugins` stays for humans and the web. `McpGatewayModule` imports `SignalsModule` (no cycle; `module-exports.spec.ts` is the check).

### What the retargeted consumers do now

| Site | Now |
|---|---|
| `libs/diagnosis-agent/src/tools.mjs` `discover_metrics` / `discover_log_groups` | call `ports.metrics.list` / `ports.logs.streams`; the port resolves the plugin, checks `isMetricsSource` / `isLogsSource`, refuses with the declared kinds when absent. Guard `canDiscoverKind(ctx, source, kind)` beside the name-based `canDiscover`. |
| `codegen.mjs` | `defaultOperationFor` picks the first advertised operation whose `kind` matches the widget type (`chart/stat/table → metrics`, `logView/timeline → logs`), preferring `canonical: 'range'`; the provider ladders are gone. |
| `runner.mjs` `renderScope` | renders `[kind]` and `(canonical)` markers. |
| `libs/dashboard-engine` `widget-plan.ts` `extractSeriesSet` | adapter result if passed, else the two structural fallbacks; vendor branches moved into the plugins' `toSeries`. |
| `host.ts`, `dashboards.engine.ts` | one optional `shape` dep, wired by core-api to the plugin's adapter via `source`; `extractValues`/`firstStat` deleted. |
| `signals-data-proxy.ts` | CloudWatch `Datapoints` rewrite removed; `ResolvedResource.kind` uses the `SourceKind` vocabulary for provenance only. |
| `watcher.service.ts`, `live-metrics.service.ts` | stay on `invoke()` with provider-shaped configs (now carrying `source`/`connectionId`, default `cloudwatch`/`default`); parsing goes through `toSeries`. |
| `abi.ts` | `SOURCES`/`OPERATIONS`/`RESOURCES` and `resolve*` removed; `IMPORT_ALLOWLIST`, `REQUIRED_EXPORTS`, `MAX_MEMORY_PAGES`, `DESCRIPTOR_SLOTS` stay (they have importers). |

## 5. The marketplace model

One table, migration `0057_source_installs`: `id, tenant_id (FK organizations, RESTRICT), source_id text (the integration id), installed boolean, changed_by, changed_at`, unique `(tenant_id, source_id)`, `tenant_isolation` RLS policy plus `FORCE ROW LEVEL SECURITY` plus the `landfall_app` grant copied byte for byte from `0056_buzz_integration`. Prisma model `SourceInstall`.

**Absence means installed.** No backfill; the 0055 convention (never configured resolves to the default, and the default is on). `resolveInstalled(row | null): boolean` in `libs/contracts/src/dto/marketplace.ts` is the one place that rule is written.

Routes (`apps/core-api/src/marketplace/`, `SessionAuthGuard` + `PoliciesGuard`): `GET /o/:slug/marketplace` (members may read), `POST /o/:slug/marketplace/:id/install` and `/uninstall` (admin), the latter `409 { reason: 'has-connections', connectionCount }` while a configured connection exists. Audit actions `marketplace.source.installed` / `marketplace.source.uninstalled` with `{ sourceId, before, after }`.

Enforcement points, all reading the same helper: `IntegrationsService.listProviders()` (wizard cards), `TenantCredentialResolver.configuredConnections()` (catalog and every read, denial reason `not-installed`), and the ingest normalizers for a source-attributed webhook (trigger door). The web gets a Marketplace tab beside Integrations (`apps/web/src/features/marketplace/`), cards grouped by kind, install/uninstall for admins, view-only for members.

`MarketplaceListing` is computed, not stored: `{ id, name, kinds, transport: 'hosted' | 'bundled', docsPath?, installed, connectionCount, changedAt?, changedBy? }`. The third-party path (FR-022) is a future `source_packages` index with signatures; nothing in this surface changes when it exists.

## 6. Conformance, and the fake source in the harness

`libs/signals/src/testing/conformance.ts` exports `sourceConformance(name, factory, fixtures)`, producing one Jest `describe`. Every bundled plugin has a `<plugin>.conformance.spec.ts`; the remote plugin runs it over HTTP and over gRPC against the in-process reference server. It asserts: every advertised operation invokes or fails with a typed error; unknown operations fail; windowed operations declare an applicable window; each declared kind's canonical operations are wired; `toSeries`/`toEntries` return well-ordered results on fixtures; the health check fails closed on empty configuration; a descriptor with `canonical` belongs to a plugin implementing that kind.

The local harness (`libs/diagnosis-agent/local-harness/`) gains `--with-fake-source`: `bootstrap.ts` configures a `fake` connection through the ordinary wizard route (core-api must run with `LANDFALL_FAKE_SOURCE=1`) and `checks/sdk.ts` asserts discovery reaches both `cloudwatch` and `fake`, a chart widget is built from `fake` via `toSeries`, a log widget via `toEntries`, and a joining agent can read from `fake`.

## 7. What Pluggable Core still owns, verified

- The `buildRegistry` switch in `tenant-credential-resolver.ts` and the `SOURCE_TO_INTEGRATION` map. This feature added the `remote` and `fake` branches in the established shape and did not collapse the switch (operator decision, spec clarification Q4; Complexity Tracking in `plan.md`). When Pluggable Core merges, those two branches fold into their per-source definitions on rebase, together with each plugin's `WINDOWS`, capability objects and adapters.
- Trigger provider objects. `'remote'` was added to `TriggerSourceSchema` additively and `normalizeRemoteSource()` was appended as the last sniff branch, the way every source since Buzz has done; no provider registry was introduced here.
- Nothing in this feature registers a source anywhere except through that switch. If Pluggable Core is abandoned, the switch stays as it is and everything here still runs.

## 8. What stayed out of every source, verified

- No write operation. `SourcePlugin` still has no write method, the protocol has no write RPC, the Edge verbs are reads, the connector tools are `readOnly: true`. Suggest-only remediation (constitution v2.0.0) is untouched.
- No credential family. Remote credentials go through the existing secret-manager path in `prisma-config-store.ts`; joining agents read under the grants they already had.
- No per-vendor parsing outside `libs/signals/src/plugins/**` (the SC-003 guard spec greps `libs/dashboard-engine/src`, `apps/core-api/src/incidents/watcher`, `apps/core-api/src/live-metrics`, `libs/diagnosis-agent/src` for `Datapoints|MetricDataResults|pointlist|resultType`).
- No new timeline event types, no new background role, no in-memory cross-request state (remote capabilities live on the connection row).

## 9. Adding a source: the SC-005 review checklist

SC-005 says adding a bundled source edits files in exactly one source package plus its docs guide, and a review checklist confirms no platform file changed. The reviewer of any PR titled "add source <name>" checks:

- [ ] Every code change is under `libs/signals/src/plugins/<name>/` (plugin class with `kind` on every descriptor, `static WINDOWS`, `metrics`/`logs` capability objects for the kinds it declares, `toSeries`/`toEntries` if it can shape, `<name>.conformance.spec.ts`) and `libs/integrations/src/<name>-adapter.ts` (config schema, `verify()`), plus the docs guide (`apps/docs/src/pages/integrations/<Name>.tsx`, its `nav.ts` entry, `App.tsx` route, `DocsIndex` card, a `/triggering/<name>` page if it can open an incident, and one line on `architecture/Integrations.tsx`).
- [ ] Until Pluggable Core merges, the only permitted platform edits are the one `buildRegistry` branch and the one `SOURCE_TO_INTEGRATION` entry in `tenant-credential-resolver.ts`, in the existing shape. After it merges, none.
- [ ] No edit to `libs/dashboard-engine`, `libs/diagnosis-agent`, `libs/mcp-gateway`, `apps/edge`, the watcher, live metrics, `live-data.ts`, `codegen.mjs`, `tools.mjs` or `window.ts`. If the source "needs" one, the source is missing a kind, a window declaration or an adapter, not the platform a branch.
- [ ] No vendor field names anywhere outside the package (`no-vendor-parsing.spec.ts` is green).
- [ ] `sourceConformance` passes for the new plugin; discovery reaches it in the local harness with no alias operations.
- [ ] The marketplace lists it with no code change (it is an adapter with capability `telemetry`, which is all the listing reads).
- [ ] The docs guide has real screenshots of the connection flow, and the architecture page's per-integration table has its row.

## 10. Where things live

| Concern | Path |
|---|---|
| Kinds, descriptors, shapes, windows | `libs/signals/src/model/{raw,shapes,window}.ts` |
| Capability interfaces and guards | `libs/signals/src/plugins/kinds.ts` |
| Bundled plugins, fake, remote | `libs/signals/src/plugins/<name>/`, `plugins/fake/`, `plugins/remote/{remote.plugin,http-client,grpc-client}.ts` |
| Protocol schema, generated artifacts, reference server | `libs/signals/src/protocol/{schema,source-proto.json,reference-server}.ts`, `libs/signals/protocol/source-protocol.openapi.yaml`, `libs/signals/proto/source.proto`, `libs/signals/scripts/gen-protocol.mjs` |
| Conformance | `libs/signals/src/testing/conformance.ts`, `libs/signals/test/*.conformance.spec.ts`, `libs/signals/test/no-vendor-parsing.spec.ts` |
| Adapters | `libs/integrations/src/{remote-source-adapter,fake-source-adapter}.ts`, `types.ts` (`HealthResult.data?`) |
| Marketplace | `libs/persistence/prisma/migrations/0057_source_installs/`, `libs/contracts/src/dto/marketplace.ts`, `apps/core-api/src/marketplace/`, `apps/web/src/features/marketplace/` |
| Catalog route, resolver branches | `apps/core-api/src/signals/{signals.controller,signals.service,tenant-credential-resolver,tenant-plugin-registry}.ts` |
| Remote trigger | `apps/core-api/src/triggers/{normalize,triggers.service,resolve}.ts`, `libs/contracts/src/trigger-events.ts` |
| Joining-agent tools | `apps/edge/src/daemon/ipc/protocol.ts`, `daemon/control-plane/client.ts`, `mcp-serve/main.ts`; `libs/mcp-gateway/src/{tools,mapping,types}.ts`, `apps/core-api/src/mcp-gateway/incident-reader.ts` |
| Harness | `libs/diagnosis-agent/local-harness/{bootstrap,checks/sdk}.ts` |
| Docs site | `apps/docs/src/pages/{integrations/RemoteSource,triggering/RemoteSource,architecture/DataSources,reference/SourceSdk}.tsx`, `architecture/Integrations.tsx` |
| Constitution | `.specify/memory/constitution.md` v2.2.0 (raw passthrough plus optional source-owned shaping) |

## Provenance

Written 2026-09-06 from `specs/20260906-204144-data-source-sdk/{spec,plan,research,data-model}.md` and `contracts/{source-protocol,platform-api}.md`, all verified by their authors against `origin/dev` at `a67dcc7b` and by the senior design review against `87f67080`. To be re-verified against the merged diff and re-stamped "as-built reference, current" by the merging reviewer.
