# Tasks: CXI-2 gRPC Context Driver

**Input**: Design documents from `/specs/118-cxi-grpc-driver/` (spec.md, plan.md, research.md, data-model.md, contracts/cxi.proto, quickstart.md — all revised 2026-08-17 after the Opus review, see each file's own revision note)

**Tests**: Explicitly requested — spec.md's own success criteria (SC-001 through SC-005) ARE test-shaped assertions, and this feature's whole point is proving a second driver form correct against the existing conformance suite. Test tasks are included throughout, not appended as an afterthought.

**Organization**: Tasks are grouped by user story per spec.md's three stories (US1/US2/US3, priorities P1/P1/P2). Because all three stories exercise the SAME running mechanism (one gRPC server, one gRPC client), the mechanism itself is built once in Phase 2 (Foundational); each user-story phase then adds the specific tests that prove THAT story's own acceptance criteria against the already-built mechanism, plus the small amount of story-specific code (fail-fast startup validation for US1, none beyond tests for US2, error-mapping assertions for US3).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: US1 / US2 / US3, or none for Setup/Foundational/Polish
- Every task names an exact file path

---

## Phase 1: Setup

**Purpose**: Dependencies and the wire contract itself, before any code depends on them.

- [ ] T001 Add `@nestjs/microservices`, `@grpc/grpc-js`, `@grpc/proto-loader`, `@socket.io/redis-emitter` to `apps/core-api/package.json` / root `pnpm-lock.yaml`, pinned to the versions already resolved as `@nestjs/terminus`'s peers (research.md R2) — `pnpm install`, confirm no version drift.
- [ ] T002 [P] Create `libs/cxi/proto/cxi.proto` — copy `specs/118-cxi-grpc-driver/contracts/cxi.proto` verbatim into the library as the actual `@grpc/proto-loader` source of truth (the `specs/` copy stays the contract *document*, this one is what the code reads at runtime).
- [ ] T003 [P] Update `libs/cxi/project.json` if needed so `libs/cxi/proto/**` is included in the library's build/test asset globs (needed for T007's `proto-path.ts` to resolve it from both `ts-node` and a bundled context).

**Checkpoint**: The wire contract exists on disk and the new dependencies are installed.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one gRPC server + one gRPC client mechanism every user story tests. No user-story-specific behavior lives here — only what all three stories equally depend on.

**⚠️ CRITICAL**: No user story task can start until this phase's checkpoint is reached.

