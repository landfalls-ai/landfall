---
description: "Task list for feature 003 — dynamic dashboard engine"
---

# Tasks: Dynamic Dashboard Engine

**Input**: Design documents from `specs/003-dashboard-engine/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: INCLUDED. This is a security feature whose value is provable containment; the adversarial
suite + the CloudFront-5xx eval are acceptance gates (spec SC-001..009, constitution VII). Test tasks
are written first and MUST fail before their implementation.

**Organization**: grouped by user story (spec priorities). US1/US2/US3 are P1; US4/US5 are P2.

## Format: `[ID] [P?] [Story] Description`
- **[P]**: can run in parallel (different files, no incomplete-task dependency)
- Paths follow plan.md: `libs/dashboard-engine` (the framework-agnostic core), `apps/sandbox-worker`
  (isolated runtime), `apps/core-api/src/dashboards` (orchestration/REST), `apps/web/src/dashboard`
  (typed renderer), `libs/persistence`, `libs/contracts`.

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Create Nx projects: `libs/dashboard-engine` and `apps/sandbox-worker`; add a `dashboards` module scaffold to `apps/core-api` and a `dashboard` feature folder to `apps/web` (project.json, tsconfig, index barrels).
- [X] T002 [P] Add workspace dependencies: the chosen WASM runtime + microVM/Kata isolation binding (research D2), `zod` for data contracts, and dev deps for WASM compilation (research D10); wire into pnpm/Nx.
- [X] T003 [P] Configure lint/format/test/build targets for the new projects (inherit workspace ESLint/Jest config).

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: no user-story work begins until this phase is complete.

- [X] T004 [P] Define the module ABI + host-import allowlist constants (`env.host_log`, `env.host_fetch`; required exports `memory/build_query/data_ptr/transform`) in `libs/dashboard-engine/src/abi/` per `contracts/module-abi.md`.
- [X] T005 [P] Define `ModuleManifest` + `Scope` types and a JSON-Schema validator in `libs/dashboard-engine/src/manifest/` per `contracts/manifest.schema.json`.
- [X] T006 [P] Define `ExecutionRequest`/`ExecutionResult`/`Limits`/`StructuredError` (error kinds: build, import-denied, hash-mismatch, timeout, oom, output-too-large, runtime-throw, contract-invalid, scope-denied) in `libs/dashboard-engine/src/execution/`.
- [X] T007 [P] Define the `CodeGenerator` and `DataProxy` ports in `libs/dashboard-engine/src/ports/` (data-model.md).
- [X] T008 Implement signing in `libs/dashboard-engine/src/signing/`: sha256 hashing + manifest sign/verify via a Vault-held ed25519 key with a local-file dev fallback (ports reference `keys.js`). Depends on T005.
- [X] T009 Implement the signed module registry in `libs/dashboard-engine/src/registry/`: put/get artifact+manifest, refuse unsigned/tampered manifests (ports reference `registry.js`). Depends on T005, T008.
- [X] T010 [P] Implement the deterministic **stub/fixture `CodeGenerator`** (produces known-good and known-bad modules for tests/evals) in `libs/dashboard-engine/src/ports/`. Depends on T007.
- [X] T011 Wire the `DataProxy` port to `@landfall/signals` (feature-002 read-only credential proxy); tenant + scope are enforced here, not in module code. Depends on T007.
- [X] T012 Scaffold the `sandbox-worker` NestJS app (config, Terminus health, OTel tracing, `@nestjs/throttler`); inherit feature-001 foundations. Depends on T001.

**Checkpoint**: engine primitives + isolated worker shell exist — user stories can begin.

---

## Phase 3: User Story 1 - Execute agent-generated widget code safely in a sandbox (Priority: P1) 🎯 MVP

**Goal**: run untrusted agent WASM server-side with zero ambient authority, data only via the
feature-002 proxy, under hard limits — nothing escapes, reaches credentials, or exhausts the host.

**Independent Test**: run the adversarial suite (below) + one honest module returning data.

### Tests for User Story 1 ⚠️ (write first, must fail)

- [X] T013 [P] [US1] Adversarial: a module importing a forbidden host fn (sockets/fs/`fd_write`) is **rejected at build** (`BuildError`) — `apps/sandbox-worker` integration test + `libs/dashboard-engine` unit test.
- [X] T014 [P] [US1] Adversarial: a tampered artifact (flipped byte) fails hash verification — the worker refuses to instantiate (`hash-mismatch`).
- [X] T015 [P] [US1] Adversarial: a module forging another tenant or an out-of-scope source/resource is **scope-denied** at the wall (server-side).
- [X] T016 [P] [US1] Adversarial: no/invalid session → 401; an acme session using a globex-scoped module → denied (cross-tenant).
- [X] T017 [P] [US1] Limits: infinite loop → `timeout` kill; over-memory → `oom`; oversized output → `output-too-large`; host process stays healthy.
- [X] T018 [P] [US1] Capability: attempts at fs/network/env/credential access are denied; an honest module → 200 with contract-valid data through the proxy.
- [X] T019 [P] [US1] Every execution is tenant-scoped and audited (actor, incident, widget, code-hash, plugin-calls, outcome, resource usage); no cross-tenant data reachable.

### Implementation for User Story 1

- [X] T020 [US1] Build-pipeline in `libs/dashboard-engine/src/build-pipeline/`: compile → validate imports against the allowlist → check required export ABI → sha256 → sign manifest → publish to registry; emits structured `BuildError` (ports `build-pipeline.js`). Depends on T004, T005, T008, T009.
- [X] T021 [US1] Worker host in `apps/sandbox-worker/src/host/`: fetch signed wasm+manifest, verify `sha256(artifact)===manifest.hash`, instantiate with **only** `host_log` + `host_fetch` injected (zero ambient authority). Depends on T009, T012.
- [X] T022 [US1] Drive cycle in `apps/sandbox-worker/src/host/`: `build_query` → host reads the scoped descriptor → `DataProxy` fetch (raw) → write raw payload at `data_ptr()` → `transform`. Depends on T011, T021.
- [X] T023 [US1] Credential-wall scope check in the `DataProxy` path: tenant from the **verified session** (never descriptor), request checked against the **signed manifest scope**, default-deny (`scope-denied`). Depends on T011, T022.
- [X] T024 [US1] Resource-limit enforcement in `apps/sandbox-worker/src/limits/`: hard `cpuMs`/`wallMs`/`memoryBytes`/`maxOutputBytes` via the isolate + microVM/cgroup; kill + structured limit error. Depends on T021.
- [X] T025 [US1] Per-execution audit + provenance capture in `apps/sandbox-worker/src/execution/`: record `pluginCalls` + `resourceUsage`, emit via the feature-001 audit interceptor. Depends on T022.
- [X] T026 [US1] microVM/Kata isolation wrapper for the worker (research D2 choice), with an in-process dev fallback for unit tests. Depends on T012, T024.

**Checkpoint**: MVP — untrusted agent code runs safely server-side; the adversarial suite is green.

---

## Phase 4: User Story 2 - Self-debug loop (Priority: P1)

**Goal**: on failure, feed the error back to the code generator and retry, bounded; give up cleanly.

**Independent Test**: a stub that errors once then succeeds → success after one retry; an always-
erroring stub → clean structured give-up, no hang.

### Tests for User Story 2 ⚠️

- [X] T027 [P] [US2] Stub errors on attempt 1, succeeds on attempt 2 → widget produced within the retry budget.
- [X] T028 [P] [US2] Always-erroring stub → loop stops at `maxAttempts`, returns a structured "gave up" with the last error; zero hangs/infinite loops across the suite.
- [X] T029 [P] [US2] Total compute/time across attempts is bounded; each attempt (code + outcome) is recorded.

### Implementation for User Story 2

- [X] T030 [US2] `SelfDebugSession` loop in `libs/dashboard-engine/src/self-debug/`: on build/runtime/contract error, feed `StructuredError` to the `CodeGenerator`, retry to `maxAttempts`, clean give-up. Depends on T010, T020, T022.
- [X] T031 [US2] Enforce the total per-widget compute/time budget across attempts (a failing widget can't exhaust the worker). Depends on T030, T024.
- [X] T032 [US2] Record each attempt for provenance; emit the `widget.selfdebug.gaveup` timeline event on exhaustion. Depends on T030.

**Checkpoint**: generated code that fails is repaired-or-abandoned deterministically.

---

## Phase 5: User Story 3 - Hybrid canvas: typed widgets, sandboxed data (Priority: P1)

**Goal**: typed widget shells render host-side; modules produce data only, validated against the
widget type's data contract before render — no markup from generated code.

**Independent Test**: chart/stat/logView render from valid data; contract-invalid data is rejected
and routed to self-debug; no HTML/script injectable.

### Tests for User Story 3 ⚠️

- [X] T033 [P] [US3] A `chart`/`stat`/`logView` widget with valid data renders in its typed shell.
- [X] T034 [P] [US3] Data violating the widget's data contract is rejected (→ self-debug), never rendered raw.
- [X] T035 [P] [US3] There is no path for generated code to inject HTML/script into the rendered page (string fields rendered as text; closed contracts).

### Implementation for User Story 3

- [X] T036 [P] [US3] Widget data-contract schemas + validators (zod) per `WidgetType` in `libs/dashboard-engine/src/contracts/` per `contracts/widget-data-contracts.md`.
- [X] T037 [US3] Validate `transform` output against `dataContractRef` before render; on failure raise `contract-invalid` (routes to self-debug). Wire into `apps/sandbox-worker/src/execution/`. Depends on T036, T022, T030.
- [X] T038 [P] [US3] Typed widget render shells (chart/table/logView/stat/timeline), text-only, in `apps/web/src/dashboard/widgets/`.
- [X] T039 [US3] Dashboard grid renderer + per-widget provenance display in `apps/web/src/dashboard/`. Depends on T038.

**Checkpoint**: the executed data becomes a safe, typed, on-screen dashboard.

---

## Phase 6: User Story 4 - Real-time widget refresh (Priority: P2)

**Goal**: widgets refresh live (poll/push) and updates reach all viewers < 2s; failed refresh shows
stale-with-error.

**Independent Test**: change the underlying data (feature-002 simulator) → a subscribed viewer's
widget updates < 2s without reload.

### Tests for User Story 4 ⚠️

- [X] T040 [P] [US4] Underlying data change → widget update reaches a subscribed viewer < 2s (SC-006).
- [X] T041 [P] [US4] Multiple viewers all receive the update; a refresh whose code now fails shows last-good data + error badge (widget not removed).

### Implementation for User Story 4

- [X] T042 [US4] Refresh scheduler in `apps/sandbox-worker/src/refresh/`: poll cadence + push signal (feature-002 watcher event), re-run under the same limits. Depends on T022, T024.
- [X] T043 [US4] Publish `widget.data.updated` / `widget.data.error` over the feature-001 realtime bus (Redis pub/sub, multi-node) per `contracts/realtime-events.md`. Depends on T042.
- [X] T044 [US4] Web renderer subscribes to `incident.{id}.dashboard`; applies live updates + stale/error state. Depends on T043, T039.

**Checkpoint**: the canvas is a live view for all room members.

---

## Phase 7: User Story 5 - Per-incident, versioned dashboard artifact (Priority: P2)

**Goal**: the dashboard (widgets + code + layout) is an event-sourced, versioned, replayable artifact
on the incident timeline, with per-widget provenance.

**Independent Test**: build (v1) → modify (v2) → both retrievable, each linked to a timeline entry;
replay v1's layout; each widget links to its code + plugin calls.

### Tests for User Story 5 ⚠️

- [X] T045 [P] [US5] Build → save = v1; modify a widget → v2; both retrievable; each linked to a timeline event.
- [X] T046 [P] [US5] Replay an earlier version's layout + widget defs (live data resolves at view time); per-widget provenance present.
- [X] T047 [P] [US5] Concurrent edits to one dashboard produce consistent, ordered versions (no lost update).

### Implementation for User Story 5

- [X] T048 [US5] Prisma models + RLS migration for `DashboardArtifact` / `DashboardVersion` / `Widget` (tenant-scoped via `landfall_app`) in `libs/persistence`. Depends on T005.
- [X] T049 [US5] Event-sourced artifact via `@landfall/cqrs` in `apps/core-api/src/dashboards/`: `dashboard.created`, `dashboard.version.created`, `widget.module.published`, `widget.execution.recorded` events + projection. Depends on T048.
- [X] T050 [US5] Dashboard REST endpoints (build/modify/get/list-versions/replay/widget-data) with authz guards, per `contracts/dashboard-api.yaml`, orchestrating the build-pipeline + self-debug loop + worker. Depends on T020, T030, T049.
- [X] T051 [US5] Append dashboard-version + widget events to the incident timeline (feature-001) with provenance. Depends on T049.

**Checkpoint**: the dashboard is auditable, replayable, and tied to the timeline.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T052 [P] CloudFront-5xx **dashboard eval** (SC-009): with the stub generator, build a dashboard end-to-end from feature-002 simulated data; assert widgets + provenance; a regression fails clearly. Uses `@landfall/simulation`.
- [X] T053 [P] Contract sync: generated Swagger for the dashboard API; publish the widget data-contract, module ABI, and manifest schemas from `libs/contracts`.
- [X] T054 [P] Observability: worker health/metrics/traces + execution metrics (durations, limit-kills, self-debug attempts, scope-denials).
- [X] T055 Run `quickstart.md` validation end-to-end (all traceability rows green).
- [X] T056 [P] Docs: `libs/dashboard-engine` README + `apps/sandbox-worker` README (security model, ABI, running the adversarial suite).

---

## Dependencies & Execution Order

### Phase dependencies
- Setup (P1) → Foundational (P2) **blocks all stories** → User Stories → Polish.
- Within foundational: T008 needs T005; T009 needs T005+T008; T010/T011 need T007; T012 needs T001.

### User-story dependencies
- **US1 (P1, MVP)**: after Foundational. No dependency on other stories.
- **US2 (P1)**: needs US1's build-pipeline + drive cycle (T020, T022) and the stub generator (T010).
- **US3 (P1)**: needs US1's execution (T022) for data validation wiring; renderer (T038) is independent [P].
- **US4 (P2)**: needs US1 execution (T022/T024) + US3 renderer (T039).
- **US5 (P2)**: needs US1 build-pipeline (T020) + US2 loop (T030) for the orchestration endpoints; DB (T048) is independent [P] and can start right after Foundational.

### Within each story
- Tests written first and failing → models/types → services → endpoints → integration.

### Parallel opportunities
- All of T002/T003 (setup) in parallel; T004–T007 + T010 (foundational types/stub) in parallel.
- All test tasks within a story (T013–T019, T027–T029, T033–T035, T040–T041, T045–T047) in parallel.
- Renderer shells (T038) parallel with worker-side US3 work; DB models (T048) parallel with earlier stories.

---

## Parallel Example: User Story 1 tests

```bash
Task: "T013 forbidden-import rejected at build"
Task: "T014 tampered artifact hash-mismatch"
Task: "T015 forged tenant/out-of-scope scope-denied"
Task: "T016 no-session 401 / cross-tenant denied"
Task: "T017 limits: timeout/oom/output-too-large, host healthy"
Task: "T018 fs/network/env/cred denied; honest module 200"
Task: "T019 every execution tenant-scoped + audited"
```

---

## Implementation Strategy

### MVP first (US1)
Setup → Foundational → US1 → **STOP & VALIDATE**: adversarial suite green + one honest widget
returns data. This is the security core; everything else builds on it.

### Incremental delivery
US1 (safe execution) → US2 (self-debug) → US3 (typed canvas) → US4 (realtime) → US5 (versioned
artifact) → Polish (eval + observability). Each is an independently testable increment.

### Parallel team strategy
After Foundational: Dev A on US1 (the risk core), Dev B starts the US5 DB models (T048) + US3
renderer shells (T038) in parallel, Dev C prepares the eval harness (T052). US2/US4 converge once
US1's drive cycle lands.

## Notes
- [P] = different files, no incomplete-task dependency. [Story] = traceability to spec user stories.
- Verify each story's tests fail before implementing.
- The adversarial suite (T013–T019) is the gate for the whole feature — keep it green thereafter.
- Reference implementation to port from: `WorkSpacePrivate/dashboard-engine/realtime-engine`
  (`build-pipeline.js`, `registry.js`, `keys.js`, `host.js`, `bff.js`, `test/e2e.test.mjs`).
