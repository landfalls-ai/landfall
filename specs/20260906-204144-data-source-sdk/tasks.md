# Tasks: Data Source SDK

**Input**: Design documents from `/specs/20260906-204144-data-source-sdk/`
**Prerequisites**: plan.md, spec.md, research.md (R1–R12), data-model.md, contracts/, quickstart.md

**Tests**: included where the spec or the plan names them (conformance suite, drift specs, the
SC-003 guard, integration suites for new routes, the harness check). Existing suites must stay
green after every phase (FR-025).

**Organization**: by user story, in spec priority order. Phase 2 is the typed foundation every
story needs; each story phase is independently testable per its spec "Independent Test".

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no dependency on an unfinished task)
- **[Story]**: US1–US6 from spec.md

## Path Conventions

Monorepo: `libs/<lib>/src`, `apps/<app>/src`, tests beside sources or under `libs/<lib>/test`.
All paths relative to the worktree root `/Users/pickjonathan/WorkSpace/landfall-wt-source-sdk`.

---

## Phase 1: Setup

- [X] T001 Add `@grpc/grpc-js@1.14.4` and `@grpc/proto-loader@0.8.1` to `libs/signals/package.json` (mirroring `libs/cxi/package.json:8-9`) and `@asteasolutions/zod-to-openapi@^7` + `protobufjs` as root dev dependencies in `package.json`; run `pnpm install` and commit the updated lockfile
- [X] T002 Amend `.specify/memory/constitution.md` to v2.2.0: Sync Impact Report entry and the clarification under Principle I / Platform Constraints that provider payloads pass through raw, a source MAY offer an optional shape adapter, consumers MUST fall back to raw, superseding the 002/013 "never normalized" clarifications (research R2)

---

## Phase 2: Foundational (typed contract, no consumer behavior change)

**Purpose**: `kind` on every descriptor, the kind interfaces, per-plugin windows, shapes, the
conformance suite and the fake source. All existing tests green at the checkpoint.

