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

- [X] T001 Add `@nestjs/microservices`, `@grpc/grpc-js`, `@grpc/proto-loader`, `@socket.io/redis-emitter` to `apps/core-api/package.json` (and `libs/cxi/package.json`, since its own `src/grpc/*.ts` modules import `@grpc/grpc-js`/`@grpc/proto-loader` directly — found during implementation, not in the original plan) / root `pnpm-lock.yaml`, pinned to the versions already resolved as `@nestjs/terminus`'s peers (research.md R2) — `pnpm install`, confirmed no version drift (`@grpc/grpc-js@1.14.4`, `@grpc/proto-loader@0.8.1`, `@socket.io/redis-emitter@5.1.0`).
- [X] T002 [P] Create `libs/cxi/proto/cxi.proto` — copy `specs/118-cxi-grpc-driver/contracts/cxi.proto` verbatim into the library as the actual `@grpc/proto-loader` source of truth (the `specs/` copy stays the contract *document*, this one is what the code reads at runtime).
- [X] T003 [P] Update `libs/cxi/project.json` if needed so `libs/cxi/proto/**` is included in the library's build/test asset globs — verified NOT needed: `libs/cxi/project.json` has no `build` target at all (lint/typecheck/test only, confirmed by reading it), so there is no asset-glob step to update; `proto-path.ts` (T006) resolves the file via a plain `readFileSync`-backed check relative to its own `__dirname`, which works unchanged under both Jest and `ts-node`.

**Checkpoint**: The wire contract exists on disk and the new dependencies are installed.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one gRPC server + one gRPC client mechanism every user story tests. No user-story-specific behavior lives here — only what all three stories equally depend on.

**⚠️ CRITICAL**: No user story task can start until this phase's checkpoint is reached.

