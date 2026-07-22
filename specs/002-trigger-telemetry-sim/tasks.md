# Tasks: Incident Trigger Gateway + Read-Only Telemetry & Simulation Harness

**Input**: Design documents from `/specs/002-trigger-telemetry-sim/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (all present)

**Tests**: INCLUDED — Constitution Principle VII + spec SCs require verification (read-only proof, credential-proxy proof, scenarios-as-evals SC-008/009).

**Organization**: by user story (US1–US5 from spec.md, priority order). Builds on feature 001 (incidents, timeline, tenancy/auth, realtime, audit, integration-test harness). Read-only is a hard guardrail throughout.

**Tech** (plan.md): NestJS 11 modules in `apps/core-api` + libs `@landfall/signals` (read-only credential-proxied data layer) and `@landfall/simulation` (scenario engine + LocalStack telemetry simulator, dev/CI-only). AWS via `@aws-sdk/client-*` v3 (read) → LocalStack; Datadog via `@datadog/datadog-api-client` → mock. Integration/evals via Testcontainers LocalStack module.

---

## Phase 1: Setup

- [X] T001 Add local infra to `deploy/docker/docker-compose.yml`: `localstack` (services: cloudfront,cloudwatch,logs,elbv2,ecs,waf,cloudtrail,s3; port 4566) and a `mock-datadog` HTTP endpoint (WireMock/Prism image + seed dir); add to the default `dev:up` set
- [X] T002 [P] Scaffold lib `@landfall/signals` (`libs/signals`: package.json/project.json/tsconfig, `src/index.ts`) with path alias `@landfall/signals` in `tsconfig.base.json`
- [X] T003 [P] Scaffold lib `@landfall/simulation` (`libs/simulation`: package.json/project.json/tsconfig, `src/index.ts`) with path alias `@landfall/simulation` in `tsconfig.base.json`
- [X] T004 [P] Add dependencies: `@aws-sdk/client-cloudwatch`, `-cloudwatch-logs`, `-elastic-load-balancing-v2`, `-ecs`, `-cloudfront`, `-cloudtrail` and `@datadog/datadog-api-client` to `@landfall/signals`; `@testcontainers/localstack` (dev) to `@landfall/testing`; then `pnpm install`
- [X] T005 [P] Add config keys to `@landfall/config` schema + `.env.example`: `AWS_ENDPOINT_URL` (default `http://localhost:4566`), `AWS_REGION`, dummy AWS creds, `DATADOG_API_BASE` (mock URL), `DATADOG_API_KEY`/`APP_KEY` (dev placeholders)

---

## Phase 2: Foundational (blocking prerequisites)

**⚠️ Must complete before user stories.**

- [X] T006 Migration `libs/persistence/prisma/migrations/0008_trigger_ingest_token/migration.sql`: add `trigger_ingest_token_hash TEXT` to `organizations`; add `triggerIngestTokenHash` to the Prisma schema; regenerate the client
- [X] T007 Implement the normalized **signal model** types in `libs/signals/src/model` (EntityRef, SignalQuery/Result, MetricSeries, LogEntry, ChangeEvent) per `contracts/signals-query.md` + data-model.md
- [X] T008 Implement the **credential-proxy** in `libs/signals/src/proxy` — resolves source creds from config/secret store, owns the source clients, exposes query-only methods; callers never receive creds (FR-008)
- [X] T009 Define the read-only **adapter interface** + registry in `libs/signals/src/adapters` (register by source; select/merge per query; partial/missing handling for graceful degradation, FR-010)
- [X] T010 [P] Add a **LocalStack Testcontainers fixture** `startLocalStack()` to `libs/testing/src` (returns endpoint + dummy creds + `stop()`); export it
- [X] T011 [P] Add event-type constants + payload types for the new timeline events (`incident.triggered`, `severity.proposed`, `signal.threshold_crossed`, `change.detected`) in `libs/contracts/src` per `contracts/timeline-events.md`

**Checkpoint**: signal model + proxy + adapter registry compile; LocalStack fixture available; base entities ready.

---

## Phase 3: User Story 1 — Trigger assembles a war room (Priority: P1) 🎯 MVP

**Goal**: A Datadog/CloudWatch-shaped or manual trigger creates a tenant-scoped incident seeded with the trigger event, entity, and proposed severity.

**Independent Test**: POST an alarm payload (with an ingest token) and a manual trigger; confirm an incident is created in the right tenant with `incident.triggered` as its first timeline event, an entity, and a severity; a bad token / wrong tenant is rejected.

### Tests for US1
- [X] T012 [P] [US1] Contract test for `POST /triggers`, `POST /o/:slug/triggers`, `POST /o/:slug/triggers/ingest-token` in `apps/core-api/test/integration/trigger.integration-spec.ts` (per `contracts/trigger-api.yaml`)
- [X] T013 [P] [US1] Integration test: alarm payload → incident + `incident.triggered` first event + entity + severity; manual trigger same path; invalid ingest token/wrong tenant → rejected + audited (SC-001/002)