- [ ] T004 [P] Add `ContextDriverUnavailableError` to `libs/cxi/src/driver.ts` (new error class, alongside the existing `ContextDriverConflictError`/`ContextDriverNotFoundError` — same constructor shape: takes a `ContextScope`).
- [ ] T005 [P] Create `libs/cxi/src/grpc/loader-options.ts` — export `CXI_PROTO_LOADER_OPTIONS = {keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true}` (research.md R6).
- [ ] T006 [P] Create `libs/cxi/src/grpc/proto-path.ts` — one resolution helper returning `libs/cxi/proto/cxi.proto`'s absolute filesystem path, correct both when the caller is a `ts-node`-run source file and a webpack-bundled output (data-model.md, closes M2).
- [ ] T007 [P] Create `libs/cxi/src/grpc/payload-codec.ts` — `encodePayload(payload: Record<string, unknown>): string` / `decodePayload(json: string): Record<string, unknown>`, a thin `JSON.stringify`/`JSON.parse` pair (research.md R3 — deliberately not `google.protobuf.Struct`).
- [ ] T008 [US-shared] Create `libs/cxi/src/grpc/error-codes.ts` (depends on T004) — the two-direction mapping table from data-model.md: `ContextDriverConflictError↔ABORTED`, `ContextDriverNotFoundError↔NOT_FOUND`, `ContextDriverUnavailableError↔{UNAVAILABLE,DEADLINE_EXCEEDED,CANCELLED,no-status}`, everything else passed through as a plain `Error` (never relabeled). Export both `toGrpcStatus(err, scope)` (server-side) and `fromGrpcFailure(status, scope)` (client-side, reconstructs from the CALLER's own already-known request args, never from wire `details` — H1's fix).
- [ ] T009 [P] Test: `libs/cxi/test/grpc-error-codes.spec.ts` — both directions of T008's table, asserting via `instanceof` (H6) not `.name`; include the "everything else stays a plain Error" catch-all case explicitly.
- [ ] T010 [P] Test: `libs/cxi/test/grpc-payload-codec.spec.ts` — round-trip fidelity for T007, including the exact values `google.protobuf.Struct` would have lost (a `Date`-shaped ISO string survives as a string, deeply nested objects, arrays, `null`, a large integer that would lose precision as a `double`).
- [ ] T011 [P] Add `contextDriver: 'postgres' | 'grpc'` (default `'postgres'`, reads `CONTEXT_DRIVER`) and `cxiEndpoint: string | undefined` (reads `CXI_ENDPOINT`) accessors to `libs/config`'s `AppConfigService` (research.md R10).
- [ ] T012 [P] Test: unit test for T011's two new accessors (default, explicit `grpc`, unset `CXI_ENDPOINT` case left for T018 to assert as a thrown config error at the DI-wiring level, not here).
- [ ] T013 Create `apps/core-api/src/edge/cxi-grpc-server.controller.ts` — `ContextDriverGrpcController`, five `@GrpcMethod('ContextDriverService', ...)` handlers (`Append`/`Read`/`Head`/`SetPresence`/`ListPresence`/`GetCapabilities`) delegating to an injected `PostgresContextDriver`, using T007's codec for `payload_json` and T008's `toGrpcStatus` to map any caught error into an `RpcException`. Depends on T007, T008.
- [ ] T014 Create `apps/core-api/src/edge/cxi-grpc-server.module.ts` — `CxiGrpcServerModule` per research.md R1's exact, verified import list (`AppConfigModule.forRoot()`, `PersistenceModule`, `AuthModule.forRoot()`, `EventsModule`, `AnalyticsModule` — explicitly NOT `EdgeModule`), providing `IncidentsService`, `MailerService`, `AdmissionGateService`, `RealtimePublisher`, `PostgresContextDriver`, and T013's controller. Depends on T013.
- [ ] T015 Create `apps/core-api/src/edge/cxi-grpc-server.main.ts` — the bootstrap entry point: `NestFactory.createMicroservice(CxiGrpcServerModule, {transport: Transport.GRPC, options: {package: 'cxi.v1', protoPath: <T006's helper>, url: <unix socket from CXI_ENDPOINT>, loader: <T005's constant>, channelOptions: {'grpc.max_send_message_length': 16*1024*1024, 'grpc.max_receive_message_length': 16*1024*1024}}})`; unlinks a stale socket file before `listen()` (research.md R7); constructs an `ioredis` connection from `AppConfigService.redisUrl`, wraps it in `@socket.io/redis-emitter`'s `Emitter`, and calls `app.get(RealtimePublisher).bind(emitter)` BEFORE `listen()` resolves (research.md R9 — the B1 fix). Depends on T014.
- [ ] T016 Create `apps/core-api/src/edge/grpc-context-driver.ts` — `GrpcContextDriver` implementing `ContextDriver`: private constructor + `static async connect(endpoint): Promise<GrpcContextDriver>` (research.md R5 — the B2 fix) that builds the `@grpc/proto-loader`-loaded client (T005/T006's helpers, same 16 MiB channel options as T015) and performs one `GetCapabilities` RPC to populate the synchronous `capabilities()` cache and prove reachability; `append`/`read`/`head` apply T008's `fromGrpcFailure`; `setPresence` catches ANY failure and resolves (never throws); `listPresence` catches ANY failure and resolves `[]` (never throws) — data-model.md's B4 fix, explicitly NOT applying the error table to these two. Depends on T007, T008.
- [ ] T017 [P] Test: `apps/core-api/src/edge/grpc-context-driver.spec.ts` — unit tests against a mocked gRPC client (no process spawn): `connect()` resolving populates `capabilities()`; `capabilities()` throws a clear error if called before `connect()` resolves; `append`/`read`/`head` map `ABORTED`→`ContextDriverConflictError`, `NOT_FOUND`→`ContextDriverNotFoundError`, `UNAVAILABLE`/no-status→`ContextDriverUnavailableError` (all via `instanceof`); `setPresence`/`listPresence` never throw on any simulated gRPC failure. Depends on T016.
- [ ] T018 Wire `CONTEXT_DRIVER` selection into `apps/core-api/src/edge/edge.module.ts`'s existing `CONTEXT_DRIVER` provider: `useFactory` per data-model.md's corrected snippet — returns the injected `PostgresContextDriver` unless `config.contextDriver === 'grpc'`, in which case it throws a clear `Error` if `config.cxiEndpoint` is unset (research.md R10), otherwise returns `GrpcContextDriver.connect(config.cxiEndpoint)` (whose rejection fails NestJS bootstrap — FR-008). Depends on T011, T016.
- [ ] T019 Update `apps/core-api/src/edge/room-state-exclusivity.structural.spec.ts` (the ONE deliberately-modified pre-existing spec, per spec.md's Assumptions and SC-005 — B3's fix): replace the assertion that `CONTEXT_DRIVER` has no DI-token indirection with one that the default branch (`config.contextDriver !== 'grpc'`) returns `PostgresContextDriver` directly, `InMemoryContextDriver` never appears in this file's production wiring, and no third candidate implementation is silently wired in. Add a short header-comment note (matching this codebase's own established documentation discipline) recording why the property changed shape. Depends on T018.
- [ ] T020 Create `apps/core-api/test/integration/cxi-grpc-server-process.ts` — the real-subprocess spawn/health-check/teardown helper every story's integration specs share: spawns `cxi-grpc-server.main.ts` via `ts-node/register/transpile-only` + `tsconfig-paths/register` (`TS_NODE_PROJECT=apps/core-api/tsconfig.app.json`), inheriting the Testcontainers-derived `DATABASE_URL`/`REDIS_URL` env vars, waits for the socket file to appear and accept a connection, and exposes a clean `stop()` that also unlinks the socket file (research.md R8, corrected from an earlier `McpProcess`-style prebuilt-bundle assumption). Depends on T015.
- [ ] T021 [P] Add a second webpack config target to `apps/core-api/webpack.config.js` for a genuine production build of `cxi-grpc-server.main.ts` (its own `main`, `output.path`, `generatePackageJson`) — NOT needed for this feature's own Testcontainers verification (which spawns via T020's `ts-node` path), recorded as its own real task rather than assumed to fall out of the primary build target (data-model.md, closes M1). Depends on T015.