- [X] T003 Add `SourceKind`, `kind: SourceKind` (required) and `canonical?: 'list' | 'range' | 'streams'` to `OperationDescriptor` in `libs/signals/src/model/raw.ts`; add `kinds: SourceKind[]` to `ConnectedPlugin` in `libs/signals/src/registry/registry.ts` and derive it in `list()`
- [X] T004 [P] Create `libs/signals/src/model/shapes.ts` with `RawSeries`, `LogEntry`, `WindowBounds` and `epochToIso()` (moved from `libs/dashboard-engine/src/widget-plan/widget-plan.ts:149-165`); export from `libs/signals/src/model/index.ts`
- [X] T005 [P] Create `libs/signals/src/plugins/kinds.ts` with `MetricsCapability`, `LogsCapability`, `MetricsSource`, `LogsSource`, `isMetricsSource`, `isLogsSource` per data-model.md §1; export from `libs/signals/src/plugins/index.ts`
- [X] T006 Rewrite `libs/signals/src/model/window.ts`: remove `OPERATION_WINDOWS`; add `registerWindows(source, table)` + `windowDescriptorFor(source, operation)` over a module-level static map; keep `applyWindow`/`stepSecondsFor` unchanged
- [X] T007 Add `kind` to every descriptor and a `static readonly WINDOWS` table (registered at module load) in `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts` (metrics: getMetricStatistics, getMetricData, listMetrics, describeTargetHealth, describeServices; logs: filterLogEvents, describeLogGroups, describeLogStreams; changes: lookupEvents) and populate `window` on the windowed descriptors from `WINDOWS`
- [X] T008 [P] Same for `libs/signals/src/plugins/datadog/datadog.plugin.ts` (queryMetrics metrics; listLogs logs)
- [X] T009 [P] Same for `libs/signals/src/plugins/prometheus/prometheus.plugin.ts` (listMetrics, instantQuery, rangeQuery, listAlerts: metrics)
- [X] T010 [P] Same for `libs/signals/src/plugins/loki/loki.plugin.ts` (all logs) and drop the `describeLogGroups` alias descriptor, keeping `listLabels`
- [X] T011 [P] Same for `libs/signals/src/plugins/coralogix/coralogix.plugin.ts` (discover, query: logs), `libs/signals/src/plugins/grafana/grafana.plugin.ts` (listDatasources: metrics; queryDatasource: metrics, window from the old table), `libs/signals/src/plugins/sentry/sentry.plugin.ts` (logs), `libs/signals/src/plugins/github/github.plugin.ts` (changes), `libs/signals/src/plugins/buzz/buzz.plugin.ts` (chat)
- [X] T012 [P] Add `kind` to the typed descriptor fixtures: `apps/core-api/src/signals/test-fixtures/fake-plugin.ts:66-71`, `apps/core-api/src/diagnosis/live-data.spec.ts:24-33`, `apps/core-api/src/signals/tenant-plugin-registry-context-hint.spec.ts`, the synthesized descriptors in `apps/core-api/src/diagnosis/live-data.ts:193`, and any descriptor built in `apps/core-api/src/signals/tenant-plugin-registry.ts:93-95`
- [X] T013 Rewrite `libs/signals/test/window.spec.ts` against each plugin's `WINDOWS` static (every window entry names an advertised operation with the same param names; every descriptor with start/end params has a window) and add `libs/signals/test/kinds.spec.ts` (every descriptor of every plugin has a valid `kind`; `ConnectedPlugin.kinds` derived correctly)
- [X] T014 Create `libs/signals/src/testing/conformance.ts` exporting `sourceConformance(name, factory, fixtures)` per research R9 (advertised ops invoke or throw typed; unknown op throws; windowed ops encodable; declared kinds wired; `toSeries`/`toEntries` monotonic on fixtures; empty-config verify fails closed when an adapter is supplied); export via `libs/signals/src/index.ts`
- [X] T015 [P] Create `libs/signals/src/plugins/fake/fake.plugin.ts` (`source: 'fake'`, metrics+logs capabilities, deterministic seeded series and log lines, `toSeries`/`toEntries`) and `libs/signals/src/plugins/fake/fake.conformance.spec.ts`
- [X] T016 [P] Create `libs/integrations/src/fake-source-adapter.ts` (`id: 'fake'`, one non-secret `seed` field, `verify()` always connected) and export it from `libs/integrations/src/index.ts`
- [X] T017 Register the fake adapter in `apps/core-api/src/integrations/integrations.service.ts` only when `LANDFALL_FAKE_SOURCE=1` (the Buzz dev-gate precedent at `:187`), add `fake: 'fake'` to `SOURCE_TO_INTEGRATION` and a `fake` branch to `buildRegistry` in `apps/core-api/src/signals/tenant-credential-resolver.ts`, and add `fake` to `createPluginRegistry` in `libs/signals/src/proxy/proxy.ts`
- [X] T018 Run `pnpm nx run-many -t typecheck,test -p signals,integrations,dashboard-engine,diagnosis-agent,core-api --exclude-task-dependencies` and fix every break caused by the required `kind` (checkpoint: all existing tests green)

**Checkpoint**: typed contract in place; nothing user-visible changed.

---

## Phase 3: User Story 1 - Every agent in the room sees and queries the same catalog (P1) 🎯 MVP

**Goal**: joining agents (Edge tool server, hosted connector, CLI follow-up) list the
incident-scoped catalog and read from it under the existing grant and audit.

**Independent Test**: spec US1; quickstart §4.