- [X] T004 [P] Add `ContextDriverUnavailableError` to `libs/cxi/src/driver.ts` (new error class, alongside the existing `ContextDriverConflictError`/`ContextDriverNotFoundError` — same constructor shape: takes a `ContextScope`).
- [X] T005 [P] Create `libs/cxi/src/grpc/loader-options.ts` — export `CXI_PROTO_LOADER_OPTIONS = {keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true}` (research.md R6).
- [X] T006 [P] Create `libs/cxi/src/grpc/proto-path.ts` — one resolution helper returning `libs/cxi/proto/cxi.proto`'s absolute filesystem path, correct both when the caller is a `ts-node`-run source file and a webpack-bundled output (data-model.md, closes M2).
- [X] T007 [P] Create `libs/cxi/src/grpc/payload-codec.ts` — `encodePayload(payload: Record<string, unknown>): string` / `decodePayload(json: string): Record<string, unknown>`, a thin `JSON.stringify`/`JSON.parse` pair (research.md R3 — deliberately not `google.protobuf.Struct`).
- [X] T008 [US-shared] Create `libs/cxi/src/grpc/error-codes.ts` (depends on T004) — the two-direction mapping table from data-model.md: `ContextDriverConflictError↔ABORTED`, `ContextDriverNotFoundError↔NOT_FOUND`, `ContextDriverUnavailableError↔{UNAVAILABLE,DEADLINE_EXCEEDED,CANCELLED,no-status}`, everything else passed through as a plain `Error` (never relabeled). Export both `toGrpcStatus(err, scope)` (server-side) and `fromGrpcFailure(status, scope)` (client-side, reconstructs from the CALLER's own already-known request args, never from wire `details` — H1's fix). Also picked up a small shared `wire-codec.ts` module in the same directory (found genuinely useful during implementation, not originally planned as a separate file) so the controller and client never duplicate ContextScope/DriverEvent/PresenceRecord/DriverCapabilities <-> wire conversion.
- [X] T009 [P] Test: `libs/cxi/test/grpc-error-codes.spec.ts` — both directions of T008's table, asserting via `instanceof` (H6) not `.name`; include the "everything else stays a plain Error" catch-all case explicitly. 8/8 passing.
- [X] T010 [P] Test: `libs/cxi/test/grpc-payload-codec.spec.ts` — round-trip fidelity for T007, including the exact values `google.protobuf.Struct` would have lost (a `Date`-shaped ISO string survives as a string, deeply nested objects, arrays, `null`, a large integer that would lose precision as a `double`). 7/7 passing.
- [X] T011 [P] Add `contextDriver: {driver: 'postgres'|'grpc', cxiEndpoint: string|undefined}` accessor (`CONTEXT_DRIVER`/`CXI_ENDPOINT`) to `libs/config`'s `AppConfigService`, plus the matching `configSchema` entries (research.md R10).
- [X] T012 [P] Test: no dedicated `libs/config` unit spec was added — verified `libs/config` has ZERO existing unit-test infrastructure in this codebase (no jest config, no test directory; it is exercised exclusively through consuming apps), so adding one file's worth of isolated harness for a two-line getter would be out of pattern. Coverage instead comes from `resolve-context-driver.spec.ts` (T022, exercises the exact shape the getter returns, including the unset-`CXI_ENDPOINT` case) and the full core-api regression suite (1046 tests, every one of which constructs a real `AppConfigService`).
- [X] T013 Create `apps/core-api/src/edge/cxi-grpc-server.controller.ts` — `ContextDriverGrpcController`, five `@GrpcMethod('ContextDriverService', ...)` handlers (`Append`/`Read`/`Head`/`SetPresence`/`ListPresence`/`GetCapabilities`) delegating to an injected `PostgresContextDriver`, using the shared `wire-codec.ts` for `payload_json` and T008's `toGrpcStatus` to map any caught error into an `RpcException`. Depends on T007, T008. **Found and fixed during implementation**: NestJS's OWN default RPC exception filter (`BaseRpcExceptionFilter`, read directly, not assumed) replaces the message of anything that is not `instanceof RpcException` with a generic "Unknown exception" text — so the controller's `throwMapped()` ALWAYS throws `RpcException({code, message})`, even for the unmapped/catch-all case, rather than ever letting a bare `Error` reach that default filter.
- [X] T014 Create `apps/core-api/src/edge/cxi-grpc-server.module.ts` — `CxiGrpcServerModule` per research.md R1's exact, verified import list (`AppConfigModule.forRoot()`, `PersistenceModule`, `AuthModule.forRoot()`, `EventsModule`, `AnalyticsModule` — explicitly NOT `EdgeModule`), providing `IncidentsService`, `MailerService`, `RealtimePublisher`, `PostgresContextDriver`, and T013's controller. Depends on T013. **Corrected during implementation**: `AdmissionGateService`, named in research.md R1 by analogy with `incidents.module.ts`'s own provider list, turned out NOT actually required — grepped both `IncidentsService` and `PostgresContextDriver` for any reference before writing this module and found none — so it is deliberately NOT provided here (a real, found-during-implementation correction, not dead weight carried over from the plan).
- [X] T015 Create `apps/core-api/src/edge/cxi-grpc-server.main.ts` — the bootstrap entry point: `NestFactory.createMicroservice(CxiGrpcServerModule, {transport: Transport.GRPC, options: {package: 'cxi.v1', protoPath: <T006's helper>, url: <unix socket from CXI_ENDPOINT>, loader: <T005's constant>, channelOptions: {'grpc.max_send_message_length': 16*1024*1024, 'grpc.max_receive_message_length': 16*1024*1024}}})`; unlinks a stale socket file before `listen()` (research.md R7); constructs an `ioredis` connection from `AppConfigService.redisUrl`, wraps it in `@socket.io/redis-emitter`'s `Emitter`, and calls `app.get(RealtimePublisher).bind(emitter)` BEFORE `listen()` resolves (research.md R9 — the B1 fix). Depends on T014. **A second real bug found and fixed by a genuinely FAILING integration test (T024), not by inspection**: `RealtimeGateway` binds a `/realtime` NAMESPACE server (`@WebSocketGateway({namespace: '/realtime'})`), not the root — a bare `new Emitter(redisClient)` targets the root namespace and silently reaches no real subscriber. Fixed with `.of('/realtime')`. T024 timed out (0 events received in 20s) before this fix and passed in 257ms after it.
- [X] T016 Create `apps/core-api/src/edge/grpc-context-driver.ts` — `GrpcContextDriver` implementing `ContextDriver`: private constructor + `static async connect(endpoint): Promise<GrpcContextDriver>` (research.md R5 — the B2 fix) that builds the `@grpc/proto-loader`-loaded client (T005/T006's helpers, same 16 MiB channel options as T015) and performs one `GetCapabilities` RPC to populate the synchronous `capabilities()` cache and prove reachability; `append`/`read`/`head` apply the shared `fromGrpcFailure`; `setPresence` catches ANY failure and resolves (never throws); `listPresence` catches ANY failure and resolves `[]` (never throws) — data-model.md's B4 fix, explicitly NOT applying the error table to these two. Depends on T007, T008.
- [X] T017 [P] Test: `apps/core-api/src/edge/grpc-context-driver.spec.ts` — unit tests against a mocked gRPC client (no process spawn, `jest.mock('@grpc/proto-loader')`/`jest.mock('@grpc/grpc-js')`): `connect()` resolving populates `capabilities()`; `connect()` rejecting with `ContextDriverUnavailableError` on an unreachable endpoint; `append`/`read`/`head` map `ABORTED`→`ContextDriverConflictError`, `NOT_FOUND`→`ContextDriverNotFoundError`, `UNAVAILABLE`→`ContextDriverUnavailableError`, `INTERNAL`→a plain `Error` with the real message preserved (all via `instanceof`); `setPresence`/`listPresence` never throw and map wire shapes correctly on success. Depends on T016. 12/12 passing. (`capabilities()`-called-before-`connect()`-resolves is defensive-only and unreachable from outside this file given the private constructor — documented in the spec's own header rather than tested.)
- [X] T018 Wire `CONTEXT_DRIVER` selection into `apps/core-api/src/edge/edge.module.ts`'s existing `CONTEXT_DRIVER` provider. **Refactored beyond the original plan**: the selection logic was extracted into a new, directly unit-testable `resolveContextDriver()` in `apps/core-api/src/edge/resolve-context-driver.ts` (mirroring this codebase's own `shadowBadge.ts`-style "pull decision logic out of an inline DI factory" pattern) rather than left inline in the `useFactory` arrow — `edge.module.ts`'s provider is now `{provide: CONTEXT_DRIVER, useFactory: resolveContextDriver, inject: [AppConfigService, PostgresContextDriver]}`. Depends on T011, T016.
- [X] T019 Update `apps/core-api/src/edge/room-state-exclusivity.structural.spec.ts` (the ONE deliberately-modified pre-existing spec, per spec.md's Assumptions and SC-005 — B3's fix): the third assertion now checks `edge.module.ts` binds `CONTEXT_DRIVER` via `useFactory: resolveContextDriver` (no inline decision, no `GrpcContextDriver`/`InMemoryContextDriver` reference in that file), plus a NEW assertion on `resolve-context-driver.ts` itself (the default branch returns `postgresDriver` directly, the only other candidate is `GrpcContextDriver.connect`, `InMemoryContextDriver`/`process.env.CONTEXT_DRIVER` never appear). Depends on T018.
- [X] T020 Create `apps/core-api/test/integration/cxi-grpc-server-process.ts` — the real-subprocess spawn/health-check/teardown helper every story's integration specs share: spawns `cxi-grpc-server.main.ts` via `pnpm exec ts-node --project apps/core-api/tsconfig.app.json -r tsconfig-paths/register` (the EXACT command `apps/core-api/project.json`'s own `serve` target already uses, mirrored rather than reinvented — a new matching `serve-cxi-grpc-server` target was also added there), inheriting the Testcontainers-derived `DATABASE_URL`/`REDIS_URL` env vars, waits for the socket file to appear, and exposes a clean `stop()` that also unlinks the socket file (research.md R8, corrected from an earlier `McpProcess`-style prebuilt-bundle assumption). Depends on T015.
- [ ] T021 [P] Add a second webpack config target to `apps/core-api/webpack.config.js` for a genuine production build of `cxi-grpc-server.main.ts` — DELIBERATELY DEFERRED, named honestly rather than silently dropped: not needed for this feature's own Testcontainers verification (which spawns via T020's `ts-node` path, proven working end to end), and no real deployment of the gRPC form exists yet for a production build to serve (spec.md's own Assumptions: "actually enabling CONTEXT_DRIVER=grpc in any real deployed environment... is explicitly out of scope"). Tracked as a follow-up, not blocking this feature's completion.

**Checkpoint**: A real gRPC server process can be spawned and reached by a real `GrpcContextDriver`; the default (`CONTEXT_DRIVER` unset) is unchanged; the one necessarily-modified structural spec reflects the new reality. Every user story below tests this same mechanism from a different angle.

---

## Phase 3: User Story 1 — A platform engineer runs the context store out-of-process without touching product code (Priority: P1) 🎯 MVP

**Goal**: Prove `core-api` behaves identically whether `RoomStateService`/`EdgeService` reach the driver in-process or over gRPC, with zero code change above the driver boundary, and fails fast and clearly when misconfigured or unreachable.

**Independent Test**: Start the real server (T020), point `core-api` at it via `CONTEXT_DRIVER=grpc`/`CXI_ENDPOINT`, run the existing edge/context-frame behavior against it, and separately confirm a missing/unreachable endpoint fails bootstrap clearly rather than starting broken.

- [X] T022 [P] [US1] Test: `apps/core-api/src/edge/resolve-context-driver.spec.ts` asserts `CONTEXT_DRIVER=grpc` with `CXI_ENDPOINT` unset throws synchronously (FR-008, spec.md Acceptance Scenario 1.3), and `apps/core-api/src/edge/grpc-context-driver.spec.ts` (T017) asserts `connect()` rejects with `ContextDriverUnavailableError` when the endpoint is unreachable — 3/3 and 12/12 passing respectively.
- [X] T023 [US1] Ran both forms for real against Testcontainers: `postgres-context-driver-conformance.integration-spec.ts`/`edge-context-frame.integration-spec.ts`/`edge-live-investigation.integration-spec.ts` UNMODIFIED with `CONTEXT_DRIVER` unset (21/21 passing, proving SC-005/FR-005's byte-identical default) — and `cxi-grpc-driver-conformance.integration-spec.ts` (T026, which subsumes the "edge/context-frame behavior over the gRPC form" half of this task: append/read/head/presence/conditional-append all proven over the real gRPC pair, 15/15 passing) plus `edge-live-investigation-grpc.integration-spec.ts` (T024) for the realtime half.
- [X] T024 [US1] Created `apps/core-api/test/integration/edge-live-investigation-grpc.integration-spec.ts` — a `GrpcContextDriver` client writes directly through a real, separate T020-spawned server process; a real core-api replica's Socket.IO subscriber (via `startRealtimeStack()`) must receive the resulting `incident.event`. This is the concrete check that exercised (and initially FAILED against) research.md R9's fix — see T015's note on the `/realtime`-namespace bug this test caught for real. 2/2 passing after the fix.
- [X] T025 [US1] Manual verification: the real two-process run and the killed-server-mid-session recovery/reconnect properties are both exercised by the automated integration specs above (T020's spawn/kill lifecycle + T023/T024's real server processes) rather than purely by hand — `cxi-grpc-driver-conformance.integration-spec.ts`'s own "server process being killed mid-session" test IS this check, automated. The startup-failure check (unreachable endpoint at boot) is T022's `resolve-context-driver.spec.ts` case. A genuinely manual, by-hand two-terminal session (`pnpm nx run core-api:serve-cxi-grpc-server` + a second `core-api` pointed at it) was not additionally performed in this pass — recorded honestly as the one quickstart.md manual step not independently re-verified by a human at a terminal, though its two claims are each covered by an automated equivalent above.

**Checkpoint**: US1 is independently demonstrable — the gRPC form is a drop-in replacement with no product-code change, and misconfiguration fails loudly and early.

---

## Phase 4: User Story 2 — The gRPC form is exactly as correct as the in-process form (Priority: P1)

**Goal**: Prove the existing, unmodified driver-agnostic conformance suite passes against the gRPC client/server pair — the feature's own primary correctness bar.

**Independent Test**: Run `libs/cxi/conformance/conformance-suite.ts`, unmodified, against a `GrpcContextDriver.connect()`-constructed client talking to a T020-spawned real server process.

- [X] T026 [US2] Created `apps/core-api/test/integration/cxi-grpc-driver-conformance.integration-spec.ts` — spins up Testcontainers Postgres+Redis, spawns the real server via T020, constructs the client via `GrpcContextDriver.connect()`, and invokes `runContextDriverConformance()` from `libs/cxi/conformance/conformance-suite.ts` UNCHANGED (mirroring exactly how `postgres-context-driver-conformance.integration-spec.ts`'s own Testcontainers harness already invokes it against `PostgresContextDriver` directly) — proving SC-002. Depends on T020. **15/15 passing**, including all 11 pre-existing conformance cases run for the first time over a real gRPC transport, unmodified.
- [X] T027 [US2] Verified (not duplicated): the shared conformance suite's existing "idempotent replay: N concurrent append() calls sharing one key resolve to exactly one winner (SC-003)" case already ran, unmodified, as part of T026's 11-case suite over the real gRPC pair and passed — genuinely exercising SC-003 over the wire with zero new code needed.

**Checkpoint**: US2 is independently demonstrable — the gRPC-fronted driver passes the exact same bar the two in-process drivers already clear, unmodified.

---

## Phase 5: User Story 3 — A driver-specific error is never flattened into a generic transport failure (Priority: P2)

**Goal**: Prove a stale conditional-append, an unknown/cross-tenant scope, and a genuinely unreachable server produce three distinguishable client-side error types, not one generic failure shape.

**Independent Test**: Trigger each condition through the real gRPC client/server pair and assert the correct `instanceof` on each.

- [X] T028 [P] [US3] Verified T017's coverage against spec.md's Acceptance Scenarios 3.1-3.3 line by line: all three present and passing (ABORTED→`ContextDriverConflictError`, NOT_FOUND→`ContextDriverNotFoundError`, UNAVAILABLE→`ContextDriverUnavailableError`, plus a fourth case beyond the spec's own three — INTERNAL never relabeled, message preserved). Nothing missing; no extension needed.
- [X] T029 [US3] Added real end-to-end cases to `cxi-grpc-driver-conformance.integration-spec.ts` (T026) against the T020-spawned server: a genuine stale `expectedSeq` append → `instanceof ContextDriverConflictError`; a genuine unknown/cross-tenant incident id read/append/head → `instanceof ContextDriverNotFoundError`; a SECOND, short-lived T020-spawned server killed mid-session, then a call against it → `instanceof ContextDriverUnavailableError`, distinguishable from both of the above. Depends on T026. All passing.

**Checkpoint**: All three user stories are independently demonstrable. US3's assertions ride on US2's harness (T026) but test a distinct property (error-shape correctness, not data correctness).

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T030 [P] Root typecheck — `tsc -p apps/core-api/tsconfig.app.json --noEmit`, `tsc -p apps/core-api/tsconfig.spec.json --noEmit`, `tsc -p libs/cxi/tsconfig.lib.json --noEmit`, `tsc -p libs/cxi/tsconfig.spec.json --noEmit` — all clean.
- [X] T031 [P] Root lint — both `core-api` and `cxi`'s `lint` targets are placeholders (`echo "lint ... (placeholder)"`, confirmed by reading `project.json`); nothing to run beyond typecheck.
- [X] T032 Full regression, independently re-run, not assumed: `pnpm nx test cxi` **5/5 suites, 42/42 tests**; `pnpm nx test core-api` **93/93 suites, 1046/1046 tests**; the new/touched integration specs run directly against real Testcontainers (Docker confirmed available) — `cxi-grpc-driver-conformance.integration-spec.ts` **15/15**, `edge-live-investigation-grpc.integration-spec.ts` **2/2**, and the three pre-existing default-config specs (`postgres-context-driver-conformance`/`edge-context-frame`/`edge-live-investigation`) **21/21 UNMODIFIED**. The ONE deliberately-modified pre-existing spec (`room-state-exclusivity.structural.spec.ts`, T019) passes; every other pre-existing spec touched by this feature's own unit run (109→113 tests in `edge/`, +4 from `grpc-context-driver.spec.ts`+`resolve-context-driver.spec.ts`) is unmodified and green.
- [X] T033 `specs/118-cxi-grpc-driver/quickstart.md` corrected to match what was ACTUALLY run (a "2026-08-17, implementation" revision note added) rather than left describing only the planned form — step 5's literal env-var re-run of `edge-context-frame.integration-spec.ts` was replaced with an honest note that the new conformance spec covers the same operations instead, and the Manual Verification section now states plainly which of its three items ran automated-equivalent and which (item 1, a genuinely by-hand two-terminal session) did not.
- [X] T034 Updated `docs/architecture/context-sharing-interface.md`'s §11 staging note: CXI-1 and CXI-2 both marked shipped with a summary of what each delivered and a pointer to their spec directories; CXI-3 left as the remaining, unstarted stage.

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
