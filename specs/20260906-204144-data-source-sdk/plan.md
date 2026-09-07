# Implementation Plan: Data Source SDK

**Branch**: `20260906-204144-data-source-sdk` | **Date**: 2026-09-06 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260906-204144-data-source-sdk/spec.md`

## Summary

Give every telemetry source one typed contract. Each advertised operation declares a kind;
sources that read metrics or logs expose canonical list/range calls, their own window
declaration and an optional shape adapter, while the raw payload keeps flowing verbatim. Every
generic consumer (the investigator's discovery tools, generated widget code, the widget planner,
the watcher, live metrics) is retargeted to the kinds and the adapters, deleting five per-vendor
parsers and the dead ABI vocabulary enums. A published Source Protocol (one Zod schema rendered as OpenAPI and
protobuf) plus one generic `remote` source let an external developer host a source and connect it
by base URL, with its own trigger identity through the existing ingest door. Agents that join an
investigation get `get_signal_catalog` and `query_signals` on both the Edge tool server and the
hosted manager connector, under the grant and audit model that already exists. A marketplace tab
turns per-organization install state (one new RLS table, absence means installed) into what the
wizard, the ingest door and the catalog show. A conformance suite and a registered fake source
make all of it testable without vendor accounts. Built additively on `origin/dev`; the
construction switch stays for Pluggable Core.

## Technical Context

**Language/Version**: TypeScript 5 / Node 22 (monorepo), NestJS (core-api), React 18 (web, docs);
Go only in the CLI follow-up (out of this repo).
**Primary Dependencies**: existing `@landfall/signals`, `@landfall/integrations`,
`@landfall/dashboard-engine`, `@landfall/diagnosis-agent`, `@landfall/mcp-gateway`, `apps/edge`;
`@grpc/grpc-js` 1.14.4 + `@grpc/proto-loader` 0.8.1 (declared per lib, as `libs/cxi` does; the
proto descriptor is embedded as generated JSON so no asset ships); new dev dependency
`@asteasolutions/zod-to-openapi` v7 (Zod 3 line) for the generated OpenAPI document.
**Storage**: PostgreSQL via Prisma; one new table `source_installs` (migration `0057`), RLS;
remote capabilities in `integration_configs.non_secrets` (existing JSON column).
**Testing**: Jest unit specs per lib; Testcontainers integration suites in core-api for the
marketplace routes, the incident-scoped catalog route, and the remote trigger; the local
investigation harness with `--with-fake-source`; a repo guard spec for SC-003.
**Target Platform**: the existing core-api image (four processes); no new container.
**Project Type**: monorepo libs + NestJS app + two SPAs.
**Performance Goals**: catalog listing and canonical calls add no network hop beyond today's
`listFor`/`invoke`; remote reads bounded by the existing proxy deadline; capabilities cached on
the connection (no per-read capability fetch).
**Constraints**: additive on `origin/dev` (operator, Q1); raw passthrough preserved (operator);
no new credential family; `TriggerSourceSchema` widening additive; all existing tests green.
**Scale/Scope**: nine bundled plugins + fake + remote; ~12 platform files retargeted; 4 docs
pages + 1 internal architecture doc + constitution v2.2.0.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | gRPC via `@grpc/grpc-js`/`proto-loader` already adopted (`libs/cxi/package.json:8-9`, client pattern `apps/core-api/src/edge/grpc-context-driver.ts:16-66`), with the descriptor embedded so the untested CXI asset step is not inherited; OpenAPI generation via the new `@asteasolutions/zod-to-openapi` v7 over the monorepo's Zod contracts (research R5 rejected Connect-RPC and buf codegen; the decorator-driven `@nestjs/swagger` cannot describe a non-Nest service). No new plumbing: the connection store, wizard, health freshness, dedup, grant and audit are all reused (R6, R7, R4). |
| II. Security & tenant isolation | PASS | New table has the `tenant_isolation` RLS policy copied from `0056_buzz_integration`; marketplace routes under `SessionAuthGuard`+`PoliciesGuard(admin)` (`integrations.controller.ts:38-41` pattern); the new incident-scoped catalog route checks the live `SignalsProxyGrant` and `isIncidentOpen` exactly like `invoke` (`signals.controller.ts:113-152`); remote credentials through the existing secret-manager path (`prisma-config-store.ts:79-160`); remote responses size-capped; connector tools incident-pinned (R4). Default-deny everywhere: uninstalled → `not-installed`, undeclared kind → `kind-not-declared`. |
| III. Stateless & N-up safe | PASS | No new background role or in-process state; remote capabilities are persisted on the connection row, not cached in memory across requests beyond the existing per-request resolver cache (`tenant-credential-resolver.ts:91`). Per-plugin window tables are static module data, not tenant state. |
| IV. Event-sourced truth & provenance | PASS | No new timeline event types; `'remote'` added additively to `TriggerSourceSchema` (`libs/contracts/src/trigger-events.ts:64-117`, precedent Buzz); `resolveSeverity` gains its own `remote` arm so no incident is stamped with a CloudWatch basis (`resolve.ts:124-311` hazard); every canonical call delegates to `invoke()` so `signals.invoke` audit and `RawResult` provenance are unchanged; joining-agent reads audited with the agent as actor and the human as metadata (`signals.service.ts:246-263`). |
| V. Suggest only, one approval | PASS | Every new surface is a read (`SourcePlugin` still has no write method; protocol has no write RPC; the Edge verbs are reads registered as `TOOL_VERBS` because they await the network, `FORBIDDEN_VERBS` untouched; connector tools `readOnly: true`). Marketplace install changes org configuration, not tenant production state, and is admin-gated and audited. |
| VI. Monorepo & NestJS | PASS | All code in `libs/*` and `apps/*`; the CLI half is the standing distribution exception (`landfalls-ai/landfall-cli`, FR-018, sequenced follow-up). Marketplace and catalog routes are NestJS controllers with guards; migration through Prisma. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/`; generated OpenAPI checked in and drift-tested; proto drift-tested against the Zod schema; conformance suite per plugin; harness scenario with the fake source doubles as the eval (SC-007); guard spec for SC-003. |

**Integration Definition of Done** (the remote source is a new externally-facing integration):

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED | `apps/docs/src/pages/integrations/RemoteSource.tsx`, route in `App.tsx:47-84`, `nav.ts` entry, `DocsIndex` card; screenshots under `public/images/remote-source/` captured in the deployed walkthrough. |
| 2. Dynamic agent access via the signal catalog | PLANNED | `RemoteSourcePlugin` registered through the tenth `buildRegistry` branch; no agent-side special casing (the catalog carries its operations). |
| 3. Can open an incident from its own signal | PLANNED | `SourceTriggerPayload` through `POST /triggers`, `TriggerSourceSchema` widened, `/triggering/remote-source` docs page. |
| 4. Shared "Integrations Architecture" page updated | PLANNED | `apps/docs/src/pages/architecture/Integrations.tsx` gains the remote source and kinds; not forked. |
| 5. Locally runnable with no real credentials | PLANNED | the protocol reference server + the fake source (`LANDFALL_FAKE_SOURCE=1`), both in the harness. |

**Post-design re-check (after Phase 1)**: unchanged. One wording correction fed back to the spec:
"hosted tool gateway backed by the signals-proxy grant" is really two surfaces (Edge tool server
under the grant; hosted manager connector under its OAuth grant), both delivered (R4).

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-06 by an independent
reviewer session against live source at `87f67080`, 14 findings (5 must-fix), all fixed in the
artifacts; the table is `research.md` R12.

## Project Structure

### Documentation (this feature)

```text
specs/20260906-204144-data-source-sdk/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── source-protocol.md      # HTTP + gRPC wire contract summary (schema is authoritative)
│   └── platform-api.md         # new/changed routes, Edge verbs, connector tools
├── checklists/requirements.md
└── tasks.md                    # /speckit-tasks output
```

### Source Code (repository root)

```text
libs/signals/src/
├── model/raw.ts                      # OperationDescriptor + kind/canonical; SourceKind
├── model/window.ts                   # windowDescriptorFor over per-plugin static tables (OPERATION_WINDOWS removed; test/window.spec.ts rewritten)
├── model/shapes.ts                   # RawSeries, LogEntry, epochToIso
├── plugins/kinds.ts                  # MetricsSource, LogsSource, guards
├── plugins/<each>/<each>.plugin.ts   # kind on descriptors, WINDOWS, metrics/logs capability objects, toSeries/toEntries
├── plugins/fake/fake.plugin.ts       # fake source; reaches tenants via FakeIntegrationAdapter (LANDFALL_FAKE_SOURCE=1) + resolver branch
├── plugins/remote/                   # remote.plugin.ts, http-client.ts, grpc-client.ts
├── protocol/schema.ts                # Zod source of truth
├── protocol/source-proto.json.ts     # generated protobufjs descriptor (runtime uses proto-loader fromJSON; no .proto on disk)
├── protocol/reference-server.ts      # HTTP + gRPC example implementation (tests + docs)
├── testing/conformance.ts            # sourceConformance()
libs/signals/proto/source.proto
libs/signals/protocol/source-protocol.openapi.yaml   # generated, committed
libs/signals/scripts/gen-protocol.mjs
libs/signals/test/                    # kind/window specs, protocol drift, conformance per plugin, no-vendor-parsing guard
libs/integrations/src/remote-source-adapter.ts ; fake-source-adapter.ts ; types.ts (HealthResult.data?)
libs/contracts/src/dto/marketplace.ts ; trigger-events.ts (+ 'remote') ; test/trigger-events.spec.ts
libs/dashboard-engine/src/{widget-plan,host,proxy,abi}   # shape dep, raw fallback, abi.ts loses SOURCES/OPERATIONS/RESOURCES + resolve* only
libs/diagnosis-agent/src/{tools,guards,codegen,runner}.mjs (+ guards.test.mjs)
libs/mcp-gateway/src/{tools,mapping,types}.ts ; test/fixtures.ts
libs/persistence/prisma/schema.prisma ; migrations/0057_source_installs/
apps/core-api/src/signals/            # tenant-credential-resolver (+remote, +fake branches), controller (+incident-scoped catalog), service (+shape lookup), tenant-plugin-registry, test-fixtures/fake-plugin.ts
apps/core-api/src/marketplace/        # module, controller, service
apps/core-api/src/integrations/       # listProviders filters by install state; configure/healthCheck persist HealthResult.data; VERIFY_BEFORE_SAVE; fake adapter under dev flag
apps/core-api/src/triggers/           # normalize.ts (+remote, last branch), triggers.service.ts (connection check), resolve.ts (+remote arm), normalize-remote.spec.ts
apps/core-api/src/diagnosis/{live-data,live-data.spec,diagnosis.service,chat-reaction.service}.ts ; dashboards/{dashboards.engine,live-resource-catalog}.ts
apps/core-api/src/incidents/watcher/watcher.service.ts ; live-metrics/live-metrics.service.ts
apps/core-api/src/mcp-gateway/{incident-reader,incident-reader.visibility.spec,mcp-gateway.module}.ts
apps/edge/src/daemon/ipc/protocol.ts ; daemon/control-plane/client.ts ; daemon/main.ts ; mcp-serve/main.ts ; test/{us7-mcp-serve,us7-daemon-verbs,ipc-server,panel-surface}.spec.ts
apps/web/src/features/marketplace/    # MarketplacePanel, useMarketplace, api/marketplace.ts ; IntegrationsPage tab
apps/docs/src/pages/{integrations/RemoteSource,triggering/RemoteSource,architecture/DataSources,reference/SourceSdk}.tsx ; nav.ts ; App.tsx ; DocsIndex.tsx ; architecture/Integrations.tsx
docs/architecture/data-source-sdk.md
.specify/memory/constitution.md       # v2.2.0
libs/diagnosis-agent/local-harness/checks/sdk.ts ; bootstrap.ts (+fake connection)
```

**Structure Decision**: the SDK is `libs/signals` itself (kinds, shapes, protocol, conformance,
fake, remote), not a new package: every consumer already imports `@landfall/signals`, and
Pluggable Core's registry work lands in the same lib. A separate `@landfall/source-sdk` npm
package is the marketplace's later concern (FR-022) and would be an extraction of
`libs/signals/src/{model,plugins/kinds,protocol,testing}` at that time.

## Phase ordering (for `/speckit-tasks`)

1. **Foundation**: constitution v2.2.0; `SourceKind`, descriptor fields, shapes, kinds interfaces,
   per-plugin windows, conformance suite, fake source. Every plugin and every typed descriptor
   fixture gains `kind`; every windowed plugin gains `WINDOWS` (all tests green; no consumer
   behavior change yet).
2. **US2 discovery**: capability objects on cloudwatch/datadog/prometheus/loki/coralogix/grafana;
   Loki drops its `describeLogGroups` alias; `live-data.ts` metrics/logs ports; `tools.mjs`,
   `guards.mjs`, `runner.mjs`; harness check.
3. **US1 agents**: incident-scoped catalog route; Edge verbs + client + tools; connector tools.
4. **US3 consumers**: `toSeries`/`toEntries` per plugin; widget planner + host + proxy + engine;
   watcher; live metrics; `abi.ts` deleted; guard spec.
5. **US4 remote**: schema, OpenAPI gen, proto + drift test, reference server, adapter, plugin,
   resolver branch, trigger payload + normalizer + severity arm + enum, docs pages.
6. **US5 marketplace**: migration, model, service, controller, enforcement in `listProviders`,
   `configuredConnections`, normalizers; web tab.
7. **Docs and records**: internal architecture doc, docs-site architecture + SDK pages,
   `Integrations.tsx`, `DocsIndex`, CLI follow-up issue, deployed walkthrough placeholder.

## Complexity Tracking

No constitution violations. One recorded deviation from the spec's own preference: two new
branches (`remote`, `fake`) are added to the `buildRegistry` switch in
`tenant-credential-resolver.ts` rather than the switch being collapsed, by operator decision (Q1)
so Pluggable Core keeps ownership of that refactor; each is a short branch in the established
shape and folds into their per-source definition on rebase.
