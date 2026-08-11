---

description: "Task list for 097-repeated-alert-dedup"
---

# Tasks: Repeated-Alert Dedup for Sources With No Stable Identity

**Input**: Design documents from `/specs/097-repeated-alert-dedup/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/alert-correlation.md, quickstart.md

**Tests**: Included — the source story's own acceptance criteria are all test-shaped, matching
this pipeline's established convention (see sibling specs 068, 069, 095).

**Cross-story dependency, verified by reading the tree, not assumed**: story #229
(`specs/068-fingerprint-dedup/`, branch `068-fingerprint-dedup`) has NOT yet merged to `dev` —
`TriggersService.ingest()` does not yet have a fingerprint step or a `bumpRefireCount()` method in
this repo. Tasks that touch `ingest()` directly or call `bumpRefireCount()` are marked
`[BLOCKED: #229]`. The pure correlation-key function, the `AlertCorrelationService` Redis logic in
isolation, and the org-settings column/field have zero dependency on #229 and are immediately
actionable. Story #320 (`specs/095-trigger-source-vocab/`) is a softer dependency — needed for a
real no-stable-id source to exist in production, not for any task in this list to compile or test.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)

## Phase 1: Setup

- [ ] T001 Add `alertCorrelationWindowSeconds Int?` to the `Organization` model in
  `libs/persistence/prisma/schema.prisma` (mirrors `guestJoinEnabled`/
  `onCallHandoffWarningMinutes` exactly — nullable, no default at the column level, platform
  default applied at read time per research.md R5) and generate migration
  `libs/persistence/prisma/migrations/<next-free>_alert_correlation_window/migration.sql`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure every user story's tests exercise.

- [ ] T002 [P] Create the pure correlation-key derivation function
  `correlationKey(tenantId, source, entity, severity): string` in
  `libs/triggers/src/correlation-key.ts` per data-model.md (sha256 of
  `${tenantId}:${source}:${entity.kind}:${entity.id}:${severity}`), no I/O.
- [ ] T003 [P] Unit tests for T002 in `libs/triggers/test/correlation-key.spec.ts`: same inputs
  produce the same key; a no-identity entity/severity pair still produces a stable key; two
  different `entity.id` values never produce the same key; two different `severity` values for
  the same entity never produce the same key (this is the SC-005 stress case named in spec.md
  User Story 3 Scenario 2 — write it here, not as a second resolution mechanism).
- [ ] T004 Create `AlertCorrelationService` skeleton in
  `apps/core-api/src/triggers/alert-correlation.service.ts`: Redis client created on first use
  from `AppConfigService.redisUrl` (mirrors `SloBurnRateCache`'s connection lifecycle exactly,
  including `OnModuleDestroy` cleanup), with the three contract methods (`findOrClaim`, `resolve`,
  `relink`) stubbed to throw `not implemented` — this task is the module wiring only.
- [ ] T005 Register `AlertCorrelationService` as a provider in `TriggersModule`
  (`apps/core-api/src/triggers/triggers.module.ts`) so it is independently unit-testable before
  anything calls it.

**Checkpoint**: Foundation ready — user story implementation can now begin.

---

## Phase 3: User Story 1 - A no-stable-id source's flapping alert still lands on one incident (Priority: P1) 🎯 MVP

**Goal**: A no-stable-id trigger attaches to the correlation window's existing open incident
instead of opening a new one; the window bound and the closed-incident case both hold.

**Independent Test**: Per spec.md — two deliveries seconds apart with a matching correlation key
and no stable id produce one incident with a visible suppression; the same key after the window
elapses, or after the incident is closed, produces a new incident.

### Tests for User Story 1

