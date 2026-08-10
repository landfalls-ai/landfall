---

description: "Task list for propagating credential invalidation to every replica"
---

# Tasks: Propagate credential invalidation to every replica

**Input**: Design documents from `/specs/093-credential-invalidation-fanout/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/invalidation-fanout.md, quickstart.md

**Tests**: Included — the story's own acceptance criteria are behavioral proofs (a real two-replica
Redis test, a payload-content assertion) that cannot be satisfied by implementation alone.

**Cross-story dependency, called out explicitly**: this story depends on story #308 ("Invalidate
the resolved-credential cache on save and on remove," `specs/091-credential-cache-invalidation/`
on branch `091-credential-cache-invalidation`), which is planned (spec/plan/data-model/contracts
all drafted, per its own branch) but **NOT yet merged to `dev`** — no
`credential-cache-invalidator.port.ts`, no `TenantCredentialResolver.invalidate()` method, and no
`CredentialInvalidationModule` exist in this repo yet. Planning proceeded in full against #308's
already-drafted design (this feature's `research.md` R3 cites the exact port shape verbatim).
Tasks that read or extend #308's deliverables are marked `[BLOCKED: #308]` below; tasks that stand
on their own (the new guard, the publisher/subscriber's own unit tests against a mocked Redis
client) are not blocked and can proceed today.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)
- Every task includes an exact file path

---

## Phase 1: Setup

**Purpose**: Confirm the ground this story builds on, before writing anything new.

- [ ] T001 Confirm story #308's design is available to build against: read
  `specs/091-credential-cache-invalidation/contracts/invalidation-port.md` (already read during
  planning; re-verify no further changes have landed on that branch since) and confirm whether
  `apps/core-api/src/signals/credential-cache-invalidator.port.ts` exists on `dev` yet — if it
  does, the `[BLOCKED: #308]` tasks below unblock immediately; if not, implement this story's
  non-blocked tasks first and revisit blocked ones once #308 merges.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one small piece of shared infrastructure every user story's implementation needs —
the untrusted-input guard for a received message's `integrationId`.

**⚠️ CRITICAL**: No user story implementation task should merge before this phase is complete.

- [ ] T002 [P] Add `assertIntegrationId(integrationId: string): void` to
  `apps/core-api/src/integrations/secrets-backend.port.ts`, immediately after the existing
  `assertConnectionId` (`:36-42`) — identical `^[A-Za-z0-9_-]{1,64}$` pattern, exported the same
  way, with a comment explaining it is a distinct guard from `assertConnectionId` because
  `integrationId` and `connectionId` are different concepts in this codebase even though the
  validation shape happens to be identical (per `data-model.md`).
- [ ] T003 [P] Unit test `assertIntegrationId` in
  `apps/core-api/src/integrations/secrets-backend.port.spec.ts` (extend the existing file if it
  covers `assertConnectionId` already, else create it): valid ids pass, empty string / 65+ chars /
  disallowed characters (e.g. a JSON object stringified, `"; DROP TABLE"`-shaped input) throw.

**Checkpoint**: Foundation ready — user story implementation can now begin.

---

## Phase 3: User Story 1 - A revocation reaches a replica that never served the request (Priority: P1) 🎯 MVP

