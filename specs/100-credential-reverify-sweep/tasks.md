---

description: "Task list for: Scheduled Credential Re-Verification Sweep"
---

# Tasks: Scheduled Credential Re-Verification Sweep

**Input**: Design documents from `/specs/100-credential-reverify-sweep/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included — the feature's own acceptance criteria (spec.md) are behavioral/cross-replica properties that are only meaningfully verified with real tests, not just code review, per this repo's existing precedent (`slo-evaluator.service.ts`, `selfmon-reconcile.service.ts` all ship with matching integration specs).

**Organization**: Tasks are grouped by user story (US1–US4, from spec.md) to enable independent implementation and testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US4)
- File paths are exact and relative to the repo root

## Path Conventions

Single NestJS backend project. All new/changed files live under `apps/core-api/src/integrations/`, `libs/config/src/`, `libs/persistence/prisma/migrations/`, and `apps/core-api/test/integration/`, per plan.md's Project Structure.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Config flag + the module skeleton that keeps the feature structurally absent by default (FR-011/SC-004).

- [ ] T001 [P] Add `INTEGRATION_HEALTH_SWEEP_ENABLED` (default `'false'`) and `INTEGRATION_HEALTH_SWEEP_INTERVAL_CRON` (default matching `CronExpression.EVERY_10_MINUTES`, overridable for tests) to `libs/config/src/config.schema.ts`, following the exact `SELFMON_ENABLED`/`SELFMON_RECONCILE_ENABLED` entries at `libs/config/src/config.schema.ts:275,295`.
- [ ] T002 [P] Add an `integrationHealthSweep` getter to `libs/config/src/app-config.service.ts`, mirroring the `selfMonitoring` getter's shape (`libs/config/src/app-config.service.ts:273-288`): `{ enabled: boolean; cronExpression: string }`.
- [ ] T003 Create `apps/core-api/src/integrations/integration-health-sweep.module.ts`: a `DynamicModule.register()` static method that reads `process.env.INTEGRATION_HEALTH_SWEEP_ENABLED === 'true'` exactly like `SelfMonitoringModule.register()` (`apps/core-api/src/selfmon/selfmon.module.ts:28-50`) and, when enabled, imports `ScheduleModule.forRoot()` and `IntegrationsModule`; providers list is empty for now (populated in later phases). When disabled, imports/providers/controllers are all empty arrays — the module contributes nothing.
- [ ] T004 Wire `IntegrationHealthSweepModule.register()` into `apps/core-api/src/app.module.ts`'s `imports` array, next to the other config-gated `.register()` modules (`SelfMonitoringModule.register()`, `TenantIdpModule.register()`).
- [ ] T005 [P] Add a structural test `apps/core-api/src/integrations/integration-health-sweep.module.spec.ts` asserting that with `INTEGRATION_HEALTH_SWEEP_ENABLED` unset (or `'false'`), `IntegrationHealthSweepModule.register()` returns empty `imports`/`providers`/`controllers` — the SC-004 proof that the feature is structurally absent, not merely inert, by default.

**Checkpoint**: The feature flag and module skeleton exist and are provably inert by default. No cron job runs yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The cross-tenant discovery, the reusable verify+record+notify call, and the single-flight primitive every user story's sweep logic needs. **No user story's sweep behavior can be implemented until this phase is done.**

- [ ] T006 [P] Add migration `libs/persistence/prisma/migrations/0034_integration_sweep_tenant_discovery/migration.sql` (0034 is next-free as of this writing — this pipeline runs many concurrent branches that each may claim a migration number; re-check `libs/persistence/prisma/migrations/` against current `dev` immediately before creating the directory and bump if 0034 is already taken) creating `landfall_list_configured_integration_tenant_ids()` — a `STABLE SECURITY DEFINER` SQL function returning `DISTINCT tenant_id FROM integration_configs WHERE configured = true`, `search_path` pinned to `public`, `GRANT EXECUTE ... TO landfall_app`. Follow `libs/persistence/prisma/migrations/0012_slo_tenant_discovery/migration.sql` verbatim in shape (data-model.md).
- [ ] T007 [P] Unit test `libs/persistence/test/integration-sweep-tenant-discovery.integration-spec.ts` (or add to the existing RLS integration suite) proving that under the least-privilege `landfall_app` role, a bare cross-tenant `integration_configs` read returns zero rows while `landfall_list_configured_integration_tenant_ids()` correctly returns the tenant ids of configured connections across multiple tenants — mirrors the existing `landfall_list_slo_tenant_ids` proof.
- [ ] T008 Create `apps/core-api/src/integrations/integration-sweep-lock.ts`: `IntegrationSweepLock` class wrapping a lazily-created `ioredis` client (mirror the lazy-connect pattern at `apps/core-api/src/slo/slo-burn-rate.cache.ts:68-72`), exposing `acquire(): Promise<string | null>` (`SET key token PX <ttl> NX`, TTL shorter than the configured sweep interval) and `release(token: string): Promise<void>` (owner-checked Lua compare-and-delete, reusing the exact script at `apps/core-api/src/slo/slo-burn-rate.cache.ts:43-49`). Per research.md R2, **`acquire()` returns `null` on a Redis error** (fails closed) — this is the one deliberate divergence from `SloBurnRateCache.acquireTick()`'s "evaluate anyway" fallback; document why inline.
- [ ] T009 [P] Unit test `apps/core-api/src/integrations/integration-sweep-lock.spec.ts` covering: first acquire succeeds; a second concurrent acquire before release/TTL fails (returns `null`); release is a no-op if the token no longer matches (already expired/reassigned); **a simulated Redis error on `acquire()` returns `null`** (fail-closed, not "evaluate anyway" — the behavior this test exists to lock in per research.md R2).
- [ ] T010 Add `IntegrationsService.healthCheckStored(tenantId: string, integrationId: string, connectionId: string): Promise<HealthResult>` in `apps/core-api/src/integrations/integrations.service.ts`, extracting the existing `healthCheck()` body (`:274-301`) from the point after config resolution into a shared private method both `healthCheck()` (slug + optional wizard config, existing web-endpoint caller) and `healthCheckStored()` (raw tenantId, always re-verifies what is stored, the sweep's caller) delegate to — per research.md R4's chosen option (a). No change to `healthCheck()`'s existing external behavior; this is a refactor extraction, not new behavior for the manual path.
- [ ] T011 [P] Unit test `apps/core-api/src/integrations/integrations.service.spec.ts` (extend existing file) asserting `healthCheckStored()` produces byte-identical `recordHealth`/`notifyStaleIntegration` outcomes to calling `healthCheck()` with an empty config against the same stored connection — the parity proof research.md R4 requires.
- [ ] T011a Add an explicit code comment at `IntegrationHealthSweepService`'s call site (once it exists in T013 — this task's comment can land with T013, but is tracked separately here since it is its own acceptance criterion) documenting FR-010: verification is a read-only auth check against a credential the organization supplied for exactly this, and is deliberately NOT gated by the `oncall-egress`/`EgressStatus`/`realEgressEnabled` mechanism (feature 028/epic #300) — so the next reader does not "fix" it by adding a gate, per the issue's own instruction. Pair it with a structural regression test (grep-style, mirroring `no-monorepo-coupling.test.mjs`'s convention) asserting `integration-health-sweep.service.ts` never references `EgressStatus`, `realEgressEnabled`, or `oncall-egress`.

**Checkpoint**: Tenant discovery, the lock primitive, and the reusable per-connection health-check call all exist and are unit-tested in isolation. User story implementation can now begin.

---

## Phase 3: User Story 1 - A rotated credential is caught by the platform, not by an investigator (Priority: P1) 🎯 MVP

**Goal**: A scheduled job re-verifies every configured connection and records failures with no human action.

**Independent Test**: Seed a connection, make its next verification fail, run the sweep, assert `lastHealthStatus` flips to `'failed'` with zero manual interaction in the test.

### Tests for User Story 1

- [ ] T012 [P] [US1] Integration test `apps/core-api/test/integration/integration-health-sweep.integration-spec.ts` (new file — later phases extend it): "a configured connection whose credential is revoked is marked failing by the sweep with no human interaction" — seed two organizations each with a configured `mock`-provider connection, make one's verification fail, invoke the sweep service's `sweep()` method directly (no HTTP trigger exists, by design), assert the failing one's `lastHealthStatus === 'failed'` and the healthy one's stays `'connected'` with an advanced `lastHealthCheckAt`.

### Implementation for User Story 1

- [ ] T013 [US1] Create `apps/core-api/src/integrations/integration-health-sweep.service.ts`: `IntegrationHealthSweepService` with a `sweep()` method — enumerate tenant ids via `landfall_list_configured_integration_tenant_ids()` (T006), and for each tenant, `withTenant`-scoped `store.list(tenantId)` (existing `ConfigStore.list`, unchanged) to get configured connections, then call `healthCheckStored(tenantId, integrationId, connectionId)` (T010) for each. No lock, no timeout, no concurrency bound yet (added in US3/US4) — sequential, for correctness first.
- [ ] T014 [US1] Register `IntegrationHealthSweepService` as a provider in `integration-health-sweep.module.ts` (T003), only when the module is enabled, and add the `@Cron(this.config.integrationHealthSweep.cronExpression)` decorator (or a fixed `CronExpression.EVERY_10_MINUTES` default per T001) to `sweep()`.
- [ ] T015 [US1] Ensure per-tenant reads inside `sweep()` use `withTenant` exclusively (no bare cross-tenant Prisma call anywhere in the new file) — add a structural assertion to T012's spec file or a dedicated lint-style unit test confirming this (FR-009).

**Checkpoint**: The sweep runs on a schedule (when enabled) and correctly marks revoked credentials as failing. This is independently demonstrable and deployable as the MVP.

---

## Phase 4: User Story 2 - The organization is told, not just the database (Priority: P1)

**Goal**: A sweep-detected failure reaches the organization's owners/admins via the existing notification path, unattended.

**Independent Test**: Drive a connection from healthy to sweep-detected-failing, assert `notifyStaleIntegration` fires exactly once addressed to owners/admins, with no manual re-check click anywhere in the test.

### Tests for User Story 2

- [ ] T016 [P] [US2] Extend `integration-health-sweep.integration-spec.ts` (T012): "the owners/admins email fires from a sweep-detected failure" — seed an org with owner/admin members and a healthy connection, run the sweep once (healthy), change the credential to fail verification, run the sweep again, assert the test mailer captured exactly one "integration went quiet" email addressed to the org's owner/admin emails.
- [ ] T017 [P] [US2] Extend the same spec: "no duplicate notification within the existing cooldown" — run the sweep a third time immediately (still failing, within the 24h `STALE_NOTIFY_COOLDOWN_MS`), assert no second email was sent — proving `healthCheckStored()` (T010) inherits `notifyStaleIntegration`'s existing cooldown with zero new throttle code (research.md R4).

### Implementation for User Story 2

- [ ] T018 [US2] No new production code expected — `healthCheckStored()` (T010) already calls the same private notify sequence `healthCheck()` does. If T016/T017 reveal any gap (e.g. `notifyStaleIntegration`'s `slug` parameter needing a tenantId→slug lookup `healthCheckStored` doesn't have), fix `healthCheckStored()` in `apps/core-api/src/integrations/integrations.service.ts` to resolve the org's slug once (a cheap existing lookup, e.g. via the org record already available from the tenant-scoped read) before calling it, rather than skip notification when called from the sweep.

**Checkpoint**: US1 + US2 together are the epic's core success criterion (SC-001): an admin learns about a rotted credential from email, unattended.

---

## Phase 5: User Story 3 - The sweep is safe to run across a scaled-out deployment (Priority: P2)

**Goal**: With N replicas, at most one verification call per connection per interval, deployment-wide.

**Independent Test**: Two live service instances against one shared database/Redis, overlapping sweep windows, exactly one verification call per connection.

### Tests for User Story 3

- [ ] T019 [P] [US3] New integration test in `apps/core-api/test/integration/integration-health-sweep-single-flight.integration-spec.ts`, using the same two-instance-sharing-one-Redis Testcontainers harness feature 048's `voice-streaming.integration-spec.ts` established (`apps/core-api/test/integration/bootstrap.ts`'s `startRealtimeStack()` or equivalent) — boot two `core-api` instances with `INTEGRATION_HEALTH_SWEEP_ENABLED=true`, seed one connection with an instrumented mock adapter counting `verify()` invocations, trigger both instances' `sweep()` simultaneously, assert `verify()` was called exactly once.
- [ ] T020 [P] [US3] Same file: "a sweep still in progress is not started again by its own next tick" — call `sweep()` on one instance without awaiting completion, then call `sweep()` again immediately on the same instance, assert the second call observes the lock held and returns without doing work.

### Implementation for User Story 3

- [ ] T021 [US3] Inject `IntegrationSweepLock` (T008) into `IntegrationHealthSweepService` (T013); at the top of `sweep()`, call `acquire()` — if it returns `null` (lock held OR Redis unreachable, per T008's fail-closed contract), log at debug level and return immediately without any tenant/connection work. Wrap the rest of `sweep()`'s body in `try/finally` so `release(token)` always runs when the tick completes, mirroring `slo-evaluator.service.ts:47-68`'s exact `acquireTick`/`try`/`finally releaseTick` structure.

**Checkpoint**: The sweep is now safe under N replicas — User Story 3's acceptance criteria are met with a real multi-instance proof, not a mocked lock.

---

## Phase 6: User Story 4 - One bad connection doesn't stall or break the sweep for everyone else (Priority: P2)

**Goal**: A slow/erroring/rate-limiting connection is isolated — bounded time, no effect on other connections, no thrown exception out of the scheduled method.

**Independent Test**: One connection's verification hangs/errors; other connections in the same and other organizations still get checked; the sweep method itself never throws.

### Tests for User Story 4

- [ ] T022 [P] [US4] Extend `integration-health-sweep.integration-spec.ts` (T012): "a hanging connection does not block other connections" — configure one connection whose mock `verify()` never resolves, alongside several normal connections (including in a different organization), run `sweep()`, assert the normal connections are all checked and recorded within the sweep's own bounded pass duration, and the hanging one is recorded per T024's timeout-outcome contract.
- [ ] T023 [P] [US4] Unit test `apps/core-api/src/integrations/integration-health-sweep.service.spec.ts`: "an exception verifying one connection does not abort the sweep" — mock `healthCheckStored` to throw for one connection among several, assert `sweep()` completes, logs the isolated failure, and every other connection is still processed; assert `sweep()` itself never rejects/throws (FR-008).

### Implementation for User Story 4

- [ ] T024 [US4] In `IntegrationHealthSweepService.sweep()` (T013), wrap each `healthCheckStored()` call in a fixed timeout (e.g. `Promise.race` against a timer producing a synthetic `{status: 'failed', detail: 'verification timed out'}`) — bound documented in research.md R5; and wrap each per-connection call in `try/catch` so one connection's thrown error is logged and skipped, never propagated.
- [ ] T025 [US4] Add a small in-tree bounded-concurrency helper (no new npm dependency — a short semaphore/worker-pool utility, e.g. `apps/core-api/src/integrations/concurrency-limit.ts`) and use it in `sweep()` to process connections (across all enumerated tenants) with a fixed concurrency cap rather than fully sequential or fully unbounded, so one sweep pass completes in bounded wall-clock time regardless of total connection count.
- [ ] T026 [P] [US4] Unit test for the concurrency helper (`concurrency-limit.spec.ts`): never exceeds the configured cap; all items eventually complete; one item's rejection doesn't prevent others from running.

**Checkpoint**: All four user stories are independently functional. The sweep is correct, safe under scale-out, notifying, and resilient to per-connection failure.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: The remaining acceptance criteria and constraints that span every story.

- [ ] T027 [P] Add jittered tick start to `IntegrationHealthSweepService.sweep()` per FR-013, mirroring `domain-claim.service.ts:179-181`'s `await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * WINDOW_MS)))` — make the jitter window configurable/injectable (e.g. via a constructor parameter defaulted from config) so integration tests can set it to 0 and stay fast.
- [ ] T028 [P] Add one structured summary log line per completed sweep tick (connections checked / newly-failed / notifications sent), mirroring `SelfMonReconcileService`'s and `SloEvaluatorService`'s existing `this.logger.log(...)`/`this.logger.warn(...)` conventions.
- [ ] T029 Run `quickstart.md`'s manual smoke test locally end-to-end with `INTEGRATION_HEALTH_SWEEP_ENABLED=true` against a local Postgres+Redis, confirming the documented steps (configure → break credential → sweep → failed status + email) actually work as written; fix quickstart.md if any step is inaccurate.
- [ ] T030 Re-run `apps/core-api/src/integrations/*.spec.ts` and the full existing `integrations.controller`/`integrations.service` test suite to confirm zero regressions from the `healthCheck()` extraction in T010 (SC bar: byte-identical existing behavior, not just "still passes").

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately.
- **Foundational (Phase 2)**: Depends on Setup (the module needs to exist to eventually host these providers) — BLOCKS all user stories.
- **User Stories (Phase 3-6)**: All depend on Foundational completion.
  - US1 (P1) has no dependency on US2/US3/US4 and is the MVP.
  - US2 (P1) depends on US1's `IntegrationHealthSweepService` existing (T013) to have something to test notifications against, but adds no new production code path beyond T018's conditional fix.
  - US3 (P2) depends on US1's `sweep()` existing (T013) to wrap with the lock (T021); independent of US2.
  - US4 (P2) depends on US1's `sweep()` existing (T013) to wrap with timeout/concurrency (T024/T025); independent of US2/US3, though T021 (lock) and T024/T025 (timeout/concurrency) both edit `sweep()`'s body and should land sequentially, not concurrently, to avoid a merge conflict on the same function.
- **Polish (Phase 7)**: Depends on all four user stories being complete.

### Parallel Opportunities

- T001/T002 (config) and T003 (module skeleton, before it depends on the config getter) can start together; T004/T005 depend on T003.
- T006/T007 (migration + its test) and T008/T009 (lock + its test) and T010/T011 (healthCheckStored + its test) are three independent tracks within Foundational and can all proceed in parallel.
- Within US1, T012 (test) should be written before T013/T014 (implementation) per this repo's test-first convention on the specs that include tests.
- US2's tests (T016/T017) can be written in parallel with US3's (T019/T020) and US4's (T022/T023) once US1's T013 exists, since each story's tests target a different property of the same `sweep()` method.
- T027/T028 (polish) are independent of each other and can run in parallel.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (US1) — a working, schedulable sweep that correctly detects and records credential rot.
3. **STOP and VALIDATE**: run T012 independently; confirm a revoked credential is caught with zero human interaction.
4. This is deployable behind `INTEGRATION_HEALTH_SWEEP_ENABLED=false` (still default-off) for review, or enabled in a single-replica dev environment as a first cut — though US3's single-flight guarantee is NOT yet in place at this checkpoint, so do not enable in a multi-replica environment until Phase 5 lands.

### Incremental Delivery

1. Setup + Foundational → Foundation ready.
2. US1 → independently testable → the epic's core detection capability exists.
3. US2 → independently testable → the epic's core success criterion (SC-001, an admin learns unattended) is met.
4. US3 → independently testable → safe to enable in any multi-replica environment (this is the point at which `INTEGRATION_HEALTH_SWEEP_ENABLED=true` in production-configured environments becomes responsible).
5. US4 → independently testable → resilient to one bad provider/connection.
6. Polish → jitter, logging, and a full regression pass.