**Checkpoint**: A real gRPC server process can be spawned and reached by a real `GrpcContextDriver`; the default (`CONTEXT_DRIVER` unset) is unchanged; the one necessarily-modified structural spec reflects the new reality. Every user story below tests this same mechanism from a different angle.

---

## Phase 3: User Story 1 — A platform engineer runs the context store out-of-process without touching product code (Priority: P1) 🎯 MVP

**Goal**: Prove `core-api` behaves identically whether `RoomStateService`/`EdgeService` reach the driver in-process or over gRPC, with zero code change above the driver boundary, and fails fast and clearly when misconfigured or unreachable.

**Independent Test**: Start the real server (T020), point `core-api` at it via `CONTEXT_DRIVER=grpc`/`CXI_ENDPOINT`, run the existing edge/context-frame behavior against it, and separately confirm a missing/unreachable endpoint fails bootstrap clearly rather than starting broken.

- [ ] T022 [P] [US1] Test: extend `apps/core-api/src/edge/edge.module.ts`'s own DI-wiring test (or a new small spec alongside it) asserting `CONTEXT_DRIVER=grpc` with `CXI_ENDPOINT` unset throws the T018 config error at module-init, and `CONTEXT_DRIVER=grpc` pointed at a socket path with nothing listening rejects `GrpcContextDriver.connect()` with `ContextDriverUnavailableError` (FR-008, spec.md Acceptance Scenario 1.3).
- [ ] T023 [US1] Run `pnpm nx test:integration core-api -- --testPathPattern=edge-context-frame` twice — once as today (unset `CONTEXT_DRIVER`, unmodified, proving SC-005/FR-005's byte-identical default) and once with `CXI_ENDPOINT=unix:///tmp/cxi-<random>.sock CONTEXT_DRIVER=grpc` against a T020-spawned server (proving SC-001's edge/context-frame half concretely, per spec.md's Acceptance Scenario 1.1) — record both results; this task is the verification itself, not new production code.
- [ ] T024 [US1] Create `apps/core-api/test/integration/edge-live-investigation-grpc.integration-spec.ts` — the SAME cross-instance realtime-fan-out scenario `edge-live-investigation.integration-spec.ts` already proves for the in-process driver, run once against a T020-spawned gRPC server specifically. This is the concrete check that exercises research.md R9's fix (T015's `RealtimePublisher`/`Emitter` binding) — a passing conformance suite alone would not catch a regression here, since that suite makes no realtime assertions. Depends on T020.
- [ ] T025 [US1] Manual verification (quickstart.md steps 1-3 under "Manual verification"): perform the real two-process run, the killed-server mid-session recovery check, and the startup-failure check by hand; record the outcome (pass/fail + any deviation) in `specs/118-cxi-grpc-driver/quickstart.md` or a short note in this feature's PR description — matching this session's own established discipline of not silently skipping a named manual step.