**Goal**: Removing or saving a connection on one replica causes every other replica's independently
cached resolution for that connection to be invalidated immediately, over the already-adopted Redis
pub/sub connection — with the local, single-replica path (story #308) continuing to run
unconditionally and first.

**Independent Test**: Two Nest instances sharing one Testcontainers Redis (`startRealtimeStack()`);
warm a cached resolution on the replica that never serves the write; remove the connection via the
other replica; assert the silent replica refuses on its very next read, with no clock advance.

### Tests for User Story 1 ⚠️

- [ ] T004 [P] [US1] `[BLOCKED: #308]` Unit test `FanoutCredentialCacheInvalidator` in
  `apps/core-api/src/signals/fanout-credential-cache-invalidator.spec.ts`: `invalidate()` calls
  the wrapped `TenantCredentialResolver.invalidate()` synchronously and unconditionally, calls it
  BEFORE attempting to publish (assert call order via a mock), and still calls it even when the
  injected publisher's `publish()` throws synchronously.
- [ ] T005 [P] [US1] Unit test `CredentialInvalidationPublisher` in
  `apps/core-api/src/signals/credential-invalidation-publisher.spec.ts` against a mocked `ioredis`
  client: `onModuleInit` connects; `publish()` calls `client.publish(CREDENTIAL_INVALIDATION_CHANNEL,
  JSON.stringify(message))`; a rejected `client.publish(...)` promise is caught and logged, never
  thrown back to the caller; `publish()` called before `onModuleInit` has connected is a no-op, not
  a throw; `onModuleDestroy` calls `client.quit()`.
- [ ] T006 [P] [US1] `[BLOCKED: #308]` Unit test `CredentialInvalidationSubscriber` in
  `apps/core-api/src/signals/credential-invalidation-subscriber.spec.ts` against a mocked `ioredis`
  client and a mocked `TenantCredentialResolver`: `onModuleInit` connects and subscribes to
  `CREDENTIAL_INVALIDATION_CHANNEL`; a valid `{tenantId, integrationId}` message calls
  `resolver.invalidate(tenantId, integrationId)` exactly once with the right arguments.
- [ ] T007 [US1] `[BLOCKED: #308]` New Testcontainers integration spec
  `apps/core-api/test/integration/credential-invalidation-fanout.integration-spec.ts`: scaffold
  using `startRealtimeStack()` from `./bootstrap.ts` (per `quickstart.md`/feature 048's precedent)
  — boot `appA`/`appB` sharing one Redis, onboard an organization + configure a test connection via
  `appA`'s HTTP surface. (Scaffolding only in this task; scenarios follow in T008-T010, T014-T016.)

### Implementation for User Story 1

- [ ] T008 [P] [US1] `[BLOCKED: #308]` Create `CredentialInvalidationPublisher` in
  `apps/core-api/src/signals/credential-invalidation-publisher.ts` per `contracts/invalidation-fanout.md`
  — `OnModuleInit`/`OnModuleDestroy`, owns a dedicated `ioredis` connection built from
  `AppConfigService.redisUrl`, exports `CREDENTIAL_INVALIDATION_CHANNEL = 'credential-cache-invalidation'`.
- [ ] T009 [US1] `[BLOCKED: #308]` Create `CredentialInvalidationSubscriber` in
  `apps/core-api/src/signals/credential-invalidation-subscriber.ts` per `contracts/invalidation-fanout.md`
  — dedicated subscribe-only `ioredis` connection, `onModuleInit` subscribes to the channel, message
  handler parses + validates (using `assertTenantId` from `@landfall/persistence` and the new
  `assertIntegrationId` from T002) then calls `TenantCredentialResolver.invalidate(...)`.
- [ ] T010 [US1] `[BLOCKED: #308]` Create `FanoutCredentialCacheInvalidator` in
  `apps/core-api/src/signals/fanout-credential-cache-invalidator.ts` implementing story #308's
  `CredentialCacheInvalidator` port — constructor takes `TenantCredentialResolver` and
  `CredentialInvalidationPublisher`; `invalidate()` calls the resolver locally first, then
  best-effort publishes, per `contracts/invalidation-fanout.md`.
- [ ] T011 [US1] `[BLOCKED: #308]` Create `CredentialInvalidationFanoutModule` in
  `apps/core-api/src/signals/credential-invalidation-fanout.module.ts` — `@Global()`, imports
  `TenantSignalsModule`, provides `CredentialInvalidationPublisher`, `CredentialInvalidationSubscriber`,
  and binds `CREDENTIAL_CACHE_INVALIDATOR` to `FanoutCredentialCacheInvalidator` (`useClass`), per
  `contracts/invalidation-fanout.md`.
- [ ] T012 [US1] `[BLOCKED: #308]` In `apps/core-api/src/app.module.ts`, replace the
  `CredentialInvalidationModule` import (story #308) with `CredentialInvalidationFanoutModule` —
  same `@Global()` slot, `IntegrationsService`'s existing `@Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR)`
  requires no change (plan.md's Project Structure section).
- [ ] T013 [US1] `[BLOCKED: #308]` Complete T007's integration spec: drive a removal via `appA`,
  then — with no `await sleep(...)` anywhere and no clock advance — call `appB.get(TenantCredentialResolver).resolve(...)`
  directly and assert it refuses (SC-001). Repeat in the other direction for a save/rotation
  (SC-002).
- [ ] T014 [US1] `[BLOCKED: #308]` Extend T007's integration spec: assert a simulated publish
  failure (stub `CredentialInvalidationPublisher.publish` on `appA` to throw) still leaves the
  triggering HTTP `configure()`/`removeConnection()` call succeeding AND `appA`'s own local
  invalidation taking effect immediately (FR-010) — only `appB` (which never received the signal)
  falls back to the pre-existing TTL (SC-005).
- [ ] T014a [P] [US1] Unit test in `apps/core-api/src/signals/tenant-credential-resolver.spec.ts`
  asserting `CREDENTIAL_CACHE_TTL_MS === 60_000` (FR-009: this story must not change the existing
  expiry window) — a one-line regression lock so a future edit to this story's own files cannot
  silently touch the constant story #308 already tuned and the operator already accepted.

**Checkpoint**: User Story 1 is independently functional and testable — a revocation or rotation on
one replica reaches every other replica, with the pre-existing local-only behavior (story #308)
strictly preserved as the first, unconditional step.

---

## Phase 4: User Story 2 - The signal itself can never leak a credential (Priority: P1)

**Goal**: The published payload is structurally incapable of carrying credential material, and the
credential cache itself never reads from or writes to Redis.

**Independent Test**: Configure a connection with realistic secret-shaped values (an access-key-id-
and secret-access-key-shaped string pair); capture every payload published to the invalidation
channel during a save and a removal; assert none of those values (or anything beyond the two
identifiers) appears anywhere in the captured payloads.

### Tests for User Story 2 ⚠️

- [ ] T015 [P] [US2] Unit test on `InvalidationMessage`'s shape in
  `apps/core-api/src/signals/credential-invalidation-publisher.spec.ts` (extends T005): the
  publisher's `publish()` signature only accepts `{tenantId, integrationId}` — a TypeScript
  compile-time check (a `// @ts-expect-error` case attempting to pass a third field) plus a
  runtime `JSON.stringify` snapshot test asserting exactly two keys are ever serialized.
- [ ] T016 [US2] `[BLOCKED: #308]` Extend the T007 integration spec (per `quickstart.md` step 9):
  configure the test connection with an `AKIA...`-shaped access key and a realistic secret value,
  subscribe a raw test-only `ioredis` client directly to `credential-cache-invalidation`, trigger a
  save and a removal, and assert the captured raw message bodies contain neither the access key nor
  the secret value substring anywhere, and contain no keys other than `tenantId`/`integrationId`
  (SC-003).

### Implementation for User Story 2

- [ ] T017 [US2] `[BLOCKED: #308]` Add a structural unit test in
  `apps/core-api/src/signals/tenant-credential-resolver.spec.ts` (extend, do not replace, story
  #308's own tests there) asserting `TenantCredentialResolver`'s `cache`/`sourceCache`/`connectionsCache`
  are read and written ONLY from local method bodies — i.e. that this story's new files
  (`credential-invalidation-publisher.ts`, `credential-invalidation-subscriber.ts`) do not import
  or construct anything that reads a cached credential FROM Redis (FR-004) — grep-based structural
  assertion mirroring the existing `no-env-credentials.spec.ts` precedent in the same directory.

**Checkpoint**: User Stories 1 AND 2 both hold — the fan-out works, and it is structurally provable
that it can never leak a credential.

---

## Phase 5: User Story 3 - One organization's revocation never disturbs another organization, on any replica (Priority: P1)

**Goal**: A fan-out signal is strictly scoped to the organization+connection it names; self-delivery
and malformed messages are both safe no-ops rather than a wider flush.

**Independent Test**: Warm cached resolutions for two organizations on a replica that never handles
either organization's write; remove one organization's connection on a different replica; confirm
the receiving replica drops only the affected organization's entry and leaves the other's in place
(its next read does not re-derive from the store).

### Tests for User Story 3 ⚠️

- [ ] T018 [US3] `[BLOCKED: #308]` Extend the T007 integration spec (per `quickstart.md` step 7):
  cache resolutions for two organizations on `appB`; remove one organization's connection via
  `appA`; assert on `appB` that only the affected organization's cache entry is gone (SC-004) — do
  this by asserting the OTHER organization's next read does NOT trigger a fresh `store.list()` call
  (spy/count on the underlying `ConfigStore`, mirroring story #308's own cross-tenant test shape),
  not merely that it still returns the same value.
- [ ] T019 [US3] `[BLOCKED: #308]` Extend the T007 integration spec (per `quickstart.md` step 8):
  on a single replica, call the fan-out-aware `invalidate()` path directly (both the local call AND
  its own published message being received back) and assert no error is thrown and no observable
  double-flush occurs — i.e. a second `invalidate()` call for an already-invalidated key is a
  silent no-op, not a special-cased branch.
- [ ] T020 [P] [US3] `[BLOCKED: #308]` Unit test in `credential-invalidation-subscriber.spec.ts`
  (extends T006): a message that fails `JSON.parse`, a message missing `tenantId` or `integrationId`,
  a message with a non-UUID `tenantId`, and a message with an `integrationId` failing the T002
  guard are all dropped and logged — and in every case `TenantCredentialResolver.invalidate()` and
  `TenantCredentialResolver.clearCache()` are BOTH asserted never called (proving no wider flush
  occurs on bad input, per FR-007).

### Implementation for User Story 3

- [ ] T021 [US3] `[BLOCKED: #308]` No new production code is expected for this story beyond what
  T009/T010 already implement — this phase is proof, not construction (the scoping and no-op
  properties fall out of `TenantCredentialResolver.invalidate()`'s own existing key-prefix
  semantics from story #308, and of calling that same method for both local and fan-out-received
  invalidation, per `research.md` R4). If T018-T020 surface a real gap, fix it in
  `credential-invalidation-subscriber.ts` (T009) directly rather than adding a second code path.

**Checkpoint**: All three user stories hold independently and together — the fan-out is correct,
credential-safe, and strictly scoped.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T022 [P] Add a code comment at the publish call site in `fanout-credential-cache-invalidator.ts`
  (T010) recording the best-effort nature of delivery and the TTL's role as the backstop, per the
  story's own explicit acceptance-criteria requirement — "so the next reader does not mistake this
  for a guaranteed-delivery mechanism and remove the TTL."
- [ ] T023 Run `quickstart.md`'s manual smoke test locally (`pnpm dev:up`, configure/remove a
  connection, watch `redis-cli SUBSCRIBE credential-cache-invalidation`) and record the observed
  payload shape in this task's completion note as a sanity check ahead of CI.
- [ ] T024 Confirm zero regressions (SC-006): run `apps/core-api/src/signals/tenant-credential-resolver.spec.ts`
  (story #308's, unmodified except T017's additive structural test),
  `apps/core-api/test/integration/voice-streaming.integration-spec.ts` (the other `startRealtimeStack()`
  consumer, must remain untouched and green), and the full `apps/core-api` unit + integration
  suites.
- [ ] T025 [P] Verify (do not edit) that `specs/091-credential-cache-invalidation/`'s own artifacts
  are untouched by this story's PR (confirm via `git diff` scope) — this task is a structural
  check, not an edit, mirroring sibling stories' "prove independence" pattern: this story's PR must
  show changes only under `apps/core-api/src/signals/`, `apps/core-api/src/integrations/secrets-backend.port.ts`,
  `apps/core-api/src/app.module.ts`, `apps/core-api/test/integration/`, and `specs/093-*/`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately (it is a verification step, not
  code).
- **Foundational (Phase 2)**: No dependency on story #308 — `assertIntegrationId` is pure, standalone
  validation logic. BLOCKS every later phase's guard usage.
- **User Story 1 (Phase 3)**: Depends on Foundational (T002). Every implementation task except T005
  (the publisher's own unit test, which needs no resolver) is `[BLOCKED: #308]`.
- **User Story 2 (Phase 4)**: Depends on Phase 3 (uses the same publisher/integration-spec
  scaffold). T015 is unblocked (pure type/shape test); T016-T017 are `[BLOCKED: #308]`.
- **User Story 3 (Phase 5)**: Depends on Phase 3 (same scaffold + the subscriber built there). All
  tasks `[BLOCKED: #308]`.
- **Polish (Phase 6)**: Depends on all three user stories being complete.

### User Story Dependencies

- US1 has no dependency on US2/US3.
- US2 reuses US1's integration-spec scaffold (T007) rather than building a second one, but its
  core claim (payload shape) is independently true of US1's implementation.
- US3 likewise reuses US1's scaffold; its correctness follows from US1's implementation choice (R4)
  rather than adding new production code (T021 is explicitly a verification task).

### Parallel Opportunities

- T002/T003 (Foundational) run in parallel.
- T004/T005/T006 (US1 tests) run in parallel — three different files.
- T008 can start in parallel with T004-T006 once #308 lands (different file from the tests it will
  be exercised by).
- T015 (US2) can start immediately in parallel with US1's `[BLOCKED: #308]` tasks — it is a pure
  type/shape test needing no resolver.
- T020 (US3) can run in parallel with T018/T019 once T009 exists — different assertions, same file
  being extended, so sequence within the file but the task itself has no OTHER blocking dependency
  beyond T009/#308.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (verify #308's status) + Phase 2 (the guard — unblocked today).
2. The moment story #308 merges to `dev`: complete Phase 3 (US1) — this alone delivers the epic's
   (#307) core claim, "a revocation reaches every replica."
3. **STOP and VALIDATE**: run the T007/T013/T014 integration spec independently.
4. US2 (credential-safety proof) and US3 (isolation/self-delivery proof) are both small, additive
   verification passes on top of US1's implementation — land them immediately after, same PR or a
   fast follow, since none of them require new production code beyond what US1 already built.

### Incremental Delivery

1. Land T002/T003 now (zero dependency on #308).
2. Once #308 merges: land US1 (T004-T014) — the fan-out is live and provably correct on the core
   claim.
3. Land US2 (T015-T017) and US3 (T018-T021) as the same PR's remaining commits or an immediate
   follow-up — both are proof-only for US1's already-built mechanism, not new mechanisms.
4. Land Polish (T022-T025) last.