- [ ] T019 [US1] Add `GET o/:slug/incidents/:id/plugins` to `apps/core-api/src/signals/signals.controller.ts`: same guards as `invoke`, `agentInstanceId` query param, live-grant check for edge sessions, `isIncidentOpen` refusal with `recordDenied`, returns `ConnectedPlugin[]` from `listPlugins`
- [ ] T020 [US1] Add an integration spec `apps/core-api/src/signals/signals-catalog-route.integration-spec.ts` (member session lists; edge session with live grant lists; edge session without grant or guest is 403 and audited; resolved incident refused)
- [ ] T021 [P] [US1] Add `signals.catalog` and `signals.query` to `TOOL_VERBS` and their request/response types in `apps/edge/src/daemon/ipc/protocol.ts`
- [ ] T022 [P] [US1] Add `getSignalCatalog(slug, incidentId)` and `querySignals(slug, incidentId, body)` to `apps/edge/src/daemon/control-plane/client.ts` following `readGuardrailConfig` (`ensureAgentInstance()` first; 403 surfaced as `ControlPlaneHttpError`)
- [ ] T023 [US1] Handle the two verbs in `apps/edge/src/daemon/main.ts` (call the client with the joined incident; no local mirror)
- [ ] T024 [US1] Add `get_signal_catalog` and `query_signals` to `MCP_SERVE_TOOLS`, `TOOL_DEFINITIONS` and `createToolHandlers` in `apps/edge/src/mcp-serve/main.ts`; update `apps/edge/test/us7-mcp-serve.spec.ts` (ten tools, note the CLI PR), `apps/edge/test/us7-daemon-verbs.spec.ts`, `apps/edge/test/ipc-server.spec.ts`, `apps/edge/test/panel-surface.spec.ts`
- [ ] T025 [P] [US1] Add `get_signal_catalog` / `query_signals` to `READ_TOOLS` with `requiredScope: 'mcp:read'`, `readOnly: true`, `incidentScopedOnly: true` in `libs/mcp-gateway/src/tools.ts`; add the flag to `ToolDescriptor` and the names to `ReadToolName` in `libs/mcp-gateway/src/types.ts`; add `signalCatalog(scope, incident)` and `querySignals(scope, incident, args)` to `IncidentReader`
- [ ] T026 [US1] Dispatch both tools in `libs/mcp-gateway/src/mapping.ts` (refuse organization-scoped sessions with `err('not permitted: incident-scoped session required')`); extend `libs/mcp-gateway/test/fixtures.ts` and add cases to the mapping spec
- [ ] T027 [US1] Implement the two reader methods in `apps/core-api/src/mcp-gateway/incident-reader.ts` (inject `SignalsService`; `ctx.actorId = scope.sub`, attribution `{ agentInstanceId: 'mcp-grant:' + scope.grantId }`), import `SignalsModule` in `apps/core-api/src/mcp-gateway/mcp-gateway.module.ts`, update `apps/core-api/src/mcp-gateway/incident-reader.visibility.spec.ts`; confirm `apps/core-api/src/module-exports.spec.ts` passes

**Checkpoint**: US1 verifiable end to end with any bundled source (quickstart §4).

---

## Phase 4: User Story 2 - Discovery works for every connected source (P1)

**Goal**: canonical metrics/logs capabilities on the bundled sources; discovery tools speak kinds.

**Independent Test**: spec US2; quickstart §3 discovery lines.