**Checkpoint**: US1 is independently demonstrable — the gRPC form is a drop-in replacement with no product-code change, and misconfiguration fails loudly and early.

---

## Phase 4: User Story 2 — The gRPC form is exactly as correct as the in-process form (Priority: P1)

**Goal**: Prove the existing, unmodified driver-agnostic conformance suite passes against the gRPC client/server pair — the feature's own primary correctness bar.

**Independent Test**: Run `libs/cxi/conformance/conformance-suite.ts`, unmodified, against a `GrpcContextDriver.connect()`-constructed client talking to a T020-spawned real server process.

- [ ] T026 [US2] Create `apps/core-api/test/integration/cxi-grpc-driver-conformance.integration-spec.ts` — spins up Testcontainers Postgres+Redis, spawns the real server via T020, constructs the client via `GrpcContextDriver.connect()`, and invokes `libs/cxi/conformance/conformance-suite.ts`'s exported suite function UNCHANGED (mirroring exactly how `postgres-context-driver.spec.ts`'s own Testcontainers harness already invokes it against `PostgresContextDriver` directly) — proving SC-002. Depends on T020.
- [ ] T027 [US2] Within the same spec (or a clearly-labeled section of it), add the concurrent-idempotent-append-over-gRPC case from spec.md's Acceptance Scenario 2.2 / SC-003 if the shared conformance suite's existing concurrency case (already covering this for the in-process drivers, per feature 117's own Fable-review fix) does not already exercise it identically over the gRPC transport — verify first, only add if genuinely missing rather than duplicating suite coverage.

**Checkpoint**: US2 is independently demonstrable — the gRPC-fronted driver passes the exact same bar the two in-process drivers already clear, unmodified.

---

## Phase 5: User Story 3 — A driver-specific error is never flattened into a generic transport failure (Priority: P2)

**Goal**: Prove a stale conditional-append, an unknown/cross-tenant scope, and a genuinely unreachable server produce three distinguishable client-side error types, not one generic failure shape.

**Independent Test**: Trigger each condition through the real gRPC client/server pair and assert the correct `instanceof` on each.

- [ ] T028 [P] [US3] Extend `apps/core-api/src/edge/grpc-context-driver.spec.ts` (from T017, if not already fully covered there) with the three FR-006/SC-004 cases at the unit level against a mocked client, each asserted via `instanceof` — this may already be satisfied by T017 depending on how it was scoped; treat this task as "verify T017's coverage against spec.md's Acceptance Scenarios 3.1-3.3 line by line, add whatever is missing."
- [ ] T029 [US3] Within `cxi-grpc-driver-conformance.integration-spec.ts` (T026) or a small dedicated companion spec, add real end-to-end cases against the T020-spawned server: a genuine stale `expectedSeq` append → `instanceof ContextDriverConflictError`; a genuine unknown/cross-tenant incident id read/append/head → `instanceof ContextDriverNotFoundError`; killing the T020-spawned server process mid-session and issuing a call → `instanceof ContextDriverUnavailableError`, distinguishable from both of the above (spec.md Acceptance Scenario 3.3, Edge Cases' "server restarts mid-session" case — also confirm the client recovers once the server is restarted, without a `core-api` restart). Depends on T026.

**Checkpoint**: All three user stories are independently demonstrable. US3's assertions ride on US2's harness (T026) but test a distinct property (error-shape correctness, not data correctness).

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T030 [P] Root `pnpm typecheck` — confirm `libs/cxi`, `apps/core-api`, and any touched shared libs type-check cleanly.
- [ ] T031 [P] Root `pnpm lint` — confirm no new lint violations.
- [ ] T032 Full regression: `pnpm nx test cxi`, `pnpm nx test core-api`, and the full `pnpm nx run-many -t test:integration` (or at minimum every spec touched/added by this feature plus the full pre-existing `edge-*`/`room-state-*` suite) — record before/after counts exactly as this session's own established discipline has done for every prior feature (116/117), including the ONE deliberately-modified spec (T019) and confirming every other pre-existing spec is untouched and still green.
- [ ] T033 Run `specs/118-cxi-grpc-driver/quickstart.md` end to end (all 7 automated steps + the 3 manual steps from T025) and correct the document itself if any step's actual behavior differs from what it currently describes — mirroring this session's own "verified, not assumed" discipline.
- [ ] T034 Update `docs/architecture/context-sharing-interface.md`'s own CXI-1/CXI-2/CXI-3 staging note (§11) to record CXI-2 as shipped, with a one-line pointer to this feature directory — the same kind of update CXI-1's own merge made to that doc's CXI-1 entry.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS all three user stories — the server and client mechanism must exist and boot before any story-specific test can run.
- **User Stories (Phase 3-5)**: All depend on Foundational's checkpoint (T021). US1/US2/US3 can then proceed in parallel (different files, no cross-story code dependency) — though US3's T029 shares a harness file with US2's T026, so within that pair, T026 must land first.
- **Polish (Phase 6)**: Depends on all three user stories being complete.

### Within Foundational

T004→T008 (error-codes needs the new error class); T005/T006/T007 are independent of each other and of T004; T008→T009 (test needs the module); T007→T010 (test needs the module); T011→T012; (T005,T006,T007,T008)→T013 (controller needs codec+error mapping); T013→T014→T015; (T007,T008)→T016; T016→T017; (T011,T016)→T018; T018→T019; T015→T020; T015→T021.

### Parallel Opportunities

- T002, T003 (Setup) in parallel.
- T004, T005, T006, T007, T011 (Foundational, independent files) in parallel.
- T009, T010, T012, T017 (unit tests, once their subject module exists) in parallel with each other and with unrelated Foundational work.
- T021 (webpack config) in parallel with T020 (spawn helper) — both depend only on T015.
- Once Foundational's checkpoint is reached: T022 (US1) and T026 (US2) can start in parallel; T024 depends on T020 only (already satisfied); T028/T029 (US3) depend on T017/T026 respectively.
- T030, T031 (Polish) in parallel; T032-T034 sequential (each reads the result of running things, not just static analysis).

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (Setup) → Phase 2 (Foundational) — this is the bulk of the real engineering work, since US1/US2/US3 all ride the same mechanism.
2. Phase 3 (US1) — the mechanism is provably a drop-in replacement with correct fail-fast behavior. This alone is a demonstrable MVP: "the driver runs out-of-process and nothing breaks."
3. **STOP and VALIDATE**: run T023/T024 for real, confirm both pass, before continuing.

### Incremental Delivery

1. Setup + Foundational → the mechanism exists and boots.
2. US1 → the mechanism is a verified drop-in replacement (MVP).
3. US2 → the mechanism is verified correct against the full conformance bar, not just "doesn't break the smoke test."
4. US3 → the mechanism's error handling is verified precise, not just "doesn't crash."
5. Polish → typecheck/lint/full-regression/quickstart/doc-update close out the feature exactly as 116/117 did.
