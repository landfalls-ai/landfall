# Research: Data Source SDK

**Feature**: `20260906-204144-data-source-sdk` | **Date**: 2026-09-06
**Verified against**: `origin/dev` at `a67dcc7b` (this worktree's base). Every file:line below was
read from that tree on 2026-09-06, not from prose in `CLAUDE.md`, `EDGE_AGENT_INTEGRATION.md`,
or the design page.

Each decision follows the SDD shape: decision, rationale, alternatives. Decisions marked
**(operator)** were made by the operator in the design exchange and are recorded, not re-opened.

---

## R1. Where `kind` lives, and how canonical operations are expressed

**Decision**: `kind` becomes a required field on `OperationDescriptor`
(`libs/signals/src/model/raw.ts:52-62`), typed `SourceKind = 'metrics' | 'logs' | 'changes' |
'chat'`. Canonical operations are expressed as two optional capability objects on a plugin,
`metrics` and `logs`, declared by two new interfaces `MetricsSource` and `LogsSource` that extend
`SourcePlugin` (`libs/signals/src/plugins/plugin.ts:22-37`). Each capability object carries the
canonical calls (`list`/`range` for metrics, `streams`/`range` for logs), the kind's `WindowSpec`,
and an optional shape adapter (`toSeries` / `toEntries`). Type guards `isMetricsSource(p)` /
`isLogsSource(p)` are exported for consumers.

The per-kind window replaces the static table: `OPERATION_WINDOWS` in
`libs/signals/src/model/window.ts:28-51` is deleted, and `windowDescriptorFor(source, operation)`
(`window.ts:53`) is re-implemented over a **static per-plugin table that each plugin class
exports** (`static readonly WINDOWS`) so the dashboard engine's render-time lookup
(`libs/dashboard-engine/src/proxy/signals-data-proxy.ts:47`) still never touches the per-tenant
registry. The existing `libs/signals/test/window.spec.ts:13-30` trick (`Object.create(Plugin.
prototype).operations()`, no constructor) keeps working, and the descriptor's `window?` field is
populated from that same static table (it is declared today at `raw.ts:59-61` but nothing fills
it; this feature is the first to). `OPERATION_WINDOWS` is a public export used only by
`libs/signals/test/window.spec.ts:1,22`, which is rewritten against the per-plugin statics
(senior review finding 6). One source of truth per plugin, not one global table.

**Rationale**: `OperationDescriptor` already flows verbatim from plugin to catalog to agent prompt
(`apps/core-api/src/diagnosis/live-data.ts:169-205`, `libs/diagnosis-agent/src/runner.mjs:115-145`),
so a field on it reaches every consumer with no new plumbing. Capability objects rather than
canonical *operation names* in `operations()` keep the raw-invoke path untouched: an agent's
free-form `query_metric` still names the provider's own operation. The window decision honours
the senior-review finding recorded in `window.ts:1-12` (render-time lookups must be static).

**Alternatives considered**:
- *Canonical operation names registered inside `operations()`* (e.g. advertise `metrics.range`
  alongside `rangeQuery`). Rejected: doubles every catalog, and the guards in
  `libs/diagnosis-agent/src/guards.mjs:24-28` match on operation string equality, so both names
  would need scope entries.
- *Keep `OPERATION_WINDOWS` central and add a `kind` table beside it.* Rejected: it is exactly the
  per-vendor central table the spec's FR-003 forbids, and each new source would edit it.
- *Infer kind from payload shape* (what `classifyRaw` does today,
  `libs/dashboard-engine/src/widget-plan/widget-plan.ts:29-39`). Rejected: the failure mode the
  spec exists to fix; a Loki `streams` result had to be special-cased there after a live throw
  (comment at `widget-plan.ts:226-230`).

## R2. Raw on the wire, shaping owned by the source **(operator)**

**Decision**: `RawResult` is unchanged. `toSeries(raw): RawSeries[] | undefined` and
`toEntries(raw): LogEntry[] | undefined` are optional methods on the capability objects, best
effort, and every consumer wraps them: `undefined`, empty, or a throw means "use the raw path as
today". `RawSeries` moves from `libs/dashboard-engine/src/widget-plan/widget-plan.ts:141-145`
into `libs/signals` (re-exported by dashboard-engine for its one importer, `host.ts:18`) and a sibling `LogEntry
{ t: string; line: string; labels?: Record<string,string> }` is added. The private `iso()` helper
(`widget-plan.ts:149-165`) moves to `libs/signals` as `epochToIso()` so plugins can share it.

The constitution gains a Sync Impact entry (v2.2.0, MINOR: a clarification, not a new principle)
under Principle I's "portable dashboard contract" and Platform Constraints: *"Provider payloads
pass through raw; a source MAY offer an optional shape adapter; consumers MUST fall back to raw.
Supersedes the 002/013 'never normalized' clarifications."* This lands as the first task, before
any consumer edit.

**Rationale**: keeps the resilience property 002/013 wanted (a vendor format change cannot break
the platform) while ending the per-vendor parsing in five platform files. The shaping code moves
next to the vendor knowledge that already lives in the plugin.

**Alternatives considered**: a mandatory normalized model (rejected by the operator, and by 002's
original clarification); leaving `extractSeriesSet` central and adding branches per source
(status quo, rejected by the spec).

## R3. Consumer retargeting, site by site

All sites verified; none needs a signature change because `source`/`operation` are already in
hand at each (`host.ts:196`, `watcher.service.ts:198`).

| Site | Today | Decision |
|---|---|---|
| `libs/diagnosis-agent/src/tools.mjs:75-97` `discover_metrics` / `discover_log_groups` | hard-code `listMetrics`/`Namespace`, `describeLogGroups`/`logGroupNamePrefix` | Call new ports `ports.metrics.list(ctx, {source, connection, account, namespace})` and `ports.logs.streams(...)`; the port (in `live-data.ts`) resolves the plugin, checks `isMetricsSource`, and refuses with the declared kinds when absent. The ports literal is built in two places, `diagnosis.service.ts:465-471` and `chat-reaction.service.ts:337-360`, both updated. Guard: a new `canDiscoverKind(ctx, source, kind)` beside the name-based `canDiscover` (`guards.mjs:48-50`), allowed when the catalog entry for the source has any operation of that kind; `guards.test.mjs` extended (senior review finding 8). |
| `libs/diagnosis-agent/src/codegen.mjs:8,76-83` `OP_FOR` + fallback ladders | provider-ordered lists | `defaultOperationFor` picks the first advertised operation whose `kind` matches the widget type's kind (`chart/stat/table → metrics`, `logView/timeline → logs`), preferring the plugin's canonical range op when the catalog marks it (`canonical: 'range'` flag on the descriptor). Ladders deleted. |
| `libs/diagnosis-agent/src/runner.mjs:115-145` `renderScope` | renders operation/description/params | Renders `[kind]` and `(canonical)` markers so the model sees them. |
| `libs/dashboard-engine/src/widget-plan/widget-plan.ts:182-250` `extractSeriesSet` | per-vendor branches | Body becomes: shape-adapter result if the caller passed one, else the two structural fallbacks (bare number, numeric array, legacy `series[]`). The CloudWatch, Datadog, Prometheus/Loki branches move into those plugins' `toSeries`. `classifyRaw` keeps structural sniffing as the raw fallback only. |
| `libs/dashboard-engine/src/host/host.ts:200-216, 263-274` | `extractSeriesSet(raw.raw)` then `classifyRaw` fork | `deps.shape?.(raw)` (a new optional host dep that core-api wires to the plugin's adapter via `source`) first; fall back exactly as today. `extractValues`/`firstStat` (`host.ts:53-82`) deleted; CloudWatch's `toSeries` covers them. |
| `libs/dashboard-engine/src/proxy/signals-data-proxy.ts:66-76` | rewrites CloudWatch `Datapoints` when `kind === 'metric'` | Rewrite removed; `ResolvedResource.kind` renamed to the new `SourceKind` vocabulary (`'metric' → 'metrics'`, `'log' → 'logs'`, `'metric-data'` dropped) and used only for provenance. `apps/core-api/src/dashboards/live-resource-catalog.ts:65,82,103` updated to match. |
| `apps/core-api/src/incidents/watcher/watcher.service.ts:159-175, 229-241, 311-349` | `'cloudwatch'` + `getMetricStatistics`/`filterLogEvents`, hand-parses `Datapoints` | Threshold and log-source configs gain `source`/`connectionId` (default `cloudwatch`/`default` for existing rows, no migration: they are JSON already); reads stay on `invoke()` with the source's own native operation and params (the configs are provider-shaped already); what changes is parsing: crossing detection uses the plugin's `toSeries` (max/min over points) instead of reading `Datapoints` (senior review finding 13). |
| `apps/core-api/src/live-metrics/live-metrics.service.ts:87-110` | same | Same treatment; the five hard-coded CloudFront definitions stay (they are the demo scenario's), read via `invoke()` + `toSeries`. |
| `libs/dashboard-engine/src/abi/abi.ts:28-46` `SOURCES`/`OPERATIONS`/`RESOURCES` + `resolve*` | frozen list, **no consumers** (grep verified) | Those exports removed. The file stays: `IMPORT_ALLOWLIST`, `REQUIRED_EXPORTS`, `MAX_MEMORY_PAGES`, `DESCRIPTOR_SLOTS` (`abi.ts:10-24`) are imported by `build-pipeline.ts:18` and `host.ts:17` (senior review finding 2). |
| `apps/core-api/src/diagnosis/live-data.ts:193` synthesized bootstrap descriptors | no `kind` | Get `kind` from the plugin's own descriptor when present, else `metrics`/`logs` by the operation's known role. |
| `apps/core-api/src/dashboards/dashboards.engine.ts:331-334` | second `shaped ?? shapeSeriesSet` fork | Uses the same `shape` dep as the host so there is one decision, not two. |

**Guard test** (SC-003): a new `libs/signals/test/no-vendor-parsing.spec.ts` greps
`libs/dashboard-engine/src`, `apps/core-api/src/incidents/watcher`, `apps/core-api/src/live-metrics`,
`libs/diagnosis-agent/src` for `Datapoints|MetricDataResults|pointlist|resultType` and fails on a
hit outside `libs/signals/src/plugins/**`.

## R4. Signal tools for agents that join an investigation

**Finding that changes the spec's wording**: there are two distinct "joining agent" surfaces in
the monorepo, with different auth models, and neither is what the spec loosely called "the hosted
tool gateway backed by the signals-proxy grant":

1. **The Edge tool server** (`apps/edge/src/mcp-serve/main.ts:48`, eight stdio tools; the process
   never holds a token, `main.ts:18-22`) talks to the Edge daemon over IPC verbs
   (`apps/edge/src/daemon/ipc/protocol.ts:64,126,243`), and the daemon talks to core-api through
   `ControlPlaneClient` (`apps/edge/src/daemon/control-plane/client.ts`) with the 8-hour edge
   session redeemed from a `/j/<code>` link (`edge-share.service.ts:200-218`) plus the server-issued
   `agentInstanceId` from `POST …/edge/join` (`edge.service.ts:87-105`), which is also where the
   `SignalsProxyGrant` is minted. `POST /o/:slug/incidents/:id/plugins/:source/invoke`
   (`signals.controller.ts:92-152`) already checks that grant when `req.user.edge && body.
   agentInstanceId`. **This is the joining-agent path the spec's User Story 1 describes**, and the
   Go CLI (`landfall serve`) redeems the identical session (`client.ts:434` comment).
2. **The hosted manager connector** (`libs/mcp-gateway`, `apps/core-api/src/mcp-gateway`) is an
   OAuth connector with scopes `mcp:read` / `mcp:ack` (`libs/mcp-gateway/src/types.ts:326`), a
   data-only tool catalog dispatched by `switch` (`mapping.ts:120`), an incident-scoped route
   (`mcp-gateway.controller.ts:349`), DI into core-api services via `McpIncidentReader`
   (`incident-reader.ts:108-119`), and **no signals grant**. Its actor is the OAuth `McpGrant`.

**Decision**:
- **Edge (in scope, monorepo)**: two new daemon verbs `signals.catalog` and `signals.query` in
  `TOOL_VERBS` (`protocol.ts:243`; not `READ_VERBS`, which by contract never await the network,
  `protocol.ts:224-227`), two `ControlPlaneClient` methods (`getSignalCatalog`,
  `querySignals`) following the grant-checked precedent `readGuardrailConfig` (`client.ts:363-378`,
  `ensureAgentInstance()` first, a 403 is surfaced not swallowed), and two tools
  `get_signal_catalog` / `query_signals` added to `MCP_SERVE_TOOLS`, `TOOL_DEFINITIONS` (`main.ts:95`)
  and `createToolHandlers` (`main.ts:221`). The Edge specs that enumerate verbs and tools
  (`us7-mcp-serve.spec.ts:64` asserts the CLI's eight tool names in order; `us7-daemon-verbs.spec.ts`,
  `ipc-server.spec.ts`, `panel-surface.spec.ts`) are updated in the same change, and the parity
  assertion is reworded to ten tools with a note that the CLI PR follows (senior review finding 7).
  `query_signals` input: `{ source, operation, params?,
  connection?, account? }`; output: the `RawResult` JSON. `get_signal_catalog` output: the
  incident-scoped `ConnectedPlugin[]` with kinds.
- **A new incident-scoped catalog route** `GET /o/:slug/incidents/:id/plugins?agentInstanceId=`
  in `signals.controller.ts`, guarded like `invoke` (edge short-circuit eligible because it carries
  `:id`, then the live-grant check and `isIncidentOpen`), so a guest or a revoked instance cannot
  list the catalog either. The existing `GET /o/:slug/plugins` stays for humans and the web.
- **Hosted connector (in scope, monorepo)**: `get_signal_catalog` and `query_signals` are added to
  `READ_TOOLS` with `requiredScope: 'mcp:read'`, `readOnly: true`, and a new `incidentScopedOnly:
  true` flag enforced in `dispatchTool` (an organization-scoped session is refused), backed by two
  new `IncidentReader` methods that call `SignalsService.listPlugins` and `SignalsService.invoke`
  with `ctx.actorId = scope.sub` and `attribution = { agentInstanceId: 'mcp-grant:' + scope.grantId }`
  so the audit row (`signals.service.ts:246-263`) names the connector grant as the agent and the
  human as metadata, matching how edge agents are recorded. `LOCAL_BRIDGE_WRITE_TOOLS`
  (`tools.ts:303`) is untouched; both new tools are reads. Also touched: the `ReadToolName`
  union (`types.ts:305-316`), the reader fakes in `libs/mcp-gateway/test/fixtures.ts` and
  `incident-reader.visibility.spec.ts`, and `McpGatewayModule.imports` gains `SignalsModule`
  (no cycle: `SignalsModule` imports `IncidentsModule`, which does not import the gateway;
  `module-exports.spec.ts:99` is the check) (senior review finding 10).
- **Go CLI (follow-up PR)**: the same two tools, calling the two routes with the edge session and
  the agent instance id it already holds.

**Rationale**: reuses the grant, the audit split (agent as actor, human as metadata) and the
resolve-time revocation that already exist; adds no new credential family; keeps the manager
connector's scope model intact by making both tools reads pinned to an incident.

**Alternatives considered**: a new gRPC/HTTP "agent API" (a parallel door, rejected); letting the
tool server call core-api directly (violates the Edge design where the tool process holds no
token); granting `query_signals` only under a new `mcp:signals` scope (deferred: the connector's
consent screen and token issuance would both change; `mcp:read` plus incident pinning is enough
for a read that the same human could run in the web).

## R5. The Landfall Source Protocol: schema, HTTP form, gRPC form

**Decision**: one Zod schema module, `libs/signals/src/protocol/schema.ts`, is the single source.
From it:
- the **HTTP form** is served by a NestJS-free contract document `contracts/source-protocol.openapi.yaml`
  generated by a script (`libs/signals/scripts/gen-protocol.mjs`, using `zod-to-openapi`, a new
  dev dependency) and checked in; a spec asserts the generated file matches the committed one;
-   the **gRPC form** is `libs/signals/proto/source.proto`, hand-written to mirror the schema
  message for message, with payload fields carried as JSON strings exactly as CXI does
  (`libs/cxi/proto/cxi.proto`, header comment: `google.protobuf.Struct` is lossy). **The runtime
  never reads the `.proto` from disk**: `gen-protocol.mjs` also emits
  `libs/signals/src/protocol/source-proto.json.ts` (the protobufjs JSON descriptor as a TS
  constant), and the client/server build their package definition with `@grpc/proto-loader`'s
  `fromJSON()`. Senior review finding 1: the CXI precedent resolves `cxi.proto` by filesystem path
  (`libs/cxi/src/grpc/proto-path.ts:22-30`) and its bundling step was never done
  (`apps/core-api/webpack.config.js` has no assets entry; `deploy/docker/core-api.Dockerfile:46-74`
  copies no proto), so it works only under ts-node and Jest. Embedding the descriptor avoids
  both a webpack asset rule and a Dockerfile change. A spec parses `source.proto` and asserts
  the committed JSON descriptor matches it, and a second spec asserts every RPC and field name
  appears in the Zod schema.

Operations (HTTP path → gRPC rpc): `GET /v1/capabilities → Capabilities`, `GET /v1/health →
Health`, `POST /v1/invoke → Invoke`, `POST /v1/metrics/list → MetricsList`, `POST /v1/metrics/range
→ MetricsRange`, `POST /v1/logs/streams → LogsStreams`, `POST /v1/logs/range → LogsRange`.
Every response is the `RawResult` envelope plus optional `series` / `entries`. Auth: `Authorization:
Bearer <token>` on HTTP; the same token as `authorization` metadata on gRPC; mTLS is declared in
the connection schema (client cert + key as secrets) and applied as channel credentials. Timeouts
reuse the bundled-source budget (the `signals-data-proxy` deadline); gRPC uses a per-call deadline.

**Rationale**: the repo already carries `@grpc/grpc-js` 1.14.4 and `@grpc/proto-loader` 0.8.1
as per-lib dependencies (`libs/cxi/package.json:8-9`; `libs/signals/package.json` exists and
declares them the same way) and the client-construction pattern
(`apps/core-api/src/edge/grpc-context-driver.ts:16-66`, insecure channel; the remote client adds
`createSsl` plus `createFromMetadataGenerator` for the bearer). Zod is the contracts language of
the monorepo (`libs/contracts`). The remote plugin never becomes a NestJS controller, so the
existing decorator-driven `@nestjs/swagger` setup (`apps/core-api/src/openapi.ts:29-96`) cannot
produce its document; `@asteasolutions/zod-to-openapi` **v7** (Zod 3 line, matching
`libs/contracts/package.json:9` `zod ^3.23`) is a new dev dependency, recorded under Principle I
(senior review finding 11).

**Alternatives considered**: protobuf-first with generated TS (adds `buf` tooling and a codegen
step the monorepo does not have; CXI chose proto-loader for the same reason); Connect-RPC
(one transport for both, but a new dependency family and it does not produce a plain OpenAPI
document for HTTP implementers); JSON-RPC over HTTP only (operator asked for both HTTP and gRPC).

## R6. The generic remote source: adapter, plugin, construction

**Decision**: one integration adapter `RemoteSourceIntegrationAdapter` (`id: 'remote-source'`,
`capabilities: ['telemetry']`) modelled on `libs/integrations/src/prometheus-adapter.ts:17-78`:
fields `baseUrl` (url, required), `transport` (select `http` | `grpc`, required), `bearerToken`
(secret), `clientCert`/`clientKey` (secret, optional, mTLS), `label`. `verify()` calls `health`
then `capabilities`. Persisting them needs a small contract change (senior review finding 3):
`HealthResult` (`libs/integrations/src/types.ts:25-30`) gains an optional `data?: Record<string,
unknown>`, and both `configureForTenant` (`integrations.service.ts:342-361`, which today discards
the check result) and `healthCheck` (`:479-492`, which only records status) merge `result.data`
into the row's `nonSecrets` the way `patchConfig` does (`:429-446`). `'remote-source'` is added to
`VERIFY_BEFORE_SAVE` (`integrations.service.ts:92`) so the row is never saved unverified. The
store already keeps arbitrary non-secret JSON (`schema.prisma:1067`). One plugin
class `RemoteSourcePlugin` implements `SourcePlugin`, `MetricsSource` and `LogsSource`
conditionally: `operations()` returns the stored capabilities; `metrics`/`logs` are present only
when the stored kinds include them; `toSeries`/`toEntries` read the optional `series`/`entries`
fields of the last response. Transport clients: `HttpSourceClient` (fetch) and `GrpcSourceClient`
(proto-loader + `credentials.combineChannelCredentials(createSsl(...), createFromMetadataGenerator)`).

Construction is added as the tenth branch of `buildRegistry` in
`apps/core-api/src/signals/tenant-credential-resolver.ts:387-545` and one entry in
`SOURCE_TO_INTEGRATION` (`:49-78`), `remote: 'remote-source'`, following the existing pattern
verbatim **(operator: build on dev; the switch stays Pluggable Core's to collapse)**. The source
tag in catalogs is `remote`, and the connection id distinguishes services, exactly as multiple AWS
accounts do today (feature 046).

**Rationale**: the connection store, wizard, health freshness and multi-connection resolution all
already exist and are generic; only the two classes are new.

**Alternatives considered**: one adapter per transport (two wizard cards for one concept,
rejected); storing capabilities in a new table (unneeded, `nonSecrets` is JSON and per connection).

## R7. Remote trigger payload and attribution **(operator)**

**Decision**: the protocol defines `SourceTriggerPayload { landfallSource: 'remote', connectionId,
title, severity: 'sev1'..'sev4', occurredAt?, entityHints?: string[], dedupKey?, summary?, url?,
kind?: 'trigger' | 'recovery' }`. It is posted to the existing token ingest door
(`apps/core-api/src/triggers/triggers.controller.ts:44-54`) and detected in the
`normalizeAutomated()` sniff chain (`apps/core-api/src/triggers/normalize.ts:50-68`) by the
discriminator `landfallSource === 'remote'`, placed **last** as the file's ordering contract
requires (`normalize.ts:36-49`: each new branch is narrower and appended, so earlier branches
keep accepting exactly what they accept today). The predicate is narrower than all four
existing ones, so position does not change the outcome (senior review finding 5). `normalizeRemoteSource()` produces a
`NormalizedTrigger` with `source: 'remote'`, `externalRef.system: 'remote:<connectionId>'`,
`deliveryIdSource: 'provider'` when `dedupKey` is present else `'derived'`. `TriggerSourceSchema`
(`libs/contracts/src/trigger-events.ts:64-117`) gains `'remote'` (additive). `resolveSeverity()`
(`apps/core-api/src/triggers/resolve.ts:124-311`) gains its own `remote` arm reading `priority`
verbatim, basis `remote connection=<id> severity=<sev>`, so nothing falls through to the
CloudWatch default (the seven-times-repeated hazard in that file). `normalizeAutomated()` is pure and has no tenant
(`normalize.ts:49`); the org arrives at `triggers.controller.ts:53-54` as `req.triggerOrg`. So the
connection check lives in `TriggersService.ingestAutomated`: when `source === 'remote'`, it looks
up the named connection in the org's config store and requires it configured, installed and with
`lastHealthStatus === 'connected'`; otherwise 422 and a `trigger.rejected` audit row, never an
incident attributed to another source.

**Rationale**: reuses dedup/recovery (`libs/triggers/src/duplicate-alerts.ts`) and the ingest
token, gives each remote connection its own identity, and keeps #320's enum widening additive.

**Alternatives considered**: Alertmanager format alias (rejected by the operator); a dedicated
`/triggers/remote/:slug` route with its own guard (more code, and the token door already binds
the organization).

## R8. Marketplace as per-organization enablement

**Decision**: a new table `source_installs` (migration `0057_source_installs`):
`id, tenant_id, source_id (integration id), installed boolean, changed_by, changed_at`,
`@@unique([tenantId, sourceId])`, RLS `tenant_isolation` policy and `landfall_app` grant copied
from `0056_buzz_integration`. **Absence of a row means installed** (the 0055 convention: never
configured resolves to the default, and the default is on, so existing organizations keep every
source without a backfill). Routes under the existing admin-gated controller pattern
(`apps/core-api/src/integrations/integrations.controller.ts:38-41`): `GET /o/:slug/marketplace`
(listing: every registered adapter with `telemetry` capability plus `remote-source`, joined with
install state and docs path), `POST /o/:slug/marketplace/:id/install`, `POST
/o/:slug/marketplace/:id/uninstall` (refused 409 while a configured connection exists). Each write
records `audit.record({ action: 'marketplace.source.installed' | '...uninstalled' })`. Enforcement
points: `IntegrationsService.listProviders()` (`integrations.service.ts:227-251`) filters out
uninstalled telemetry providers; `TenantCredentialResolver.configuredConnections()`
(`tenant-credential-resolver.ts:287`) skips uninstalled sources so the catalog and every read
refuse them; the ingest normalizers for a source-attributed webhook check install state.

The web gets a "Marketplace" tab beside Integrations (`apps/web/src/pages/IntegrationsPage.tsx`),
cards grouped by kind, install/uninstall for admins, view-only for members.

**Rationale**: mirrors the settings pattern the repo already audited (0055), needs no image or
deploy change, and leaves the third-party path (a `source_packages` index with signatures) as a
future table without touching this surface.

**Alternatives considered**: a boolean on `integration_configs` (wrong grain: install is per
source, not per connection); a JSON column on `organizations` (the 0055 header says single-value
settings are columns, a list is not).

## R9. Conformance suite and the fake source

**Decision**: `libs/signals/src/testing/conformance.ts` exports `sourceConformance(name,
factory, fixtures)` producing a Jest `describe` block; every bundled plugin gains a
`<plugin>.conformance.spec.ts`, and the remote plugin runs it against an in-process reference
server (`libs/signals/src/protocol/reference-server.ts`, plain Node `http` plus a `@grpc/grpc-js`
server, also the documented example for developers). `FakeSourcePlugin` (`libs/signals/src/plugins/
fake/fake.plugin.ts`, `source: 'fake'`, kinds metrics+logs, deterministic seeded series) enters
the per-tenant path the only way a plugin can (senior review finding 9): a `FakeIntegrationAdapter`
(`id: 'fake'`, no secrets) registered in `IntegrationsService` only when `LANDFALL_FAKE_SOURCE=1`
(the Buzz dev-gate precedent at `integrations.service.ts:187`), `fake: 'fake'` in
`SOURCE_TO_INTEGRATION`, and an eleventh `buildRegistry` branch. The local harness
(`bootstrap.ts:200-223` configures AWS today) configures a `fake` connection through the same
wizard route and runs a new `checks/sdk.ts`.

**Rationale**: the existing `apps/core-api/src/signals/test-fixtures/fake-plugin.ts` is a test
double with no kinds; a real registered fake is what SC-007 needs.

## R10. Documentation set **(operator, 2026-09-06 mid-turn)**

**Decision**:
- Internal: `docs/architecture/data-source-sdk.md` (the "as built" record, in the style of
  `docs/architecture/cxi-as-built.md`) covering the interfaces, the registration paths, the
  protocol, the catalog flow, and the marketplace model, with the two diagrams from the design
  page redrawn as text.
- Constitution: v2.2.0 Sync Impact Report + the raw/shaping clarification (R2).
- Docs site (`apps/docs`): `/integrations/remote-source` (setup guide, screenshots),
  `/triggering/remote-source`, `/architecture/data-sources` (developer architecture: kinds,
  catalog, protocol, marketplace), `/reference/source-sdk` (SDK instructions: implementing the
  protocol, the conformance suite, the reference server, the trigger payload), plus the
  `Integrations.tsx` architecture page and `DocsIndex` cards updated. Route map in
  `apps/docs/src/App.tsx:47-84`, nav entries in `apps/docs/src/nav.ts`.

## R11. Things deliberately not done here

- The 9-branch construction switch and `SOURCE_TO_INTEGRATION` stay (Pluggable Core).
- `changes` and `chat` kinds are declared on descriptors (github, cloudwatch `lookupEvents`,
  buzz) but gain no capability objects.
- The Go CLI tools are a follow-up PR in `landfalls-ai/landfall-cli` (FR-018).
- Third-party package submission, screening, signing, package index (FR-022 designed for only).
- `TriggerSource` unification across the two enums (#320) is not attempted; `'remote'` is added
  additively to the persisted one only, as every source since Buzz has done.

## R12. Senior design review (2026-09-06), findings and dispositions

Run by an independent reviewer session against `87f67080`; 14 findings, all fixed in place
above or recorded here. Constitution v1.3.0 gate: PASSED after fixes.

| # | Finding | Disposition |
|---|---|---|
| 1 | gRPC `.proto` is not in the production image; CXI precedent is ts-node only | Fixed (R5): descriptor embedded as generated JSON, `proto-loader.fromJSON()`, no asset step |
| 2 | `abi.ts` has live exports | Fixed (R3): only the vocabulary enums and `resolve*` removed |
| 3 | `HealthResult` has no data slot; `configure` discards verify output | Fixed (R6): `HealthResult.data?`, merged in both paths; `VERIFY_BEFORE_SAVE` gains `remote-source` |
| 4 | Required `kind` breaks typed literals not inventoried | Fixed: Phase 1 touches `apps/core-api/src/signals/test-fixtures/fake-plugin.ts:66-71`, `apps/core-api/src/diagnosis/live-data.spec.ts:24-33`, `tenant-plugin-registry-context-hint.spec.ts`, and `TenantPluginRegistry.listFor()` (`tenant-plugin-registry.ts:93-95`) |
| 5 | Remote trigger check has no tenant in the pure normalizer; "first" contradicts the ordering contract | Fixed (R7): predicate last; connection/install/health check in `TriggersService.ingestAutomated` |
| 6 | `OperationDescriptor.window` never populated today; `OPERATION_WINDOWS` is a public export | Fixed (R1) |
| 7 | Edge verbs are `TOOL_VERBS`; four Edge specs enumerate tools/verbs; CLI parity assertion | Fixed (R4) |
| 8 | Two ports spread sites; `canDiscover` is name-based | Fixed (R3) |
| 9 | Fake source needs adapter + map entry + branch | Fixed (R9); Complexity Tracking counts two new branches |
| 10 | `IncidentReader` fakes, `ReadToolName`, module import | Fixed (R4) |
| 11 | `zod-to-openapi` is new; Zod major must match | Fixed (R5): v7 pinned |
| 12 | Line/count inaccuracies | Fixed inline |
| 13 | Watcher/live-metrics implied a CloudWatch query mini-syntax | Fixed (R3): they stay on `invoke()`; only parsing moves to `toSeries`. `MetricsCapability.range` takes `expr` **or** a provider-shaped `selector` (data-model updated) |
| 14 | Tests enumerating trigger sources; no repo-wide RLS lint | Recorded: `libs/contracts/test/trigger-events.spec.ts:36-37,80` and a new `normalize-remote.spec.ts` (precedent `normalize-buzz.spec.ts`) are tasks; the `0057` RLS block is copied verbatim from `0056` and asserted by a new integration spec row |
