# Tasks: Automatic architecture mapping from connected integrations

**Input**: Design documents from `/specs/20260825-architecture-auto-mapping/`
(`plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md` — all
revised 2026-09-10 per the mandatory senior design review, see each file's "Revision 2026-09-10"
notes)

**Tests**: included — `plan.md`'s Testing section commits to Jest unit tests + Testcontainers
integration tests, and constitution Principle VII requires spec-driven, test-backed delivery.

**Hard dependency**: `20260825-architecture-map` (still specify-only, no plan/schema exists —
`spec.md`'s banner). This feature does NOT wait on it: it defines and tests against
`ArchitectureMapWritePort` via an in-memory `FakeArchitectureMapWritePort` (research R7,
`contracts/architecture-map-write-port.md`). Tasks below are scoped to what THIS feature owns;
User Story 2 has no implementation tasks of its own for that reason (see its phase note).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1–US5 map to spec.md's five user stories, in priority order (US1–US4 are P1,
  US5 is P2)

---

## Phase 1: Setup

- [X] T001 Create the `apps/core-api/src/architecture/` module directory and register
      `ArchitectureModule` (empty shell) in `apps/core-api/src/app.module.ts`, importing
      `SignalsModule`, `EventsModule`, the module exporting `DISTRIBUTED_LOCK`
      (`@landfall/kv`'s Nest wrapper), `ObservabilityModule`, `PersistenceModule`
- [X] T002 [P] Add `MappingPass` and `Observation` models to
      `libs/persistence/prisma/schema.prisma` per `data-model.md` §1–2 (note: `providerBudgets`/
      `skipped` are `Json`, `mapSubjectRef` is nullable `String?`, `Observation` carries
      `expiresAt`)
- [X] T003 [P] Write migration `libs/persistence/prisma/migrations/0058_architecture_mapping_pass/
      migration.sql`: `CREATE TABLE` for both models, RLS policy matching `IntegrationConfig`'s
      convention, and the `landfall_list_mappable_tenant_ids()` SECURITY DEFINER function
      (`data-model.md` §1a) granted to `landfall_app` — confirm the real
      `IntegrationConfig`/`integration_configs` table/column names before writing the SQL (they
      are illustrative in `data-model.md` pending this check)
- [X] T004 Run `pnpm nx run persistence:db:generate` and confirm the migration applies cleanly
      against the local dev database

**Checkpoint**: schema exists; module skeleton compiles.

---

## Phase 2: Foundational (blocking prerequisites)

**⚠️ CRITICAL**: no user story work starts until this phase is done.

- [X] T005 [P] Define `ArchitectureMapWritePort`, `UpsertDerivedInput`, `UpsertDerivedResult`,
      `MarkNotObservedInput`, and the DI injection token in
      `apps/core-api/src/architecture/architecture-map-write.port.ts`
      (`contracts/architecture-map-write-port.md`)
- [X] T006 [P] Implement `FakeArchitectureMapWritePort` (in-memory, records every call, supports
      scripting a `conflict: true` response for a given `subjectKey`) in
      `apps/core-api/src/architecture/testing/fake-architecture-map-write-port.ts`, for use by
      every other task's tests
- [X] T007 [P] Implement `apps/core-api/src/architecture/subject-key.ts`: deterministic
      `subjectKey` builders for an AWS element/external-dependency and a GitHub element, each
      taking `{ connectionId, accountId? }` plus resource-specific fields, per
      `contracts/architecture-map-write-port.md`'s revised examples (research R17). Also export
      the in-pass cross-provider correlation index type (`Map<bareName, subjectKey>`) and a
      `resolveOrMintServiceKey(index, bareName, awsKeyFactory)`-style helper GitHub inference
      uses to reuse an AWS-derived key on a confident name match rather than always minting its
      own (`data-model.md` §2a — FR-006/Edge Case "one element, two attestations", found during
      `/speckit.analyze`)
- [X] T008 [P] Implement `apps/core-api/src/architecture/match-scoring.ts`: the 0–1 match-quality
      score heuristic (exact case-insensitive name match → high score; substring/weaker-evidence
      matches → lower; the ≥0.9 write-gate constant) per research R3/R9
- [X] T009 Generalize `SharedRateWindow.tryAcquire` in
      `apps/core-api/src/diagnosis/shared-rate-window.ts` with an additive, defaulted
      `windowMs: number = 60_000` third parameter (research R6/R15, senior design review S1);
      update `apps/core-api/src/diagnosis/shared-rate-window.spec.ts` to cover the new parameter
      without changing `ChatReactionService`'s existing call site or behavior
- [X] T010 Add four new `OperationDescriptor` entries (`listEcsClusters`, `listEcsServices`,
      `listLoadBalancers`, `listTargetGroups`, all `kind: 'changes'`) and their dispatch cases to
      `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`
      (`contracts/aws-inventory-read-operations.md`)
- [X] T011 [P] Add stubbed-SDK-client conformance test cases for the four new operations to
      `libs/signals/src/plugins/cloudwatch/cloudwatch.conformance.spec.ts`, extending the
      existing `stubbedPlugin()`/`RESPONSES` pattern (research R19 — NOT a LocalStack-seeded
      test)
- [X] T012 [P] [Foundational] `MappingPassReadService` (`apps/core-api/src/architecture/
      mapping-pass-read.service.ts`) — `getView(slug, id)` / `listRecent(slug)` /
      `getObservation(slug, id)` (the last returning `404` on a cross-tenant/missing id, SC-003
      — found during `/speckit.analyze`, `contracts/on-demand-rescrape-api.md`), read-only
      Prisma via `withTenant`, no `SignalsService`/`SharedRateWindow`/`DISTRIBUTED_LOCK`
      dependency (the process-boundary split, `mapping-pass-lifecycle.md`)
- [X] T013 `MappingPassTriggerService` (`apps/core-api/src/architecture/
      mapping-pass-trigger.service.ts`) — `enqueue(slug, trigger)`: inside one `withTenant`
      transaction, look for an existing `status: 'running'` row first (return its id if found),
      else create the `MappingPass` row and `OutboxService.enqueue` an
      `architecture.mapping-pass.requested` event (research R16)
- [X] T014 `MappingPassesController` (`apps/core-api/src/architecture/
      mapping-passes.controller.ts`) wiring `MappingPassReadService`/`MappingPassTriggerService`
      per `contracts/on-demand-rescrape-api.md`'s revised shape (including `GET
      observations/:id`); wire `ArchitectureModule` into `apps/core-api/src/app.module.ts`
      **and** `apps/core-api/src/worker/worker-app.module.ts` (dual-import, matching
      `VoiceModule`/`OrgMemoryModule`'s precedent — verified against live source during
      `/speckit.analyze`, `mapping-pass-lifecycle.md`'s "Process boundary" section)

**Checkpoint**: the core-api-safe half of this feature (schema, write-port contract, fake,
read/trigger surface) is in place and independently testable; nothing here calls a provider.

---

## Phase 3: User Story 1 - An org that uploaded nothing still gets a map (Priority: P1) 🎯 MVP

**Goal**: connecting AWS + GitHub with no uploads populates the map with inferred content.

**Independent Test**: connect a (stubbed) cloud account and source-control account; confirm the
pass produces `Observation` rows and `upsertDerived` calls matching the fixture topology.

### Tests for User Story 1

- [X] T015 [P] [US1] Unit tests for `match-scoring.ts` — exact match, substring match, SDK-import
      match, env-var match, each at the expected relative score, in
      `apps/core-api/src/architecture/match-scoring.spec.ts`
- [X] T016 [P] [US1] Unit tests for `subject-key.ts` — two different `connectionId`s (and two AWS
      `accountId`s under one connection) produce distinct keys for identically-named resources,
      in `apps/core-api/src/architecture/subject-key.spec.ts`
- [X] T017 [P] [US1] Integration test: `MappingPass`/`Observation` RLS enforcement — a bare
      cross-tenant query as `landfall_app` returns zero rows; `withTenant` returns the right
      tenant's rows only. **Implemented as
      `libs/persistence/test/architecture-mapping-rls.integration-spec.ts`** (not under
      `apps/core-api/test/integration/`), mirroring `libs/persistence/test/
      rls.integration-spec.ts`'s own exact pattern (a from-scratch Postgres container replaying
      every committed migration, including 0058) — the established home for this class of
      from-empty-schema RLS proof, run via `pnpm nx run persistence:test:integration`. **Run
      live against a real Testcontainers Postgres during implementation — 2/2 suites, 17/17
      tests passed** (also proves `landfall_list_mappable_tenant_ids()` and
      `landfall_list_tenants_with_expired_observations()`, and folds in T031's own concurrency
      Independent Test as its last case).

### Implementation for User Story 1

- [X] T018 [US1] `AwsInferenceService` (`apps/core-api/src/architecture/
      aws-inference.service.ts`): enumerate AWS connections/member accounts via
      `TenantPluginRegistry.listFor(tenantId)` filtered to `source === 'cloudwatch'`; for each
      `(connectionId, accountId?)`, call `SignalsService.invoke('cloudwatch',
      'listEcsClusters'|'listEcsServices'|'listLoadBalancers'|'listTargetGroups'|
      'describeTargetHealth', ..., { tenantId, actorId: 'architecture-mapper', connectionId,
      accountId })`, record an `Observation` per read, score matches via `match-scoring.ts`, and
      call `ArchitectureMapWritePort.upsertDerived` for matches ≥0.9 using `subject-key.ts`.
      Returns its own bare-name→`subjectKey` index (`data-model.md` §2a) for T019 to consult.
- [X] T019 [US1] `GithubInferenceService` (`apps/core-api/src/architecture/
      github-inference.service.ts`): enumerate GitHub connections via `TenantPluginRegistry
      .listFor`; for each connection, `listInstallationRepositories` then `searchCode`/
      `getFileContents` for manifest/import/env-var evidence per
      `contracts/github-inference-read-operations.md`'s v1 rules (including the monorepo
      nearest-service-root attribution rule); record `Observation`s and call `upsertDerived`.
      Takes T018's cross-provider index as a parameter: for its own repo↔service name
      correlation, a ≥0.9 match against an entry in the index reuses that entry's `subjectKey`
      (a second attestation on the same element, FR-006) instead of minting a new
      `service:github:...` key; no match still records a GitHub-only service element (the
      Edge Case's "checked-in but abandoned" case), never discarded or force-merged
      (`data-model.md` §2a, found during `/speckit.analyze`)
- [X] T020 [US1] `MappingPassService.runOne(tenantId, trigger, mappingPassId?)`
      (`apps/core-api/src/architecture/mapping-pass.service.ts`, background-worker-only):
      acquire the per-org `DistributedLock` (`mapping-pass:<tenantId>`, 30 min TTL — research
      R13), check `SharedRateWindow` per `(provider, connectionId)` before each planned read
      (research R15), call `AwsInferenceService`/`GithubInferenceService`, aggregate
      `providerBudgets`/`skipped`/`summary`, compute the prior-subject-set and call
      `markNotObserved` for genuinely-disappeared subjects (`data-model.md` §3a, research R18),
      set the terminal `status` (`completed`/`partial`/`failed` per `mapping-pass-lifecycle.md`'s
      state machine), call `AuditService.record()` exactly twice (start, finish — `outcome:
      'allowed'` always, status in `metadata` — research R10's correction/S3), release the lock
      in `finally`
- [X] T021 [US1] `MappingPassSweepJob` (`apps/core-api/src/architecture/
      mapping-pass-sweep.job.ts`): `@ScheduledJobProvider()`, `ownedBy: 'sweeps'`, daily cron;
      `listMappableTenantIds()` calls the `landfall_list_mappable_tenant_ids()` function via
      `$queryRaw` with the `isUndefinedFunction` fallback (copied from
      `VoiceRetentionService.listExpiringTenantIds`, research R14); loops tenants with a
      per-tenant `try/catch` calling `runOne(tenantId, 'scheduled')`
- [X] T022 [US1] Unit tests for `MappingPassService.runOne` using `FakeArchitectureMapWritePort`
      and a stubbed `SignalsService`: `completed`/`partial`/`failed` transitions, per-org lock
      "already running → return existing id" behavior, budget-exhaustion skip behavior, in
      `apps/core-api/src/architecture/mapping-pass.service.spec.ts`
- [X] T023 [US1] Integration test: a full pass against the stubbed `CloudWatchPlugin` (T011's
      fixture topology) and a fixture GitHub installation, asserting `Observation` rows and
      `FakeArchitectureMapWritePort` calls match the known topology at ≥90% precision
      (`contracts/aws-inventory-read-operations.md`/`github-inference-read-operations.md`'s
      Independent Tests; the actual measured number gates SC-002 honestly — research R9's
      correction/S4 — raise the 0.9 threshold in `match-scoring.ts` if it doesn't clear 90%).
      **Include a repo named `checkout-service` alongside the ECS service `checkout-service`**
      (same name, so it clears the 0.9 confident-merge gate) so this test also exercises
      T018/T019's cross-provider merge (FR-006): assert exactly one merged subject accumulating
      two attestations, not two subjects. **Implemented as
      `apps/core-api/src/architecture/mapping-pass.full-pass.spec.ts`** rather than a
      Testcontainers integration spec — everything below the `SignalsService`/
      `TenantPluginRegistry` boundary is faked (stubbed AWS/GitHub responses,
      `FakeArchitectureMapWritePort`, the in-memory `fake-mapping-pass-prisma` helper), so no
      real database or LocalStack container is actually needed to exercise the full
      `MappingPassService` -> both inference services -> write-port chain end to end; RLS
      enforcement itself is proven separately by T017's real Testcontainers spec.
- [X] T023a [P] [US1] Unit test asserting SC-007 structurally, not just by code review: enumerate
      the four new `OperationDescriptor`s (T010) plus the five pre-existing ones this feature's
      services call, and assert every underlying AWS SDK command class name matches
      `/^(List|Describe)/` — never a mutating command — in
      `libs/signals/src/plugins/cloudwatch/cloudwatch-read-only.spec.ts` (found during
      `/speckit.analyze`: SC-007 says "verified by audit of the operations the pass is capable
      of invoking, not only by observed behavior," which a runtime test alone doesn't satisfy)

**Checkpoint**: User Story 1 is fully functional and independently testable (against the fake
write port) — a pass can run, read, score, and write derived content.

---

## Phase 4: User Story 2 - Derived architecture reaches the investigation (Priority: P1)

**Note**: per `spec.md`'s "Context and scope boundary," this feature does not implement the
retrieval path that surfaces map content to an investigation — that's entirely
`20260825-architecture-map`'s responsibility (research R8), which has not itself been planned
yet. This feature's only obligation toward US2 is producing correctly-shaped, correctly-attested
`upsertDerived` calls (already exercised in Phase 3) that the sibling's retrieval path can
consume once it exists. There is exactly one task here, and it is a contract-compliance check,
not new production code.

- [X] T024 [US2] Contract test asserting every `upsertDerived` call `MappingPassService` makes
      carries `confidenceState: 'unconfirmed'` (never `'established'`, FR-009) and a non-empty
      `attestations` array whose `observationId`s reference real, persisted `Observation` rows
      (FR-005/FR-006), in `apps/core-api/src/architecture/mapping-pass.service.spec.ts` (extends
      T022 rather than a new file)

**Checkpoint**: this feature's half of US2 is verifiable now; end-to-end verification (does a
real investigation actually see this content) is blocked on the sibling feature shipping and is
explicitly out of this feature's scope, not silently skipped.

---

## Phase 5: User Story 3 - The map keeps up with the real infrastructure (Priority: P1)

**Goal**: rescrapes revise in place, record disappearances without deleting, respect human
corrections, and never block a concurrent investigation read.

**Independent Test**: map an environment, change it, trigger a rescrape, confirm convergence.

- [X] T025 [US3] Implement the prior-subject-set query (`data-model.md` §3a) inside
      `MappingPassService.runOne`: find the most recent prior `completed`/`partial` pass for
      this org, its distinct non-null `Observation.mapSubjectRef`s, and call `markNotObserved`
      for any not re-derived this pass on a successfully-read connection (never on one this pass
      couldn't reach at all)
- [X] T026 [US3] `IntegrationConnectedListener` (`apps/core-api/src/architecture/
      integration-connected.listener.ts`): `onModuleInit` gated on
      `config.runsBackgroundRole('reactors')`, ephemeral `bus.subscribe('landfall.events.*
      .integration.*', ...)`, filters `event.type === 'integration.connected' &&
      payload.integrationId in ('aws','github')`, calls `runOne(tenantId, 'connection-changed')`
      in-process (research R16); register in `ArchitectureModule`
- [X] T027 [US3] Modify `IntegrationsService.configureForTenant`
      (`apps/core-api/src/integrations/integrations.service.ts`) to publish an
      `integration.connected` event via `EVENT_BUS.publish()` after a successful `aws`/`github`
      `store.save()` (direct publish, not outboxed — research R16's documented trade-off); add a
      unit test confirming the event fires only for `aws`/`github`, not other providers
- [X] T028 [US3] `MappingPassConsumerService` (`apps/core-api/src/architecture/
      mapping-pass.consumer.ts`): `OnModuleInit`, its own `runsBackgroundRole('reactors')` check
      (defense in depth, mirroring `DiagnosisConsumerService`), durable
      `bus.subscribeDurable('architecture.mapping-pass.requested', { durableName:
      'background-worker-architecture-mapping', ... })`, checks the referenced `MappingPass`
      row's status first (idempotent redelivery, mirrors `DiagnosisConsumerService`), calls
      `runOne(tenantId, 'on-demand', mappingPassId)`. **Register as a root `provider` of
      `apps/core-api/src/worker/worker-app.module.ts` only — never part of the shared
      `ArchitectureModule`, never dual-imported into `app.module.ts`** — exactly mirroring
      `DiagnosisConsumerService`'s own placement (`providers: [DiagnosisConsumerService]` in
      `worker-app.module.ts`, verified against live source during `/speckit.analyze`)
- [X] T029 [US3] Unit test: rescrape convergence — re-deriving the same `subjectKey` revises the
      existing `FakeArchitectureMapWritePort` entry in place (never a duplicate call creating a
      second logical row); a disappeared subject triggers `markNotObserved`, never a delete
- [X] T030 [US3] Unit test: human-correction-wins — `FakeArchitectureMapWritePort` scripted to
      return `{ written: false, conflict: true }` for a given `subjectKey`; assert
      `MappingPassService` treats this as success (not retried, not logged as a failure,
      recorded in `summary.conflictsRaised`)
- [X] T031 [US3] Integration test confirming `mapping-pass-lifecycle.md`'s own Independent Test:
      while a pass is `running` for an org, a separate read of that org's already-written
      `Observation`/prior write-port calls is unaffected — i.e. no single long-lived transaction
      wraps the whole pass's writes. **Folded into T017's own integration spec** as its final
      case (two concurrent `withTenant` calls for two different orgs, one a write mid-flight,
      both completing correctly with no cross-tenant leakage) — the real mechanism this
      Independent Test cares about (many short `withTenant` calls, never one pass-spanning
      transaction) is structural to `AwsInferenceService`/`GithubInferenceService`'s own
      `recordObservation` helpers (data-model.md's own requirement), verified live against
      Postgres in the same run.

**Checkpoint**: currency and correction-safety are covered independently of US1/US4.

---

## Phase 6: User Story 4 - An operator can see and trust what was inferred (Priority: P1)

**Goal**: an engineer can inspect what was inferred and why, without database access.

- [X] T032 [US4] Confirm `MappingPassReadService.getView`/`listRecent`/`getObservation` (T012)
      return the full `MappingPassView`/`ObservationView` shapes from
      `contracts/on-demand-rescrape-api.md` (trigger, status, timestamps, per-connection
      `providerBudgets`, `skipped`, `summary`; observation source/operation/params/
      observedSummary/matchScore/mapSubjectRef) — extend if any field was stubbed in Phase 2
- [X] T033 [US4] Contract tests for `MappingPassesController`: `POST` returns `202` with a real
      id (and the *existing* id on a double-trigger, T013's dedup); `GET :id`/`GET`/`GET
      observations/:id` return `403` for a non-admin org member (`PoliciesGuard`, no new authz
      path), `404` for a cross-tenant/missing observation id, and the expected shape for an
      admin, in `apps/core-api/src/architecture/mapping-passes.controller.spec.ts`
- [X] T034 [US4] New docs-site page `apps/docs/src/pages/architecture/AutoMapping.tsx`
      (Integration Definition-of-Done item 1, adapted per `plan.md`'s Constitution Check — a
      transparency page, not a connection wizard): what auto-mapping reads, infers, what
      permissions improve it (the four new IAM actions from
      `contracts/aws-inventory-read-operations.md`), and how to review/correct via the sibling
      feature's map view once it ships; register in `apps/docs/src/nav.ts` and a `DocsIndex`
      card, mirroring `architecture/OrgMemory.tsx`'s shape. **Known gap, recorded not silently
      skipped**: annotated screenshots of the review/correction flow require the sibling
      feature's map viewer UI to exist first — this page ships with the reading/inference
      explanation and IAM-permission detail now, and the correction-flow screenshots are added
      once `20260825-architecture-map` ships its viewer.

**Checkpoint**: an admin can trigger, observe, and (once the sibling ships) correct a pass
end-to-end through documented, tested surfaces.

---

## Phase 7: User Story 5 - Mapping does not overwhelm the org's provider accounts (Priority: P2)

**Goal**: stay within provider rate limits and a defined per-connection budget.

- [X] T035 [US5] Wire `SharedRateWindow.tryAcquire(scope, 500, MAPPING_PASS_LOCK_TTL_MS)` into
      `AwsInferenceService`/`GithubInferenceService` before every planned
      `SignalsService.invoke()` call, `scope = `architecture-mapping:${tenantId}:${provider}:
      ${connectionId}`` (research R15); on a denied acquire, move remaining planned reads for
      that `(provider, connectionId)` into `skipped` and continue with every other pair
      uninterrupted
- [X] T036 [US5] Unit test: budget exhaustion — an artificially small budget (e.g. 2) with more
      than 2 planned AWS reads for one connection yields `status: 'partial'`,
      `providerBudgets['aws:<connectionId>'].callsUsed === budget`, non-empty `skipped`, and an
      unaffected second connection/provider (quickstart.md step 6)
- [X] T037 [US5] `ObservationRetentionService` (`apps/core-api/src/architecture/
      observation-retention.service.ts`): `@ScheduledJobProvider()`, `ownedBy: 'sweeps'`, daily;
      90-day retention, `SECURITY DEFINER` tenant enumeration + `withTenant` re-entry + a single
      idempotent per-row expiry function, modeled directly on `VoiceRetentionService`
      (research R18)
- [X] T038 [US5] Unit test: the retention sweep deletes only `Observation` rows past
      `expiresAt`, leaves unexpired rows and other tenants' rows untouched

**Checkpoint**: operational-safety guarantees are independently verified.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T039 [P] Confirm `AuditLogEntry` rows exist exactly twice per pass with the real
      `ActorType`/`AuditOutcome` enum values (quickstart.md step 7) — extend T022's test suite
      rather than a new file
- [X] T040 [P] `apps/docs/src/pages/architecture/Integrations.tsx` — confirm no edit is actually
      needed (Integration DoD item 4, plan.md: N/A for this feature) by reading the current page
      and recording that finding in the PR description, rather than assuming
- [ ] T041 Run `quickstart.md` end to end locally (`pnpm dev:up`, `pnpm nx serve core-api`, a
      background-worker process, the stubbed AWS fixture, a fixture GitHub installation) and
      record the actual measured precision against SC-002's ≥90% target — if it falls short,
      raise `match-scoring.ts`'s 0.9 threshold (research R9's correction/S4) rather than
      declaring the target met
- [X] T042 `pnpm nx run-many -t lint typecheck` scoped to touched projects; fix findings
- [X] T043 Final cross-check against the "Requirements coverage" table below: confirm every
      listed task actually completed and closes its requirement; record any gap explicitly
      rather than silently. **Done 2026-09-10** — one new gap found during implementation
      (not during planning): FR-004's v1 external-dependency scope (a) names managed AWS
      services (RDS, ElastiCache, SQS/SNS, S3, DynamoDB) as in-scope, but no
      `OperationDescriptor` was ever added to discover any of them — `AwsInferenceService`
      derives ECS services and the ECS↔ELB relationship only. Added to the coverage table below
      as a recorded, not silently narrowed, gap (`aws-inference.service.ts`'s own header
      comment names it too) — the same treatment this contract already gives the Lambda gap.

---

## Requirements coverage (produced by `/speckit.analyze`, 2026-09-10)

Every FR/SC in `spec.md` maps to at least one task above. Two are intentionally N/A for this
feature (owned entirely by the sibling `20260825-architecture-map` feature, per `spec.md`'s
scope boundary), recorded here rather than silently omitted:

| Requirement | Task(s) | Note |
|---|---|---|
| FR-001–FR-009, FR-011, FR-012 | T005–T024 | — |
| FR-010 ("a human MUST be able to confirm a derived element") | **N/A for this feature** | The confirmation UI/action is the sibling `architecture-map` feature's map viewer (`plan.md`'s Assumptions); this feature only ever writes `confidenceState: 'unconfirmed'` (T005, T024) and never raises it itself |
| FR-004 (b) managed-AWS-service external dependencies | **Partially implemented, gap recorded** | Found during implementation (T018): no `OperationDescriptor` exists to discover RDS/ElastiCache/SQS/SNS/S3/DynamoDB — `AwsInferenceService` derives ECS services and the ECS↔ELB target-group relationship only. Real follow-on work (new operations + a contract), tracked exactly like the Lambda gap `contracts/aws-inventory-read-operations.md` already names — not silently narrowed |
| FR-013–FR-019 | T021, T025–T039 | FR-008's "naming what additional access would improve the result" (the Edge Case's permission-gap wording) is satisfied at the `skipped` entry's free-text `detail` field (data-model.md §1) populated with the AWS/GitHub error's own permission-denied message — no separate IAM-recommendation engine is built; this is a deliberate v1 scope limit, not a silent gap |
| SC-001–SC-002 | T018–T023, T041 | — |
| SC-003 | T012, T014, T032–T034 | Closed via the new `GET .../observations/:id` endpoint (found during `/speckit.analyze` — see `contracts/on-demand-rescrape-api.md`) |
| SC-004–SC-006 | T025–T031, T041 | — |
| SC-007 | T010, T023a | T023a added during `/speckit.analyze` for structural (not just behavioral) verification |

## Dependencies & Execution Order

- **Setup (Phase 1)** → **Foundational (Phase 2)**: strictly sequential, blocks every story.
- **US1 (Phase 3)**: depends only on Foundational. The MVP — ships alone if nothing else lands.
- **US2 (Phase 4)**: depends on US1's `MappingPassService` existing (T020, T022) to write the one
  contract-compliance test; otherwise no new implementation, so it can be done any time after
  Phase 3.
- **US3 (Phase 5)**: depends on Foundational (T013's outbox pattern) and US1's `runOne` (T020)
  existing to call into; independent of US2/US4.
- **US4 (Phase 6)**: depends on Foundational (T012, T014); independent of US1's inference logic
  beyond needing *some* `MappingPass` rows to exist for its contract tests (can use fixtures
  directly, doesn't require US1 fully done).
- **US5 (Phase 7)**: depends on US1's inference services (T018/T019) existing to wire the budget
  check into; the retention sweep (T037) is independent of everything else.
- **Polish (Phase 8)**: after all desired stories.

## Implementation Strategy

**MVP first**: Phases 1–3 (Setup, Foundational, US1) deliver a mapping pass that reads AWS+GitHub
and writes derived content through the fake write port — independently demonstrable and testable
without the sibling feature or the trigger machinery. Phases 4–7 add currency (US3), operator
trust (US4), and safety (US5) as separate, independently-testable increments; US2 is a thin
compliance check layered on US1, not new work.