- [ ] T006 [P] [US1] Integration test in
  `apps/core-api/test/integration/alert-correlation.integration-spec.ts`: a no-stable-id trigger
  with no existing correlation match opens exactly one incident and claims the Redis key
  (contracts/alert-correlation.md Shared Invariant #1).
- [ ] T007 [P] [US1] Integration test (same file): a second delivery with a matching correlation
  key, incident still open, attaches via `trigger.refired` — no second incident, re-fire count 2,
  and no `status.changed` event is appended by the attach (Shared Invariant #2, SC-001, FR-009's
  second clause — found missing explicit coverage during `/speckit.analyze` and folded in here
  rather than left implicit).
- [ ] T008 [P] [US1] Integration test (same file): ten identical deliveries within the window
  produce one incident and nine `trigger.refired` events, all visible on that incident's timeline
  (SC-001 exactly as stated).
- [ ] T009 [P] [US1] Integration test (same file): a delivery arriving after the configured window
  has elapsed opens a new incident even though the prior one is still open (Shared Invariant #4,
  spec.md User Story 1 Scenario 3).
- [ ] T010 [P] [US1] Integration test (same file): the incident from T006 is closed, then the same
  correlation key fires again — a new incident opens with `previousIncidentId` (068's own field)
  pointing at the closed one, and the Redis key is repointed via `relink` (Shared Invariant #5,
  spec.md User Story 1 Scenario 4).

### Implementation for User Story 1

- [ ] T011 [US1] [BLOCKED: #229] Implement `AlertCorrelationService.findOrClaim` in
  `apps/core-api/src/triggers/alert-correlation.service.ts`: `SET correlation:<tenantId>:<key>
  "pending:<requestId>" NX PX <windowMs>`; on NX failure, `GET` the value — a real incident id
  returns `{kind:'attach', incidentId}` after confirming the incident is open (reusing 068's own
  `isIncidentOpen` helper, per contracts/alert-correlation.md), a `pending:` value triggers a
  short bounded poll/backoff before falling back to `{kind:'new'}` on timeout (data-model.md
  decision table). Depends on T004.
- [ ] T012 [US1] Implement `AlertCorrelationService.resolve` and `.relink` (`SET ... KEEPTTL`
  overwrite of a placeholder or an existing resolved key, per data-model.md) in the same file.
  Depends on T011.
- [ ] T013 [US1] [P] Implement window resolution: read `Organization.alertCorrelationWindowSeconds`
  (falling back to the platform default constant, e.g. 300, defined alongside the service per
  research.md R5) in `apps/core-api/src/triggers/alert-correlation.service.ts`. Depends on T001.
- [ ] T014 [US1] [BLOCKED: #229] Wire `AlertCorrelationService` into `TriggersService.ingest()`'s
  no-fingerprint skip branch in `apps/core-api/src/triggers/triggers.service.ts`, per
  contracts/alert-correlation.md: call `findOrClaim` only when 068's own fingerprint computation
  yielded no value; on `{kind:'attach'}` call 068's `bumpRefireCount(org, incidentId,
  correlationKey)` instead of creating a new incident; on `{kind:'new'}` create the incident as
  today and call `resolve`/`relink` afterward with the created incident's id. Depends on T011,
  T012, T013, and on story #229 having landed `bumpRefireCount`/the fingerprint skip branch.
- [ ] T015 [US1] Run T006–T010 against the implementation from T011–T014 and confirm all pass.

**Checkpoint**: User Story 1 is fully functional and independently testable once #229 lands.

---

## Phase 4: User Story 2 - Correlation degrades safely when Redis is unavailable (Priority: P1)

**Goal**: A coordination-store outage never blocks ingest; it only degrades dedup accuracy.

**Independent Test**: Per spec.md — with the coordination store unreachable, a no-stable-id
trigger still creates an incident and the degradation is logged, not surfaced as a failure.

### Tests for User Story 2

- [ ] T016 [P] [US2] Integration test in `alert-correlation.integration-spec.ts`: with the Redis
  client pointed at an unreachable address, `findOrClaim` returns `{kind:'unavailable'}` rather
  than throwing (Shared Invariant #7, SC-004).
- [ ] T017 [P] [US2] Integration test (same file): with Redis unreachable, ingesting a no-stable-id
  trigger still creates an incident and the request does not error (SC-004, spec.md User Story 2
  Scenario 1).
- [ ] T018 [P] [US2] Integration test (same file): Redis recovers mid-suite; the next delivery for
  the same correlation key correlates normally with no manual intervention (spec.md User Story 2
  Scenario 2).

### Implementation for User Story 2

- [ ] T019 [US2] Wrap every `ioredis` call in `AlertCorrelationService` (`findOrClaim`, `resolve`,
  `relink`) in a try/catch that returns/no-ops rather than throwing, logging the degradation once
  per occurrence at `warn` level (not per-request-in-a-retry-storm, per data-model.md's explicit
  note about avoiding feature 040's log-volume feedback loop). Depends on T011, T012.
- [ ] T020 [US2] [BLOCKED: #229] Confirm `TriggersService.ingest()`'s call site (T014) treats
  `{kind:'unavailable'}` identically to `{kind:'new'}` — same code path, no special case — and add
  an explicit assertion of that in T014's implementation or a dedicated small test. Depends on
  T014, T019.
- [ ] T021 [US2] Run T016–T018 and confirm all pass.

**Checkpoint**: User Stories 1 and 2 both work independently.

---

## Phase 5: User Story 3 - Two distinct no-stable-id outages never collide (Priority: P1)

**Goal**: Dedup never over-groups two genuinely different problems from the same source.

**Independent Test**: Per spec.md — two no-stable-id deliveries with different resolved entities
in the same window open two distinct incidents.

### Tests for User Story 3

- [ ] T022 [P] [US3] Integration test in `alert-correlation.integration-spec.ts`: two no-stable-id
  deliveries with different resolved entities, same window, open two distinct incidents (Shared
  Invariant #6, SC-005, spec.md User Story 3 Scenario 1).
- [ ] T023 [P] [US3] Structural regression test in the same file (or a small dedicated spec):
  construct a `NormalizedTrigger` for which 068's own fingerprint computation yields a value, and
  assert `AlertCorrelationService.findOrClaim` is never called for it — enforced by a spy/mock on
  the service, not by re-deriving the fingerprint logic (SC-006, FR-001). `[BLOCKED: #229]`
  pending the real fingerprint computation existing to construct the positive case against.

- [ ] T023a [P] [US3] Regression test in the same file: a `manual` or `edge-investigation`
  `NormalizedTrigger` (source-tagged, no provider identity by definition) never invokes
  `AlertCorrelationService.findOrClaim` — enforced by the same spy/mock approach as T023 (FR-011;
  found missing explicit coverage during `/speckit.analyze` — the spec's Edge Cases named this but
  no task tested it — added rather than left implicit).
- [ ] T023b [P] [US3] Integration test in the same file: two organizations that would independently
  compute the identical correlation-key material (same source/entity/severity values) never
  attach to each other's incidents — asserted by checking Redis key namespacing includes
  `tenantId` and by an end-to-end two-tenant delivery producing two incidents, one per tenant
  (FR-012, Shared Invariant #7 in contracts/alert-correlation.md's original list was mislabeled as
  the Redis-unreachable case — this is a distinct invariant, renumbered to #9 in that doc; found
  missing explicit task coverage during `/speckit.analyze`).

### Implementation for User Story 3

- [ ] T024 [US3] Verify (no code change expected — this is a proof task): T014's ordering already
  guarantees T023's requirement by construction, since the correlation call site sits strictly
  inside 068's own "no fingerprint" branch (research.md R6). If T014's implementation instead adds
  a second, independent has-an-id check, fix it here so there is exactly one place that decides.
  Depends on T014.
- [ ] T025 [US3] Run T022–T023 and confirm all pass.

**Checkpoint**: All three user stories are independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T026 [P] Two-replica concurrency integration test in `alert-correlation.integration-spec.ts`,
  reusing `startRealtimeStack()` (`apps/core-api/test/integration/bootstrap.ts`, the same
  two-Nest-instances-sharing-one-Redis harness feature 048/story #093 already established): N
  concurrent deliveries for the same correlation key, split across the two instances, produce
  exactly one incident with an accurate re-fire count (SC-002, Shared Invariant #3).
- [ ] T027 [P] Admin-gated settings surface: add `alertCorrelationWindowSeconds` to the existing
  organization-settings PATCH route (resolve its exact current file/path by grep at
  implementation time — plan.md names it provisionally as
  `apps/core-api/src/triggers/triggers.controller.ts` or `integrations.controller.ts`), same
  guard chain and audit posture as `guestJoinEnabled`/`onCallHandoffWarningMinutes`.
- [ ] T028 [P] Regression check: `apps/core-api/test/integration/triggers*.integration-spec.ts`
  and (once #229 lands) `fingerprint-dedup.integration-spec.ts` pass with an unmodified `git diff`
  — this feature only ever activates on inputs already classified as "no fingerprint."
- [ ] T029 Walk through `quickstart.md`'s manual smoke test end-to-end once #229 and #320 are both
  merged; fix any drift between the documented steps and the real route paths/config field names.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup (T001 only for T013's later read, not for T002/T003
  which are independent). Blocks all user stories' implementation tasks (not their test-writing).
- **User Stories (Phase 3-5)**: Tests (T006-T010, T016-T018, T022-T023) can be written as soon as
  Phase 2 lands, since they exercise the contract, not the (still #229-blocked) integration point.
  Implementation tasks that touch `ingest()` stay `[BLOCKED: #229]` regardless of phase.
- **Polish (Phase 6)**: T026-T028 depend on the relevant story's implementation; T029 depends on
  everything, including external stories #229/#320.

### User Story Dependencies

- **User Story 1 (P1)**: The core mechanism — everything else extends it.
- **User Story 2 (P1)**: Extends US1's `AlertCorrelationService` with fail-open error handling;
  not independently buildable before US1's skeleton (T004) exists, but independently testable
  once it does.
- **User Story 3 (P1)**: A proof/regression concern over US1's own ordering (T014) — no new
  production code of its own beyond T023's spy-based test.

### Parallel Opportunities

- T002, T003 (pure function + its tests) in parallel with T001 (migration) — different files, no
  shared dependency.
- T006-T010 (US1 tests) can all be written in parallel — same file, but independent test bodies
  with no shared mutable state until they're actually run.
- T016-T018 (US2 tests) and T022-T023 (US3 tests) in parallel with each other once Phase 2 lands.
- T026-T028 (Polish) in parallel with each other.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (T001) + Phase 2 (T002-T005).
2. Complete Phase 3 (US1) — blocked on #229 for T011/T014/T015, but T006-T010's test bodies and
   T012/T013 are actionable today.
3. **STOP and VALIDATE** once #229 lands: run T015.

### Incremental Delivery

1. Setup + Foundational → pure correlation-key function and service skeleton ready today.
2. US1 lands the moment #229 merges → MVP.
3. US2 (fail-open) and US3 (no-collision proof) layer on with no further external dependency.
4. Polish once all three stories are green.