### Implementation for US1
- [X] T014 [US1] Per-tenant ingest token: issue/rotate endpoint (owner/admin) storing `triggerIngestTokenHash`, + `IngestTokenGuard` (hash match, tenant resolve) in `apps/core-api/src/triggers` (FR-004)
- [X] T015 [US1] Trigger payload normalization (Datadog webhook, CloudWatch/SNS alarm, manual → `NormalizedTrigger`) in `apps/core-api/src/triggers/normalize.ts`
- [X] T016 [US1] Entity + proposed-severity resolution (deterministic rules from payload; CloudFront distribution → origin ALB → service) in `apps/core-api/src/triggers/resolve.ts` (FR-003)
- [X] T017 [US1] `TriggersService.ingest()` — create tenant-scoped incident via the event backbone, append `incident.triggered` + `severity.proposed` (with provenance), audit; `TriggersController` (`/triggers` ingest-token, `/o/:slug/triggers` session) in `apps/core-api/src/triggers` (FR-001/002)
- [X] T018 [US1] Wire `TriggersModule` into `AppModule`

**Checkpoint**: a trigger reliably assembles a war room (MVP).

---

## Phase 4: User Story 2 — Read-only, credential-proxied source plugins (RAW data) (Priority: P1)

**Goal**: Fetch **raw** provider data (Datadog, CloudWatch) via read-only, credential-proxied **plugins** returning `{ source, operation, params, fetchedAt, raw }` — **no normalization**. A plugin registry enumerates connected plugins.

**Independent Test**: Against LocalStack, invoke a CloudWatch plugin op + a Datadog plugin op; confirm each returns the provider's **raw** response inside the envelope (un-normalized); confirm no mutating op is reachable, no source creds are exposed, and an unavailable source degrades gracefully (`partial`+`error`).

### Tests for US2
- [X] T019 [P] [US2] Integration test: CloudWatch plugin (LocalStack) + Datadog plugin (mock) `invoke()` return the provider's **raw** payload in the envelope; graceful degradation (`partial`+`error`) on a dead source (SC-003, FR-005/010)
- [X] T020 [P] [US2] Read-only + credential-proxy test: assert plugins expose no mutating operation and callers cannot obtain source credentials (SC-004/005, FR-007/008/022)

### Implementation for US2
- [X] T021 [P] [US2] CloudWatch/AWS **plugin** in `libs/signals/src/plugins/cloudwatch` — read ops (GetMetricStatistics/Data, FilterLogEvents, DescribeTargetHealth, DescribeServices, CloudTrail LookupEvents) → return provider **raw** response in `RawResult`; endpoint-configurable (LocalStack); read clients only (FR-006/007/009)
- [X] T022 [P] [US2] Datadog **plugin** in `libs/signals/src/plugins/datadog` — read ops (queryMetrics, listLogs) via the API client → **raw** response in `RawResult`; base URL → mock (FR-006/007)
- [X] T023 [US2] Wire the **plugin registry + credential-proxy** (`libs/signals/src/{proxy,registry}`) — register plugins, hold creds internally, route `invoke()`, graceful degradation; `SignalsService` in `apps/core-api/src/signals` wraps it with `TenantContext` + audit (FR-005/008/010/011)
- [X] T024 [US2] Read endpoints `GET /o/:slug/plugins` (list) + `POST /o/:slug/incidents/:id/plugins/:source/invoke` (body `{operation, params}` → `RawResult`) (SessionAuthGuard + membership) in `apps/core-api/src/signals`; wire `SignalsModule` into `AppModule`

**Checkpoint**: telemetry is queryable through one read-only, proxied interface — the seam feature 003 will consume.

---

## Phase 5: User Story 3 — CloudFront 5xx simulation harness (Priority: P1)

**Goal**: Deterministically drive baseline → fault → recovery on LocalStack + mock Datadog; fire the real trigger; telemetry matches the §13 story.

**Independent Test**: Run the `cloudfront-5xx` scenario; confirm baseline normal, fault produces the story's signals (5xx ~6%, origin p99 ~4×, ALB 2/6, eu-west-1, "14:32 deploy"), a trigger fires through the real gateway, and recovery returns to baseline — all queryable via US2; no prod AWS.

### Tests for US3
- [X] T025 [P] [US3] Integration test: run the scenario (Testcontainers LocalStack); assert fault-window facts via `SignalsService` and that recovery returns to baseline (SC-006/007)
- [X] T026 [P] [US3] Determinism test: run the scenario twice with the same seed/clock → identical observable telemetry at equivalent points (SC-008)

### Implementation for US3
- [X] T027 [P] [US3] Telemetry simulator in `libs/simulation/src/simulator` — drive LocalStack: `PutMetricData` (series), `PutLogEvents` (logs), register/deregister ALB targets (target health), synthetic CloudTrail/change record; on an injected timeline (dev/CI only)
- [X] T028 [P] [US3] Deterministic scenario runner in `libs/simulation/src/runner` (phase advance; injected clock + seed; replayable; `fireTrigger` calls the real trigger gateway, FR-016/017)
- [X] T029 [US3] `cloudfront-5xx` scenario definition in `libs/simulation/src/scenarios/cloudfront-5xx.ts` (baseline/fault/recovery specs per `contracts/scenario.md` + §13)
- [X] T030 [US3] `nx run simulation:run` target (`--scenario <key>`) to drive a scenario against the local stack

