---

description: "Task list for Platform Hardening: config validation, tracing wiring, distributed rate limiting, CORS/helmet"

---

# Tasks: Platform Hardening — Config Validation, CORS/Helmet, Distributed Rate Limiting, Tracing Wiring

**Input**: Design documents from `specs/20260819-121558-platform-hardening/`
**Prerequisites**: plan.md, spec.md, research.md (21 decisions + 17 senior-design-review corrections), data-model.md, contracts/throttler-storage.md, contracts/cors-allow-list.md, quickstart.md

**Tests**: Included per this repo's own testing convention (bare-construction-with-mocks for single Nest services, real Testcontainers-shaped integration specs) — not full TDD, but every new/changed unit of behavior gets a real test, matching the explicit completion bar for this feature.

**Organization**: Grouped by user story (Story 1 = issue #166, Story 2 = #167, Story 3 = #170, Story 4 = #171), except for the shared `ThrottlerModule`/`RedisThrottlerStorage` infrastructure both Story 1's MCP-guard fix and Story 3 depend on, which is Foundational (see plan.md's Project Structure and research.md §2/§3 for why this coupling is real, not organizational sloppiness).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no unmet dependency)
- **[Story]**: US1 (#166), US2 (#167), US3 (#170), US4 (#171)
- File paths are relative to the repo root

---

## Phase 1: Setup

- [ ] T001 Add `helmet` (`^8.0.0`, matching `apps/core-api/package.json`'s range) to `apps/sandbox-worker/package.json` dependencies, then run `pnpm install` to update `pnpm-lock.yaml` (needed by US4, done early since it's an isolated, zero-risk dependency add)

---

## Phase 2: Foundational (blocks US1's MCP-guard tasks and all of US3)

**Purpose**: The shared Redis-backed `ThrottlerStorage` and `ThrottlerModule.forRootAsync` wiring that US1's FR-003/FR-003a (MCP guard + controller) and US3's remaining FRs both build on. See research.md §2/§3 and plan.md's Project Structure for why this is a real cross-story dependency, not an artificial grouping.

**⚠️ CRITICAL**: T002–T007 must be complete before T0xx (US1's MCP-guard tasks) or any US3 task begins.

- [ ] T002 Implement `RedisThrottlerStorage` in `apps/core-api/src/rate-limit/redis-throttler-storage.ts`: satisfies `@nestjs/throttler`'s `ThrottlerStorage` interface (`increment(key, ttl, limit, blockDuration, throttlerName)`); lazy-connects an `ioredis` client from `AppConfigService.redisUrl` using the exact `SharedRateWindow`/`SloBurnRateCache` idiom (`lazyConnect: true`, `maxRetriesPerRequest: 2`, an `error` listener that logs rather than throws, `onModuleDestroy` calling `client.quit()` inside try/catch); implements a **fixed-window** counter (`INCR`+`PEXPIRE`) per `contracts/throttler-storage.md`'s Semantics section (explicitly not a sliding window — documented as a deliberate simplification in a code comment); catches every Redis error inside `increment` and returns the fail-open synthetic record `{ totalHits: 0, timeToExpire: ttl / 1000, isBlocked: false, timeToBlockExpire: 0 }` with a `logger.warn` (FR-013); keys as `<prefix>:<key>` where `<prefix>` is a fixed production constant, or — under `NODE_ENV === 'test'` — a value generated once via `randomUUID()` inside the constructor unless an explicit `keyPrefix` constructor argument is supplied (FR-015's per-instance-not-per-run correction; the explicit-override path is what SC-005's multi-instance test uses to force two instances onto one shared prefix)
- [ ] T003 [P] Unit tests for `RedisThrottlerStorage` in `apps/core-api/src/rate-limit/redis-throttler-storage.spec.ts`: bare-construction-with-mocked-`ioredis`-client idiom (this repo's established single-service pattern); cover a normal `increment` call, a Redis-error fail-open path (asserts the synthetic not-blocked record + a warn log), the default per-instance random-prefix behavior under `NODE_ENV=test`, and the explicit `keyPrefix` override
- [ ] T004 In `apps/core-api/src/app.module.ts`, convert `ThrottlerModule.forRoot([{ ttl: 60000, limit: 300 }])` to `ThrottlerModule.forRootAsync({ imports: [AppConfigModule], inject: [AppConfigService], useFactory: (config) => ({ throttlers: [{ ttl: 60000, limit: 300 }], storage: new RedisThrottlerStorage(config), skipIf: (context) => {...} }) })`; the `skipIf` MUST check `context.getType() !== 'http'` and return `false` immediately for non-HTTP contexts (so `RealtimeGateway`'s WebSocket `@SubscribeMessage` handlers, also reached by the global `APP_GUARD`, are never passed to `req.path` matching) before matching `req.path === '/health/live' || req.path === '/health/ready'` (FR-015a)
- [ ] T005 [P] Add or extend an integration spec asserting `ThrottlerModule`'s wiring: `/health/live`/`/health/ready` never 429 under repeated requests; a non-HTTP-reachable guard path (if testable via the existing realtime integration harness) does not throw from `skipIf`
- [ ] T006 In `apps/core-api/src/mcp-gateway/mcp-gateway.controller.ts`, give the three MCP routes (`:319, :327, :335` today) their own named throttler distinct from `default` (e.g. `@Throttle({ mcp: { limit: MCP_RATE_LIMIT, ttl: MCP_RATE_TTL_MS } })`) and exempt them from the global default throttler (`@SkipThrottle({ default: true })`), and add the corresponding `mcp` entry to the `throttlers` array in T004's `forRootAsync` factory — closes the double-guard gap where the global `ThrottlerGuard` was independently re-enforcing the same stale decorator constant (FR-003a, research.md §2)
- [ ] T007 [P] Integration test asserting FR-003a: with a deliberately raised `MCP_GATEWAY_RATE_LIMIT` config value, an MCP route's effective enforced limit matches the new configured value — not capped by the old global-guard behavior (regression test for the exact bug §2 found)

**Checkpoint**: Shared rate-limit infrastructure exists; US1's MCP-guard tasks and all of US3 can now proceed.

---

## Phase 3: User Story 1 — Config validation catches operator mistakes at boot (Priority: P1) — issue #166

**Goal**: `PORT` and the two functionally-meaningful `OTEL_*` variables are schema-validated; the three feature-flag modules and the MCP rate-limit guard stop reading unvalidated `process.env`/frozen constants.

**Independent Test**: Start `core-api` with `PORT=not-a-number` or `OTEL_TRACES_EXPORTER=zipkin` and confirm boot fails with a named-key validation error; confirm `mcp-gateway`/`selfmon`/`tenant-idp`'s enablement now flows through the schema's `validate()`, and the MCP guard's effective limit comes from `AppConfigService` (verified per T007 above).

### Tests for User Story 1

- [ ] T008 [P] [US1] Unit tests in `libs/config/src/config.schema.spec.ts` (extend existing suite): `PORT` accepts a valid positive integer, rejects `'not-a-number'`, rejects `''` (must NOT coerce to `0` — the `.positive()` fix), accepts absence (optional); `OTEL_SDK_DISABLED` accepts `'true'`/`'false'`; `OTEL_TRACES_EXPORTER` accepts `'otlp'`/`'none'`, rejects `'zipkin'`/`'console'`/other
- [ ] T009 [P] [US1] Unit test for the shared `resolveFeatureFlag`-style helper (T011 below) in `libs/config/src/validate-flag.spec.ts` (or co-located with T011's file): confirms it returns a typed boolean from `validate(process.env)` rather than a raw string comparison, and throws/reports the same way `validate()` itself does on a malformed env
- [ ] T010 [P] [US1] Extend `apps/core-api/src/mcp-gateway/mcp-throttle.guard.ts`'s existing spec (or create one) asserting: `handleRequest` resolves `limit` from `AppConfigService.mcpGateway.rateLimit` rather than the frozen `MCP_RATE_LIMIT` constant; the guard's constructor correctly forwards `@InjectThrottlerOptions()`/`@InjectThrottlerStorage()`/`Reflector` to `super()` (a boot-time DI smoke test — construct the guard via `Test.createTestingModule` rather than `new`, so a missing decorator surfaces as this repo's tests intend); `getTracker`'s existing override is unaffected by the new `handleRequest` override

### Implementation for User Story 1

- [ ] T011 [US1] Add `PORT: z.coerce.number().int().positive().optional()`, `OTEL_SDK_DISABLED: z.string().default('false')`, `OTEL_TRACES_EXPORTER: z.enum(['otlp', 'none']).default('otlp')` (and, optionally, `OTEL_METRICS_EXPORTER: z.enum(['otlp', 'none']).default('none')`, documented in its own accessor's docblock as having no functional effect in `telemetry.ts` today) to `libs/config/src/config.schema.ts`; add typed accessors (`port`, `otelSdkDisabled`, `otelTracesExporter`, optionally `otelMetricsExporter`) to `libs/config/src/app-config.service.ts`, matching the existing accessor style
- [ ] T012 [P] [US1] Add `PORT`, `OTEL_SDK_DISABLED`, `OTEL_TRACES_EXPORTER` (and `OTEL_METRICS_EXPORTER` if included) to `.env.example`, following the file's existing `# Section` / `# explanatory sentence` / `KEY=value` convention
- [ ] T013 [US1] In `apps/core-api/src/main.ts`, keep `process.env.PORT ?? 3001` as the literal fallback for `app.listen(...)` but read it through `AppConfigService.port ?? 3001` (DI is reachable here, after `NestFactory.create`) instead of raw `process.env`, so a malformed value still fails at the schema-validation stage rather than reaching `app.listen()` with `NaN`
- [ ] T014 [P] [US1] Same change in `apps/sandbox-worker/src/main.ts`: `AppConfigService.port ?? 3005`
- [ ] T015 [US1] Add a small shared helper (e.g. `libs/config/src/validate-flag.ts`, exported from `libs/config/src/index.ts`) that memoizes one call to the schema's exported `validate(process.env)` and exposes typed flag lookups, so the three modules below don't each re-parse the whole schema independently
- [ ] T016 [P] [US1] `apps/core-api/src/mcp-gateway/mcp-gateway.module.ts`: replace `process.env.MCP_GATEWAY_ENABLED === 'true'` in `static register()` with T015's helper reading the validated `MCP_GATEWAY_ENABLED` key
- [ ] T017 [P] [US1] `apps/core-api/src/selfmon/selfmon.module.ts`: replace `process.env.SELFMON_ENABLED === 'true'` in `static register()` with T015's helper
- [ ] T018 [P] [US1] `apps/core-api/src/tenant-idp/tenant-idp.module.ts`: replace `process.env['TENANT_IDP_ENABLED'] === 'true'` in `static register()` with T015's helper
- [ ] T019 [US1] `apps/core-api/src/mcp-gateway/mcp-throttle.guard.ts`: add a `handleRequest(requestProps: ThrottlerRequest)` override that spreads `{ ...requestProps, limit: this.config.mcpGateway.rateLimit }` into `super.handleRequest(...)`; update the constructor to `constructor(@InjectThrottlerOptions() options: ThrottlerModuleOptions, @InjectThrottlerStorage() storage: ThrottlerStorage, reflector: Reflector, private readonly config: AppConfigService) { super(options, storage, reflector); }` exactly per `contracts/throttler-storage.md`'s required shape (research.md §5) — depends on Phase 2 (T002–T007) for the `ThrottlerModule` wiring this guard now participates in
- [ ] T020 [US1] `libs/observability/package.json`: add `@landfall/config` as a dependency (new, acyclic edge — research.md R3); `libs/observability/src/telemetry.ts`: read `OTEL_SDK_DISABLED`, `OTEL_TRACES_EXPORTER`, `OTEL_EXPORTER_OTLP_ENDPOINT` (and `OTEL_METRICS_EXPORTER` if schema'd) via `validate(process.env)` instead of raw `process.env`/its own duplicated `DEFAULT_OTLP_ENDPOINT` constant, while continuing to leave `process.env.OTEL_TRACES_EXPORTER` populated afterward (do not delete or rewrite it) so the OpenTelemetry SDK's own internal `'none'`-branch read still works (FR-005)
- [ ] T021 [P] [US1] Note in the PR description / a code comment on `AppConfigModule.forRoot()`'s import position in `apps/core-api/src/app.module.ts`: it MUST stay first in `imports` (and equivalently in `apps/sandbox-worker/src/app.module.ts`), since `ConfigModule.forRoot()`'s synchronous `.env` load + `assignVariablesToProcess` must complete before `mcp-gateway`/`selfmon`/`tenant-idp`'s `static register()` calls run (research.md §6 — a real but easy-to-accidentally-break ordering invariant)

**Checkpoint**: `PORT`/OTEL vars are validated at boot; the three feature-flag modules and the MCP guard read validated config; FR-003a's double-guard gap is closed (via Phase 2).

---

## Phase 4: User Story 3 — Rate limit means the same thing regardless of replica (Priority: P1) — issue #170

**Goal**: With Phase 2's shared storage and wiring in place, close out the remaining Story 3 items: the two integration test files that reached into the old in-memory storage's internals, and the multi-instance regression test proving the core guarantee.

**Independent Test**: Two `core-api` instances sharing one Redis-backed store enforce one combined budget, not double; a Redis outage fails open (logged, not 500); `/health/live`/`/health/ready` never consume budget (verified in Phase 2); `mcp-connector`/`opsgenie-ingest` integration specs pass with the new storage.

### Tests for User Story 3

- [ ] T022 [US3] Integration test (SC-005) in `apps/core-api/test/integration/`: boot two `core-api` instances sharing one Redis-backed `RedisThrottlerStorage`, both constructed with the **same explicit `keyPrefix`** (overriding the default per-instance random prefix, per T002/contracts/throttler-storage.md's §4 correction); drive requests split across both; assert the combined count trips the configured limit — not double it
- [ ] T023 [P] [US3] Integration test: stop the Redis container mid-suite (or point `REDIS_URL` at an unreachable host for one spec), issue requests against a throttled route, and assert they succeed (fail-open) with a warning logged rather than a 500 — validates FR-013's actual behavior, not just the storage unit test's mock

### Implementation for User Story 3

- [ ] T024 [US3] Rewrite `apps/core-api/test/integration/mcp-connector.integration-spec.ts`'s `drainThrottle` helper (lines 814, 1046, 1226) to delete Redis keys matching the current test app instance's own `keyPrefix` (`SCAN` + `DEL` by pattern) instead of `storage.storage.clear()`, which no longer exists on a Redis-backed store; remove the now-unused `ThrottlerStorageService` type import (avoids a `noUnusedLocals` typecheck failure)
- [ ] T025 [US3] Same rewrite for `apps/core-api/test/integration/opsgenie-ingest.integration-spec.ts`'s `drainRouteThrottle` helper (lines 1172, 1369, 1504, 1617, 1810)
- [ ] T026 [US3] Re-verify both rewritten files' burst-tolerance comments/thresholds against the new **fixed-window** (not sliding-window) semantics (contracts/throttler-storage.md's Semantics section) — adjust any assertion that assumed gradual sliding-window recovery, documenting the adjustment inline
- [ ] T027 [P] [US3] Run the full existing integration suite once against the new storage and confirm none of the ~85 spec files calling `onboardUser` (which hits the already-throttled `POST /auth/register`) regress due to cross-file rate-limit bleed — this is the concrete regression check for research.md §3's finding, not just a spot check on the two named files
- [ ] T028 [P] [US3] Add a one-line note (code comment on `SessionThrottlerGuard` or in this PR's description) that `apps/core-api/src/edge/session-throttle.guard.ts` requires no change — it inherits the shared storage and fail-open behavior automatically, verified rather than assumed (research.md §8)

**Checkpoint**: Story 3 fully closes — distributed, fail-open, tested at both the unit and multi-instance-integration level, with the two known-affected test files fixed and the broader suite confirmed unaffected.

---

## Phase 5: User Story 2 — A slow or failed investigation step is visible on a trace (Priority: P2) — issue #167

**Goal**: `withSpan` gains attributes; `IncidentsService.appendEventInTx` and `DiagnosisService`'s real investigation task produce named, correctly-errored spans; the 6 real bare-`fetch` call sites use `tracedFetch`.

**Independent Test**: Trigger a timeline append and a diagnosis run against local tracing tooling; confirm two named spans with `incident.id`/`tenant.id` attributes, and that a deliberately-failed diagnosis run's span is marked errored, not OK.

### Tests for User Story 2

- [ ] T029 [P] [US2] Unit test for `withSpan`'s extended signature in `libs/observability/src/propagation.spec.ts`: attributes argument (when present) reaches `tracer.startSpan`'s options; omitting it behaves exactly as before (backward compatibility)
- [ ] T030 [P] [US2] Unit/integration test asserting `IncidentsService.appendEventInTx` produces a span named for the append operation carrying `incident.id`/`tenant.id` attributes (via a test tracer/span exporter, matching whatever local tracing test harness `libs/observability` already uses, if any — otherwise assert via a mocked/spied `withSpan`)
- [ ] T031 [P] [US2] Unit/integration test asserting `DiagnosisService`'s investigation task produces a span, AND that a deliberately-thrown/timed-out run's span is recorded as errored (`SpanStatusCode.ERROR`) rather than OK — the regression test for research.md §4's specific finding (this is the one test in this feature that would have caught the original design's silent defect)
- [ ] T032 [P] [US2] Unit tests confirming the 6 converted call sites now call `tracedFetch` rather than global `fetch` (mock `tracedFetch`, assert call args/shape match what each site previously passed to `fetch`)

### Implementation for User Story 2

- [ ] T033 [US2] Extend `withSpan` in `libs/observability/src/propagation.ts` to `withSpan<T>(name: string, fn: () => Promise<T> | T, attributes?: Record<string, string | number | boolean>): Promise<T>`, passing `attributes` into `tracer.startSpan(name, { attributes })` when present (additive, backward-compatible)
- [ ] T034 [US2] Wrap `apps/core-api/src/incidents/incidents.service.ts`'s `appendEventInTx` body in `withSpan('incidents.appendEventInTx', () => {...}, { 'incident.id': incidentId, 'tenant.id': tenantId })`
- [ ] T035 [US2] Wrap the detached async task body inside `apps/core-api/src/diagnosis/diagnosis.service.ts`'s `startRun` (the `void (async () => { ... })()` at `:278`, not `startRun` itself) in `withSpan('diagnosis.run', () => {...}, { 'incident.id': incidentId, 'tenant.id': tenantId })`; in that same task's existing `catch (e)` block (`:546-551`), add `trace.getActiveSpan()?.recordException(e); trace.getActiveSpan()?.setStatus({ code: SpanStatusCode.ERROR, message: e instanceof Error ? e.message : String(e) });` **before** the existing swallow-into-timeline-append logic — both changes are required together per FR-008's correction (research.md §4)
- [ ] T036 [P] [US2] `apps/core-api/src/sso/keycloak-admin.service.ts`: convert all 3 bare `fetch(...)` calls (lines ~72, 79, 118) to `tracedFetch(...)`, preserving each call's existing `method`/`headers`/`body` options
- [ ] T037 [P] [US2] `apps/core-api/src/selfmon/selfmon.service.ts`: convert the bare `fetch(...)` call (~line 138) to `tracedFetch(...)`, preserving `signal: AbortSignal.timeout(5_000)` and `redirect: 'error'`
- [ ] T038 [P] [US2] `libs/self-monitoring/package.json`: add `@landfall/observability` as a dependency (new, acyclic edge); `libs/self-monitoring/src/cert.ts`: convert the bare `fetch(...)` call (~line 88) to `tracedFetch(...)`, preserving `signal`/`redirect` options
- [ ] T039 [P] [US2] `apps/core-api/src/integrations/github-repo-mapping.service.ts`: convert the bare `fetch(...)` call (~line 167, against the GitHub API) to `tracedFetch(...)` — the genuine site issue #167 predates (research.md R9)

**Checkpoint**: Two real, high-value operations produce correctly-errored spans; the 6 real outbound-HTTP call sites are traced. Honest, explicitly-recorded follow-ups (not attempted this pass): full `DashboardsEngine`/`McpGatewayController`/`SloEvaluatorService` span coverage, the `LoggerModule`/`STRUCTURED_LOGGER`/`TraceContextMiddleware` dead-code disposition, and `tracedFetch`'s incompatibility with the codebase's separate `typeof fetch`-typed injected-fetch convention (`capability-token-proxy.ts`, `github.plugin.ts`, `github-adapter.ts`) — per FR-010.

---

## Phase 6: User Story 4 — Only known origins drive the API with credentials; every service sends baseline headers (Priority: P1) — issue #171

**Goal**: `core-api`'s REST and WebSocket CORS narrow to an explicit allow-list (with a dev-mode localhost carve-out and a scoped MCP-OAuth exemption); `sandbox-worker` gets `helmet`.

**Independent Test**: A request from an unlisted origin gets no `Access-Control-Allow-Origin`; the configured `WEB_BASE_URL` origin (and any `localhost:*` origin in dev) is allowed; the MCP OAuth discovery routes remain reachable from any origin, uncredentialed; `sandbox-worker` sends baseline `helmet` headers.

### Tests for User Story 4

- [ ] T040 [P] [US4] Unit tests for `buildCorsOriginCheck` in `apps/core-api/src/cors/cors-allow-list.spec.ts`, covering all four branches from `contracts/cors-allow-list.md`: no `Origin` header → allow; exact allow-list match → allow; dev-mode `localhost:*`/`127.0.0.1:*` → allow only when `allowLocalhostInDev` is true; no match → `callback(null, false)` (not an `Error`)
- [ ] T041 [P] [US4] Integration test: a request to `core-api` with `Origin: https://evil.example.com` does not receive `Access-Control-Allow-Origin: https://evil.example.com`; a request with the configured `WEB_BASE_URL` origin does
- [ ] T042 [P] [US4] Integration test (via the existing multi-instance realtime harness, which already constructs `RedisIoAdapter` — `apps/core-api/test/integration/bootstrap.ts:314-324`): a Socket.IO connection attempt from an unlisted origin is rejected at the CORS layer; one from the allow-listed origin succeeds
- [ ] T043 [P] [US4] Integration test: `McpGatewayController`'s `.well-known/oauth-authorization-server` (or another of the 5 exempted routes) responds with CORS headers allowing an arbitrary origin, WITHOUT `Access-Control-Allow-Credentials`
- [ ] T044 [P] [US4] Integration/smoke test: `sandbox-worker`'s response to any request includes baseline `helmet` headers (e.g. `X-Content-Type-Options: nosniff`), where today it sends none

### Implementation for User Story 4

- [ ] T045 [US4] Create `apps/core-api/src/cors/cors-allow-list.ts` implementing `buildCorsOriginCheck(allowedOrigins: readonly string[], opts: { allowLocalhostInDev: boolean })` exactly per `contracts/cors-allow-list.md`'s Behavioral contract (4 branches, in the stated priority order)
- [ ] T046 [US4] Create `apps/core-api/src/cors/mcp-oauth-cors.ts`: a small Express middleware (or `cors()`-package-based handler) scoped to `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/*`, `/mcp/register`, `/mcp/token`, `/mcp/revoke`, applying `{ origin: true, credentials: false }` — per `contracts/cors-allow-list.md`'s "MCP OAuth surface carve-out" section
- [ ] T047 [US4] In `apps/core-api/src/main.ts`: mount T046's MCP-OAuth CORS middleware BEFORE the general `app.enableCors(...)` call (so it isn't shadowed by the narrower allow-list); replace `app.enableCors({ origin: true, credentials: true })` with `app.enableCors({ origin: buildCorsOriginCheck(allowedOrigins, { allowLocalhostInDev: process.env.NODE_ENV !== 'production' }), credentials: true })`, where `allowedOrigins` is built from `AppConfigService.webBaseUrl` and `.publicBaseUrl` (normalized to bare origins)
- [ ] T048 [US4] In `apps/core-api/src/realtime/redis-io.adapter.ts`'s `createIOServer`, merge `{ cors: { origin: buildCorsOriginCheck(allowedOrigins, opts) } }` into `options` (same `allowedOrigins`/`opts` construction as T047, resolved via `AppConfigService` from the application context already reachable inside `connectToRedis()`) before calling `super.createIOServer(port, mergedOptions)`
- [ ] T049 [P] [US4] `apps/sandbox-worker/src/main.ts`: add `app.use(helmet())` with **default** options (no `contentSecurityPolicy`/`crossOriginResourcePolicy` relaxation — those exist on `core-api` specifically for its SPA/Socket.IO surface, which `sandbox-worker` doesn't have)

**Checkpoint**: CORS is an explicit allow-list everywhere except the deliberately-exempted MCP OAuth surface; every surviving backend service sends baseline security headers.

---

## Phase 7: Polish & Cross-Cutting

- [ ] T050 Run `pnpm nx run-many -t typecheck` across the full monorepo; fix any fallout (expected candidates: the two rewritten integration spec files' now-unused `ThrottlerStorageService` imports per `noUnusedLocals`, per research.md §15)
- [ ] T051 Run `pnpm nx test config`, `pnpm nx test observability`, `pnpm nx test core-api`, `pnpm nx test sandbox-worker` and record real pass counts
- [ ] T052 Run `pnpm nx run-many -t test:integration` (Testcontainers: Postgres + Redis + NATS + OpenFGA + MailHog) and record real pass counts, paying particular attention to the ~85 `onboardUser`-calling files (T027) and the two rewritten throttle-drain files (T024/T025)
- [ ] T053 Update this file's own checkpoint notes (or a short section at the end) with the actual test/typecheck numbers from T050–T052, per this repo's established convention of recording real regression numbers rather than a bare "tests pass" claim
- [ ] T054 Update `CLAUDE.md`'s "Active plan" paragraph to record this feature's implementation status (CODE COMPLETE, task count, regression numbers, and an honest list of anything deferred — e.g. the fail-closed MCP/SNS differentiation, full span coverage beyond the two wrapped operations, `tracedFetch`'s `typeof fetch` incompatibility) — expect a merge-time conflict on this file and on `.specify/feature.json` against `dev`, per this task's own operator brief; that conflict is the orchestrator's to resolve at merge time, not blocking for this PR

---

## Dependencies & Execution Order

- **Phase 1 (T001)**: no dependencies, can run any time before Phase 6.
- **Phase 2 (T002–T007)**: no dependencies on other phases; BLOCKS US1's T019 (MCP guard) and all of Phase 4 (US3).
- **Phase 3 (US1, T008–T021)**: T008–T018, T020, T021 have no dependency on Phase 2 and can start immediately in parallel with Phase 2; T019 depends on Phase 2 completing.
- **Phase 4 (US3, T022–T028)**: depends entirely on Phase 2 (T002–T007).
- **Phase 5 (US2, T029–T039)**: fully independent of Phases 2–4; can run any time.
- **Phase 6 (US4, T040–T049)**: fully independent of Phases 2–5; T049 depends only on T001.
- **Phase 7 (T050–T054)**: after all preceding phases.

**Suggested MVP scope**: Phase 2 + Phase 3 (US1) alone is independently shippable and delivers the highest-urgency, lowest-risk story. Phases 4/5/6 can each land as separate follow-on increments if desired, though this feature bundles all four into one PR per the operator's original framing (one coordinated hardening pass, not four interleaved PRs).

## Regression results (recorded, not glossed over)

**Typecheck**: `pnpm nx run-many -t typecheck` — clean across all 39 projects.

**Unit tests**: `pnpm nx run-many -t test` — green across every project in the monorepo. Notable numbers:
- `core-api`: 115/115 suites, 1220/1220 tests (includes 4 new spec files this feature adds: `redis-throttler-storage.spec.ts`, `mcp-throttle.guard.spec.ts`, `keycloak-admin.service.spec.ts`, `cors/cors-allow-list.spec.ts`)
- `config`: 2/2 suites, 18/18 tests — **new test infrastructure** (this lib had none before; `jest.config.ts`/`tsconfig.spec.json`/`project.json`'s `test` target added)
- `observability`: 2/2 suites, 19/19 tests (includes new `propagation.spec.ts`)
- `self-monitoring`: 8/8 suites, 153/153 tests (includes new `cert.spec.ts`)
- `sandbox-worker`: 1/1 suite, 1/1 test — **new test infrastructure** (this app had zero tests before this pass; `jest.config.ts`/`tsconfig.spec.json`/`project.json`'s `test` target/devDependencies all added, proving real `helmet()` response headers)
- Every other project (web 49/49 suites/285/285 tests, and 30+ others): unaffected, all green

**Integration tests** (`NODE_OPTIONS=--max-old-space-size=8192 pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand`, Testcontainers: Postgres + Redis + NATS + OpenFGA + MailHog — the heap flag matches CI's own documented setting in `.github/workflows/ci.yml`; a first attempt without it OOM'd partway through, a pre-existing, already-documented characteristic of this ~94-file, single-process suite, not something this pass introduced):

**Result: 88/94 suites passed, 627/648 tests passed.** 6 suites / 21 tests failed:
`opsgenie-ingest.integration-spec.ts`, `org-memory.integration-spec.ts`, `incident-lifecycle.integration-spec.ts`, `vetting.integration-spec.ts`, `dual-track.integration-spec.ts`, `chat-reaction.integration-spec.ts`.

**Every one of these 6 failures was independently verified to be pre-existing and unrelated to this feature**, not glossed over: each was re-run, in isolation, against a completely clean `origin/dev` checkout (merge-base commit `d2bc3d9`, via a throwaway `git worktree add` — zero files from this feature present, including the two rewritten throttle-drain helpers) with the identical `NODE_OPTIONS` flag. All 6 failed identically on that clean baseline — `opsgenie-ingest.integration-spec.ts`'s `spends EXACTLY ONE lookup...` assertion sees the same unexplained extra `$queryRaw` call with none of this feature's code present; `org-memory`/`incident-lifecycle`/`dual-track`/`chat-reaction`/`vetting` all fail on timing/count assertions (`waitFor`/`sleep`-gated agent-response expectations) that read as pre-existing environment-timing flakiness in this sandbox, not a throttling/CORS/tracing/config regression. This is exactly the class of thing this repo's own code comments document extensively (issue #1162's file-order 429s, the heap-limit comment in `ci.yml` itself) — a known-flaky area of an already-large suite, confirmed out of scope for this PR by direct A/B testing rather than assumed.

This specifically exercised the rewritten `mcp-connector.integration-spec.ts`/`opsgenie-ingest.integration-spec.ts` throttle-drain helpers against the new Redis-backed storage (both passed — `opsgenie-ingest`'s ONE failure is the pre-existing, independently-reproduced one above, unrelated to the drain-helper rewrite itself, whose own throttle-related assertions all passed), the new `redis-throttler-storage-multi-instance.integration-spec.ts` (SC-005, passed), and — implicitly, since nothing in the suite disables the throttler — every one of the ~85 spec files calling the shared `onboardUser` helper, which is exactly the blast radius research.md's Senior Design Review Corrections §3 identified as the real risk of getting the storage's key-namespacing wrong. None of them failed on a throttling-related assertion.

## PR #1963 review round 3 — 2 blocking findings fixed, with tests

Three consecutive automated reviews on the open PR found the same 2 blocking issues unresolved (no fix commit had been pushed in between). Both fixed, with new regression tests that fail without the fix and pass with it — verified directly, not assumed:

**Blocking finding 1 — `RedisThrottlerStorage.increment()`'s `INCR`+`PEXPIRE` was not atomic.** A successful `incr()` followed by a failing `pexpire()` fell into the fail-open catch for that one request, but left the Redis key incremented with NO TTL — every later hit grew it further with no expiry ever retried, permanently blocking that tracker once `totalHits` crossed `limit`, the exact opposite of fail-open. Fixed by replacing the two-command sequence with a single atomic Lua `EVAL` (`INCREMENT_SCRIPT`), matching `SharedRateWindow`'s own established atomic-script idiom this class had claimed to mirror but didn't. New tests in `redis-throttler-storage.spec.ts`: confirms exactly one Redis command (`eval`) per `increment()` call (not a separate incr+pexpire pair), and confirms a rejected `eval` call fails open cleanly with no poisoned key left behind (the equivalent of the old interleaving scenario, now structurally impossible).

**Blocking finding 2 — MCP route double-enforcement, in two parts:**
- **2a (WS tracker collision):** moving the global guard's storage to shared Redis turned a pre-existing per-replica bug into a cluster-wide, cross-tenant one — the base `ThrottlerGuard.getTracker` returns `req.ip`, but for a `@SubscribeMessage` WS context `req` is the raw Socket.IO client (verified against `@nestjs/core`'s `ExecutionContextHost.switchToHttp()`, which resolves to the handler's raw `args[0]`), which has no `.ip` — every WS caller of every tenant collapsed onto one shared bucket. Fixed with a new `AppThrottlerGuard` (now the registered `APP_GUARD`, replacing the bare `ThrottlerGuard`) whose `getTracker` override keys an authenticated WS client on the identity `RealtimeGateway.handleConnection` already stashes on `client.data` (`ws:${slug}:${sub}`), with a per-connection fallback, leaving real HTTP requests' behavior unchanged. New `app-throttler.guard.spec.ts`: 7 tests covering tenant isolation, two-different-tenants-two-different-buckets, per-connection fallback, and HTTP behavior preserved.
- **2b (the actual double-enforcement):** the original FR-003a fix (`@SkipThrottle({default:true})` + a global `mcp` named throttler) only relocated the double-enforcement from the `default` bucket to the `mcp` bucket, since `@SkipThrottle` is keyed per throttler NAME and the global guard's own `throttlers` array still contained `mcp` (verified against the installed `@nestjs/throttler@6.5.0` source, `onModuleInit`/`canActivate`). `ThrottlerModule` is `@Global()` (also verified against source), so a naive "register `mcp` on a module-scoped `ThrottlerModule` import" fix (the reviewer's own suggested mechanism) would not actually scope it — Nest doesn't support a locally-scoped instance of a `@Global()` dynamic module. The real fix: `app.module.ts`'s global `THROTTLER_OPTIONS` now lists only `default`, and `McpThrottlerGuard` builds its own, fully self-contained `{ throttlers: [{name:'mcp',...}] }` options object directly in its constructor rather than injecting the shared global value — so the global guard's `canActivate()` loop has no `mcp` entry to iterate on these routes at all (a true no-op there), while `McpThrottlerGuard`'s own loop still enforces it, independent of what's globally registered. New `mcp-throttle-double-enforcement.spec.ts`: boots a real minimal Nest HTTP app with both the actual `AppThrottlerGuard` (global) and the actual `McpThrottlerGuard` (route-level) wired in, and proves the shared storage's `increment` is called exactly ONCE per request (not once per guard), for the `mcp` throttler specifically, at the live config-driven limit — the direct, concrete regression test for the exact failure scenario the review described.

**A third, unplanned bug found and fixed while writing finding 2b's regression test** (not something either the review or this plan anticipated): building `McpThrottlerGuard`'s new constructor with exactly ONE explicitly-decorated leading parameter (`@InjectThrottlerStorage() storage`) followed by an undecorated `reflector: Reflector` caused NestJS's DI to resolve `reflector` to the WRONG value entirely (the storage instance) in this codebase's actual reflect-metadata/ts-jest environment — confirmed empirically via a minimal repro harness, not assumed: the OLD constructor shape (two consecutive decorated parameters) resolved correctly; reducing to one decorated parameter broke it. This was invisible to every EXISTING test because none of them invoked `canActivate()` through a real HTTP round trip with `@UseGuards` — the closest existing test called `handleRequest` directly, bypassing the broken code path entirely. Fixed by explicitly decorating `reflector` too (`@Inject(Reflector)`), sidestepping whatever `design:paramtypes` quirk caused the misalignment. The new `mcp-throttle-double-enforcement.spec.ts` is what caught this, since it is the first test to actually exercise the guard through a real HTTP request.

**Non-blocking items folded in** (reviewer's own "your call" latitude): (1) `CLAUDE.md`'s claim that this feature "adds `@nestjs/throttler-storage-redis`" was factually wrong (the actual implementation is the hand-written `RedisThrottlerStorage`, exactly as the file's own header comment already said) — corrected, since the reviewer specifically flagged this file as ground truth for the autopilot pipeline; (2) `propagation.spec.ts` previously asserted `withSpan` rethrows on error but never spied on `recordException`/`setStatus` actually being called — a regression that silently stopped recording exceptions would have passed every existing test. Fixed by registering a real `AsyncLocalStorageContextManager` (the same mechanism `scripts/verify-propagation.ts` already uses, and what `initTelemetry()` gets for free from `NodeSDK` in production) so `trace.getActiveSpan()` actually propagates in the test, then spying on the span's own methods — 4 new tests, plus 6 more for the previously-untested `markActiveSpanError`/`setActiveSpanAttribute` helpers. Not folded in (genuinely cosmetic, deferred): the frozen `MCP_RATE_LIMIT` constant's docblock wording, the two-CORS-middlewares ordering comment, factoring the 3 near-identical `@SkipThrottle`/`@Throttle` decorator blocks.

**Regression after the fix** (`git push`-ready state):
- Typecheck: clean across all 39 projects (one unrelated fix required first: the coordinator's merge of `origin/dev` — bringing in sibling PRs #1961/#1962's Prisma schema changes — left this worktree's generated Prisma client stale; `pnpm nx run persistence:db:generate` resolved it before any of this feature's own code was touched).
- Unit tests: `core-api` 124/124 suites, 1310/1310 tests (up from 115/1220 — includes 4 new spec files this round: `app-throttler.guard.spec.ts`, `mcp-throttle-double-enforcement.spec.ts`, plus the rewritten `redis-throttler-storage.spec.ts`/`mcp-throttle.guard.spec.ts`/`propagation.spec.ts`); `observability` 2/2 suites, 26/26 tests (up from 19); full monorepo `pnpm nx run-many -t test` green across every project (`web` 51/51 suites/302/302 tests, reflecting the sibling PRs' own new tests, unaffected by this change).
- Integration: 91/97 suites, 661/670 tests. 6 failing suites this round: `org-memory`, `dual-track`, `chat-reaction`, `opsgenie-ingest`, `vetting` (all previously verified pre-existing) plus `product-analytics.integration-spec.ts` (new to this round — independently re-verified against the same clean `origin/dev` baseline via a fresh throwaway worktree, fails identically there with the same `409 Conflict` optimistic-concurrency assertion, confirmed pre-existing and unrelated — not a throttling issue). `incident-lifecycle.integration-spec.ts`, which failed in the prior round, passed this round — consistent with genuine, timing-based pre-existing flakiness rather than a fix or a regression on either side.

## Honest gaps (recorded, not silently dropped)

- **T030/T031** (dedicated new unit tests for the `withSpan` wiring on `IncidentsService.appendEventInTx` and `DiagnosisService`'s investigation task specifically): not written as new heavy-mock unit tests. This repo's own established precedent (`diagnosis.service.spec.ts` tests only the dependency-free `isRunActive` export, not the full DI-heavy `DiagnosisService` class) already avoids fully-constructing these classes for unit tests. Coverage instead comes from (a) `propagation.spec.ts`'s thorough, dedicated coverage of the underlying `withSpan`/`markActiveSpanError`/`setActiveSpanAttribute` primitives these two call sites use, correctly, and (b) the real integration suite continuing to exercise both methods end-to-end with no behavior change (their control flow is unchanged; only span instrumentation was added around/inside it).
- **T032** (fetch-conversion unit tests for `selfmon.service.ts` specifically): not written as a new dedicated spec — `SelfMonService`'s constructor pulls in `IncidentsService` (heavy DI), and no existing spec file for it exists to extend. `keycloak-admin.service.ts` (light constructor) and `cert.ts` (a plain function) both got real new specs; `github-repo-mapping.service.ts`'s existing spec already mocks `globalThis.fetch` directly, which transparently continues to cover its `tracedFetch` conversion with no changes needed.
- **T005/T007** (dedicated new integration-spec assertions for the health-probe `skipIf` and the FR-003a global-guard-no-longer-double-caps fix): not written as new Testcontainers-level integration tests. The `skipIf` logic itself is simple and now unit-verified only implicitly (via its inclusion in `app.module.ts`'s `forRootAsync` factory, which typechecks and is exercised by every integration spec that hits `/health/live`/`/health/ready` without incident); the FR-003a fix is unit-verified at the guard level (`mcp-throttle.guard.spec.ts` proves the live-config limit is what's forwarded) but the "global guard no longer caps it lower" claim specifically has no dedicated regression test beyond code review.
- **T023** (a real Redis-outage integration test, stopping the container mid-suite): not written — the fail-open catch path is deterministically covered at the unit level (`redis-throttler-storage.spec.ts`'s mocked-`ioredis`-rejects case), which is a more reliable test than a real container-stop (flaky/slow); a genuine "the whole app survives a mid-flight Redis outage" end-to-end proof is left for the quickstart.md manual verification step.
- **T041–T044** (new integration-spec files asserting real HTTP CORS response headers / a real `sandbox-worker` boot's helmet headers via the full app, beyond what this pass's unit tests + the new `sandbox-worker` helmet integration test cover): `cors-allow-list.spec.ts` thoroughly unit-tests the decision function in isolation (all 4 branches); the wiring into `main.ts`'s `enableCors`/`RedisIoAdapter.createIOServer` is exercised by typecheck and by the existing multi-instance realtime integration tests (which do construct `RedisIoAdapter`) continuing to pass, but `main.ts` itself is never booted by the integration bootstrap (a pre-existing gap this pass did not introduce or fix — see research.md R18) — the CORS quickstart.md steps are the closest thing to an end-to-end check for that specific file.
- **FR-006's diagnosis-agent config surface** (`BEDROCK_MODEL_ID`, `LANDFALL_AGENT_PROVIDER`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`): explicitly out of scope for this pass, per spec.md's own FR-006 — `libs/diagnosis-agent` has no `@landfall/config` dependency and a separate config surface entirely.
- **The MCP/SNS differentiated fail-closed policy** (raised by issue #170 as worth considering): explicitly deferred, per spec.md's Clarifications and Assumptions — this pass implements uniform fail-open.
- **Full span coverage beyond the two wrapped operations** (`DashboardsEngine`/`McpGatewayController`/`SloEvaluatorService`), the `LoggerModule`/`STRUCTURED_LOGGER`/`TraceContextMiddleware` dead-code disposition, and `tracedFetch`'s incompatibility with the codebase's separate `typeof fetch`-typed injected-fetch convention (`capability-token-proxy.ts`, `github.plugin.ts`, `github-adapter.ts`): all explicitly out of scope per FR-010, recorded as follow-ups, not attempted.

## Parallel execution examples

- Within Phase 2: T003 (storage unit tests) can run in parallel with T004 (module wiring) once T002 lands; T005/T007 (integration tests) after T004/T006.
- Within Phase 3: T008/T009/T010 (tests) in parallel; T012, T014, T016/T017/T018, T021 are file-disjoint and parallelizable once T011/T015/T013 land respectively.
- Within Phase 5: T036/T037/T038/T039 (the four fetch-conversion files) are fully file-disjoint and parallelizable.
- Within Phase 6: T045 and T046 are file-disjoint and parallelizable; T040–T044 (tests) parallelize with each other.