- [ ] T028 [P] [US2] Implement `metrics` (list=`listMetrics`, range=`getMetricStatistics` via `selector`) and `logs` (streams=`describeLogGroups`, range=`filterLogEvents`) capability objects on `CloudWatchPlugin` in `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`, marking `canonical` on those descriptors; add `libs/signals/src/plugins/cloudwatch/cloudwatch.conformance.spec.ts` with recorded fixtures
- [ ] T029 [P] [US2] Add native ops `listMetrics` (`GET /api/v1/metrics`) and `listLogIndexes` (`GET /api/v2/logs/config/indexes`) to `libs/signals/src/plugins/datadog/datadog.plugin.ts`; implement `metrics` (list, range=`queryMetrics`) and `logs` (streams=`listLogIndexes`, range=`listLogs`); conformance spec
- [ ] T030 [P] [US2] Implement `metrics` (list=`listMetrics`, range=`rangeQuery`, instant=`instantQuery`) on `libs/signals/src/plugins/prometheus/prometheus.plugin.ts`; conformance spec
- [ ] T031 [P] [US2] Implement `logs` (streams=`listLabels`, range=`queryRange`) on `libs/signals/src/plugins/loki/loki.plugin.ts`; conformance spec
- [ ] T032 [P] [US2] Implement `logs` (streams=`discover`, range=`query`) on `libs/signals/src/plugins/coralogix/coralogix.plugin.ts`; conformance spec
- [ ] T033 [P] [US2] Implement `metrics.range`/`logs.range` on `libs/signals/src/plugins/grafana/grafana.plugin.ts` over `queryDatasource` with the datasource type chosen from a `listDatasources` call cached per plugin instance (metrics when a Prometheus-type datasource exists, logs when a Loki-type exists; capability objects present only then, while `operations()` stays a static literal with no `this` so the prototype-based specs keep working); conformance spec
- [ ] T034 [US2] Add `metrics.list` / `logs.streams` ports to `apps/core-api/src/diagnosis/live-data.ts` (resolve plugin through `TenantPluginRegistry`, `isMetricsSource`/`isLogsSource` check, `kind-not-declared` refusal naming declared kinds, `signals.invoke` audit via the plugin's canonical call); spread them in the ports literals in `apps/core-api/src/diagnosis/diagnosis.service.ts:465-471` and `apps/core-api/src/diagnosis/chat-reaction.service.ts:337-360`; add `SignalsService.pluginFor(ctx, source)` (resolves through `TenantCredentialResolver.resolve` and returns the plugin or the refusal reason), which T045–T047 also use
- [ ] T035 [US2] Add `canDiscoverKind(ctx, source, kind)` to `libs/diagnosis-agent/src/guards.mjs` and cases to `libs/diagnosis-agent/test/guards.test.mjs`
- [ ] T036 [US2] Retarget `discover_metrics` / `discover_log_groups` in `libs/diagnosis-agent/src/tools.mjs:75-97` to `ports.metrics.list` / `ports.logs.streams` (inputs `source`, optional `namespace`/`prefix`, `connection`, `account`), remove the CloudWatch names; update `libs/diagnosis-agent/test/tools.test.mjs`; keep `libs/contracts/src/dto/agent.ts` schemas in sync
- [ ] T037 [P] [US2] Render `[kind]` and `(canonical)` on each operation line in `renderScope` in `libs/diagnosis-agent/src/runner.mjs:115-145`; update its test
- [ ] T038 [P] [US2] Replace `OP_FOR` and the fallback ladders in `libs/diagnosis-agent/src/codegen.mjs:8,76-83` with kind-based selection (`chart/stat/table → metrics`, `logView/timeline → logs`, prefer `canonical: 'range'`); update its test
- [ ] T039 [US2] Extend `libs/diagnosis-agent/local-harness/checks/investigation.ts` (or a new assertion in `checks/dashboard.ts`) to assert discovery reached every connected source declaring the kind, and record the result in `report.ts`

**Checkpoint**: SC-001 measurable in the harness report.

---

## Phase 5: User Story 3 - Widgets, watchers and live metrics read any source the same way (P2)

**Goal**: shape adapters per source; per-vendor parsing removed from the platform.

**Independent Test**: spec US3; quickstart §1 dashboard-engine tests and §3 widgets.

- [ ] T040 [P] [US3] Implement `toSeries` on CloudWatch (`Datapoints` and `MetricDataResults`), Datadog (`series[].pointlist`), Prometheus (matrix/vector) in their plugin files, moving the branch bodies from `libs/dashboard-engine/src/widget-plan/widget-plan.ts:182-250`; `toEntries` on CloudWatch (`events[]`), Loki (`streams`), Datadog (`data[]` log events), Coralogix; fixtures for each in the conformance specs
- [ ] T041 [US3] Reduce `extractSeriesSet` in `libs/dashboard-engine/src/widget-plan/widget-plan.ts` to the structural fallbacks plus an optional `shaped?: RawSeries[]` argument; keep `classifyRaw` as raw fallback; add `extractEntries(raw, shaped?)`; re-export `RawSeries` from `@landfall/signals`; update `widget-plan.spec.ts`
- [ ] T042 [US3] Add optional `shape?: (raw: RawData) => { series?: RawSeries[]; entries?: LogEntry[] } | undefined` to `PanelHostDeps` in `libs/dashboard-engine/src/host/host.ts:28-36`; call it before the structural path at `:200-216` and use `entries` in the `:263-274` fork; delete `extractValues`/`tsMs`/`firstStat` (`:53-82`); update `host.spec.ts`
- [ ] T043 [P] [US3] Remove the `kind === 'metric'` rewrite in `libs/dashboard-engine/src/proxy/signals-data-proxy.ts:66-76`; rename `ResolvedResource.kind` to `SourceKind` values and update `apps/core-api/src/dashboards/live-resource-catalog.ts:65,82,103`
- [ ] T044 [P] [US3] Remove `SOURCES`, `OPERATIONS`, `RESOURCES` and `resolveSource/resolveOperation/resolveResource` from `libs/dashboard-engine/src/abi/abi.ts` (keep `IMPORT_ALLOWLIST`, `REQUIRED_EXPORTS`, `MAX_MEMORY_PAGES`, `DESCRIPTOR_SLOTS`); update `libs/dashboard-engine/src/index.ts` and any abi spec
- [ ] T045 [US3] Wire `shape` in `apps/core-api/src/dashboards/dashboards.engine.ts` (resolve the plugin for `raw.source` through `SignalsService.pluginFor` from T034 and call its adapter) and collapse the second fork at `:331-334` onto the same result
- [ ] T046 [P] [US3] Replace `extractCrossingValue` and `findChangeLine` parsing in `apps/core-api/src/incidents/watcher/watcher.service.ts:311-349` with the plugin's `toSeries`/`toEntries` (via `SignalsService`); reads stay on `invoke()`; update `watcher.service.spec.ts`
- [ ] T047 [P] [US3] Replace the `Datapoints` mapping in `apps/core-api/src/live-metrics/live-metrics.service.ts:102-104` with `toSeries`; update its spec
- [ ] T048 [US3] Add `libs/signals/test/no-vendor-parsing.spec.ts` (greps `libs/dashboard-engine/src`, `apps/core-api/src/incidents/watcher`, `apps/core-api/src/live-metrics`, `libs/diagnosis-agent/src` for `Datapoints|MetricDataResults|pointlist|resultType` outside `libs/signals/src/plugins`)

**Checkpoint**: SC-003 guard green; harness chart from `fake` renders via `toSeries`.

---

## Phase 6: User Story 4 - An external developer hosts a source and connects it by URL (P2)

**Goal**: the Landfall Source Protocol, the generic `remote` source, its trigger identity, docs.

**Independent Test**: spec US4; quickstart §2 and §5.

- [ ] T049 [US4] Create `libs/signals/src/protocol/schema.ts` (Zod: `RawResultSchema`, `OperationDescriptorSchema`, capabilities/health/invoke/metrics/logs request and response schemas, `SourceTriggerPayloadSchema`) per `contracts/source-protocol.md`
- [ ] T050 [US4] Write `libs/signals/proto/source.proto` (package `landfall.source.v1`, JSON-string payloads) and `libs/signals/scripts/gen-protocol.mjs` producing `libs/signals/protocol/source-protocol.openapi.yaml` (zod-to-openapi v7) and `libs/signals/src/protocol/source-proto.json.ts` (protobufjs descriptor); add an nx target `signals:gen-protocol` in `libs/signals/project.json`; commit the generated files
- [ ] T051 [US4] Add `libs/signals/test/protocol-drift.spec.ts` (generated OpenAPI equals committed; parsed `.proto` equals committed JSON descriptor; every RPC and message field exists in the Zod schema)
- [ ] T052 [US4] Create `libs/signals/src/protocol/reference-server.ts` (Node `http` + `@grpc/grpc-js` server over `fromJSON(descriptor)`, backed by the fake plugin's data, bearer `dev-token`) and `libs/signals/src/protocol/reference-server.spec.ts`
- [ ] T053 [P] [US4] Create `libs/signals/src/plugins/remote/http-client.ts` and `libs/signals/src/plugins/remote/grpc-client.ts` (`createSsl` + `createFromMetadataGenerator` bearer, optional mTLS, per-call deadline) sharing a `SourceClient` interface
- [ ] T054 [US4] Create `libs/signals/src/plugins/remote/remote.plugin.ts` (`source: 'remote'`; `operations()` from stored capabilities; `metrics`/`logs` present per stored kinds; `toSeries`/`toEntries` from the response's optional `series`/`entries`; 4 MiB cap; deadline = the `signals-data-proxy` timeout constant; unknown op refused before the network) and run `sourceConformance` against the reference server for both transports in `libs/signals/src/plugins/remote/remote.conformance.spec.ts`; add `remote` to `createPluginRegistry`
- [ ] T055 [US4] Add optional `data?: Record<string, unknown>` to `HealthResult` in `libs/integrations/src/types.ts`; create `libs/integrations/src/remote-source-adapter.ts` (`id: 'remote-source'`, fields per `contracts/platform-api.md`, `verify()` = health + capabilities, returns capabilities in `data`); export; unit spec with injected fetch
- [ ] T056 [US4] In `apps/core-api/src/integrations/integrations.service.ts`: register the adapter; add `'remote-source'` to `VERIFY_BEFORE_SAVE`; merge `result.data` into `nonSecrets` in `configureForTenant` and `healthCheck`; spec
- [ ] T057 [US4] Add `remote: 'remote-source'` to `SOURCE_TO_INTEGRATION` and a `remote` branch to `buildRegistry` in `apps/core-api/src/signals/tenant-credential-resolver.ts`; spec
- [ ] T058 [P] [US4] Add `'remote'` to `TriggerSourceSchema` in `libs/contracts/src/trigger-events.ts` and update `libs/contracts/test/trigger-events.spec.ts`
- [ ] T059 [US4] Add `isRemoteSourceTrigger` (last in the chain) and `normalizeRemoteSource()` to `apps/core-api/src/triggers/normalize.ts`; add the connection/install/health check for `source === 'remote'` in `apps/core-api/src/triggers/triggers.service.ts` `ingestAutomated` (422 + `trigger.rejected`); add a `remote` arm to `resolveSeverity` in `apps/core-api/src/triggers/resolve.ts`; add `apps/core-api/src/triggers/normalize-remote.spec.ts` and a resolve spec case
- [ ] T060 [US4] Add an integration spec `apps/core-api/src/triggers/remote-trigger.integration-spec.ts` (opens an incident attributed to the remote connection; unknown connection 422; dedup on `dedupKey`; recovery)
- [ ] T061 [P] [US4] Docs: `apps/docs/src/pages/integrations/RemoteSource.tsx` (setup guide, figure placeholders under `apps/docs/public/images/remote-source/`), `apps/docs/src/pages/triggering/RemoteSource.tsx`, entries in `apps/docs/src/nav.ts`, routes in `apps/docs/src/App.tsx`, cards in `apps/docs/src/pages/DocsIndex.tsx`; set `docsPath: 'integrations/remote-source'` on the adapter
- [X] T062 [P] [US4] Update `apps/docs/src/pages/architecture/Integrations.tsx` with the remote source, kinds and the protocol (not forked)

**Checkpoint**: quickstart §5 passes against the reference server.

---

## Phase 7: User Story 5 - An organization chooses its sources from a marketplace (P3)

**Goal**: per-organization install state gating wizard cards, trigger door and catalog.

**Independent Test**: spec US5; quickstart §6.

- [X] T063 [US5] Add `SourceInstall` model to `libs/persistence/prisma/schema.prisma` and write `libs/persistence/prisma/migrations/0057_source_installs/migration.sql` (table, unique, FK, RLS block and grant copied from `0056_buzz_integration`); run `pnpm nx run persistence:db:generate`
- [X] T064 [P] [US5] Create `libs/contracts/src/dto/marketplace.ts` (`MarketplaceListingSchema`, `resolveInstalled`, audit action constants) and export it
- [ ] T065 [US5] Create `apps/core-api/src/marketplace/{marketplace.module,marketplace.service,marketplace.controller}.ts`: `GET o/:slug/marketplace` (member), `POST o/:slug/marketplace/:id/install|uninstall` (admin, `RequirePermission`), listing = telemetry adapters + `remote-source` joined with install rows and connection counts, 409 `has-connections`, audit records; register in `apps/core-api/src/app.module.ts`
- [ ] T066 [US5] Enforce install state: filter uninstalled telemetry providers in `IntegrationsService.listProviders` and refuse `configure` for them; skip uninstalled sources in `TenantCredentialResolver.configuredConnections` (denial reason `not-installed` on `resolve`); reject source-attributed remote triggers for uninstalled sources in `triggers.service.ts`
- [ ] T067 [US5] Add `apps/core-api/src/marketplace/marketplace.integration-spec.ts` (default installed; uninstall hides card/catalog for one org only; 409 with connection; member cannot install; audit rows; an in-flight read completes while the next read after uninstall is refused `not-installed`; RLS row present in the table listing of `rls-permissive-empty-tenant.integration-spec.ts`)
- [X] T068 [P] [US5] Web: `apps/web/src/api/marketplace.ts`, `apps/web/src/features/marketplace/{useMarketplace.ts,MarketplacePanel.tsx}` (cards grouped by kind, install/uninstall for admins, view-only otherwise, hosted vs bundled badge, docs link) and a "Marketplace" tab in `apps/web/src/pages/IntegrationsPage.tsx`; component test

**Checkpoint**: quickstart §6.

---

## Phase 8: User Story 6 - A source author proves conformance before shipping (P3)

**Goal**: the conformance suite runs on every source; the harness exercises the whole path with
the fake source.

**Independent Test**: spec US6; quickstart §1 and §3.

- [ ] T069 [US6] Ensure every bundled plugin has a `*.conformance.spec.ts` (fill any gaps left by Phases 4–6: github, sentry, buzz, grafana) and add a deliberately broken fixture case proving the suite fails with a named violation in `libs/signals/test/conformance-negative.spec.ts`
- [ ] T070 [US6] Add `--with-fake-source` to `libs/diagnosis-agent/local-harness/index.ts` (flag helper at `:22`), `configureFakeConnection()` in `libs/diagnosis-agent/local-harness/bootstrap.ts` (wizard route, like `configureAwsConnection`), and `libs/diagnosis-agent/local-harness/checks/sdk.ts` (discover, query, widget via adapter, joining-agent catalog read through the Edge client) wired into `runScenarioChecks`
- [X] T071 [US6] Update `specs/119-local-investigation-harness/quickstart.md` with the flag and `LANDFALL_FAKE_SOURCE=1`

---

## Phase 9: Polish, documentation, records

- [X] T072 [P] Write `docs/architecture/data-source-sdk.md` (as-built record in the style of `docs/architecture/cxi-as-built.md`: interfaces, registration paths, protocol, catalog flow, marketplace, the two diagrams as text, what Pluggable Core still owns, and the SC-005 "adding a source" review checklist: one package folder plus its docs guide, no platform file)
- [X] T073 [P] Docs site: `apps/docs/src/pages/architecture/DataSources.tsx` (developer architecture: kinds, catalog, protocol, marketplace) and `apps/docs/src/pages/reference/SourceSdk.tsx` (SDK instructions: implementing the protocol, running the reference server, the conformance suite, the trigger payload, submitting a package later); nav entries, routes, index cards
- [ ] T074 [P] Open the CLI follow-up issue in `landfalls-ai/landfall-cli` as `jhonny-landfalls` ("add get_signal_catalog and query_signals to landfall serve") referencing this branch; record the number in `spec.md` under FR-018
- [ ] T075 Run `pnpm nx run-many -t lint,typecheck,test` for affected projects and `pnpm nx run-many -t test:integration -p core-api` for the three new suites one at a time (see the local caveats memory); fix failures
- [ ] T076 Add the SC-005 checklist line to `.github/pull_request_template.md` if one exists (else to `CONTRIBUTING.md`), add `specs/20260906-204144-data-source-sdk/verification-deployed-TEMPLATE.md` (the operator's deployed walkthrough steps from quickstart §7) and update `spec.md` Status to Planned → Implemented (PR #N) on merge; update `CLAUDE.md`'s Active plan pointer only when the PR merges

---

## Dependencies

- Phase 2 → everything. Within Phase 2: T003 → T007–T012; T006 → T007–T011; T014 → T015; T015+T016 → T017; T018 last.
- US1 (Phase 3) depends only on Phase 2. T019 → T020, T022 → T023 → T024, T025 → T026 → T027.
- US2 (Phase 4): T028–T033 parallel; T034 depends on T005/T028+; T035 → T036; T039 last.
- US3 (Phase 5): T034 (pluginFor) → T045–T047; T040 → T041 → T042 → T045; T043, T044, T046, T047 parallel after T041; T048 last.
- US4 (Phase 6): T049 → T050 → T051, T052; T053 → T054; T055 → T056 → T057; T058 → T059 → T060; T061/T062 parallel after T055.
- US5 (Phase 7): T063 → T064 → T065 → T066 → T067; T068 after T065.
- US6 (Phase 8): after Phases 4–6 for full coverage; T070 after T017 and T024.
- Phase 9 after all stories; T074 any time after T024.

## Parallel execution examples

- Phase 2: T004, T005 together; then T007–T012 as six parallel edits; T015, T016 together.
- US1: T021+T022+T025 in parallel, then T023/T024 and T026/T027 as two streams.
- US2: T028–T033 six parallel plugin edits; T037+T038 parallel.
- US3: T043+T044+T046+T047 parallel after T041.
- US4: T053 and T055 parallel with T049–T052; T058, T061, T062 parallel.

## Implementation strategy

MVP = Phase 2 + Phase 3 (US1): the smallest change that makes every agent see one catalog.
Then US2 (discovery) and US3 (consumers) complete the typed contract; US4 opens the platform to
hosted sources; US5 and US6 finish the marketplace and the proof surface. Each phase ends with
the affected suites green and a commit on this branch; the PR to `dev` is opened after Phase 9.