**Checkpoint**: the canonical story runs end-to-end on the harness, no production infra.

---

## Phase 6: User Story 4 — Scenarios double as evals (Priority: P2)

**Goal**: The golden scenario runs as a deterministic eval asserting expected facts; regressions fail clearly.

**Independent Test**: Run the eval suite; it asserts entity/root-cause/recovery and reports pass/fail; a deliberately broken run fails with a clear reason.

### Tests for US4
- [X] T031 [P] [US4] `apps/core-api/test/integration/cloudfront-5xx.eval-spec.ts` — run the scenario + assert `EvalExpectation`s (entity from trigger, root-cause signals in fault window, recovery) via `SignalsService` (SC-009, FR-018)
- [X] T032 [US4] Negative eval: introduce a controlled fault (break normalization/adapter) and assert the eval fails with a clear `detail` (FR-019)

### Implementation for US4
- [X] T033 [US4] Implement `EvalExpectation`s + eval harness in `libs/simulation/src/evals` (assert against `SignalsService`/incident; deterministic pass/fail with detail)
- [X] T034 [US4] Ensure the eval runs in the CI `integration` job (`pnpm nx run-many -t test:integration`) with the LocalStack module

**Checkpoint**: the scenario is a regression gate for the substrate (and future agent).

---

## Phase 7: User Story 5 — Timeline enrichment + realtime (Priority: P2)

**Goal**: Trigger + threshold/change events are appended to the timeline (with provenance) and propagate over realtime.

**Independent Test**: Run the scenario with a subscribed realtime client; confirm threshold-crossing/change events appear as ordered timeline entries with provenance and reach the client live.

### Tests for US5
- [X] T035 [P] [US5] Integration test: during the scenario, `signal.threshold_crossed` + `change.detected` events are appended in order with provenance and delivered to a subscribed realtime client within budget (SC-010, FR-020/021)

### Implementation for US5
- [X] T036 [US5] `timeline-watcher` in `apps/core-api/src/incidents/watcher` — evaluate monitored signals against thresholds during a scenario/incident and detect correlated changes via `SignalsService`
- [X] T037 [US5] Append `signal.threshold_crossed` / `change.detected` / `severity.proposed` timeline events (with `payload.provenance`) via the event backbone; rely on existing realtime fan-out for delivery (FR-020/021)
- [X] T038 [US5] Wire the watcher into the incident/scenario flow (read-only; observations only)

**Checkpoint**: the assembling room feels alive — sourced events stream to clients.

---

## Phase 8: Polish & Cross-Cutting

- [X] T039 [P] Validate `quickstart.md` end-to-end (scenario run + queries + eval) and fix gaps
- [X] T040 [P] Read-only assurance sweep: confirm no `Put/Update/Delete` reachable on the product adapter surface; confirm `@landfall/simulation` is not imported by any production path
- [X] T041 [P] Update `README.md` (trigger + telemetry + sim harness usage) and per-lib READMEs for `@landfall/signals` / `@landfall/simulation`

---

## Dependencies & Execution Order

- **Setup (P1)** → no deps.
- **Foundational (P2)** → depends on Setup; **blocks all stories** (signal model, proxy, adapter registry, LocalStack fixture, migration, event types).
- **User Stories**:
  - **US1 (trigger)** depends only on Foundational + feature 001's incident backbone — can start immediately, in parallel with US2.
  - **US2 (signal layer + adapters)** depends on Foundational; critical path.
  - **US3 (sim harness)** depends on US2 (queries the adapters) + US1 (fires the real trigger).
  - **US4 (evals)** depends on US3 + US2.
  - **US5 (timeline/realtime)** depends on US2 (signals) + US1 (incident) + feature 001 realtime.
- **Polish** → after the targeted stories.

### Parallel opportunities
- Setup T002–T005 in parallel. Foundational T010/T011 [P]; T007→T008→T009 sequential (signals core).
- US1 and US2 can proceed in parallel after Foundational. Within US2, the two adapters (T021/T022) are [P]. Within US3, simulator (T027) + runner (T028) are [P].

---

## Implementation Strategy

**MVP**: Setup + Foundational + **US1** (T001–T018) → a trigger assembles a war room. Then **US2** (the read layer) — together these two P1 stories are the reusable substrate feature 003 needs. Then **US3** (harness) to make it demoable on the canonical story, **US4** (evals) to lock it against regression, and **US5** (live timeline). US1‖US2 in parallel with staffing; US3→US4 sequential.

## Notes
- `[P]` = different files, no incomplete deps. `[USn]` maps tasks to stories.
- Tests/evals included per Constitution VII; verify tests fail before implementing.
- **Read-only is non-negotiable**: the simulator writes only to the LocalStack mock (dev/CI); product adapters are read-only.
- Commit after each task/logical group (git user `pickjonathan`).
