# Tasks: A change-source port and a `change` capability

**Input**: Design documents from `/specs/077-change-source-capability/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/change-source-port.md, quickstart.md

**Tests**: Included — the spec's acceptance scenarios and success criteria (SC-001, SC-002, SC-004,
SC-005) are directly testable and the issue calls for structural tests (e.g. the hardcoded-literal
check), so test tasks are generated alongside implementation tasks.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent implementation
and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

---

## Phase 1: Setup

**Purpose**: No new project/dependency initialization is needed (zero new npm dependencies, no
new app/lib — plan.md Structure Decision). This phase is a baseline check only.

- [ ] T001 Confirm the current hardcoded-literal call sites match the design constraints before
      editing: `grep -rn "/landfall/deployments/" apps/ libs/` should show exactly
      `apps/core-api/src/incidents/watcher/watcher.types.ts`,
      `apps/core-api/src/dashboards/live-resource-catalog.ts`,
      `apps/core-api/src/diagnosis/live-data.ts`, and `libs/simulation/src/scenarios/cloudfront-5xx.ts`
      — record any drift from `spec.md`'s cited lines before proceeding.

**Checkpoint**: Baseline confirmed — proceed to Foundational.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The capability vocabulary entry and the port contract every user story depends on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 [P] Add `'change'` to the `Capability` union in `libs/integrations/src/types.ts:8`
      (`'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read' | 'change'`) — FR-001.
- [ ] T003 [P] Create `libs/integrations/src/change-source.ts` defining the `ChangeSourceRead`
      port interface (`getChanges(entity, window, ctx) => Promise<RawResult>`) and the
      `ChangeSourceQuery` config shape (`changeType`, `provider`, `query`), per
      `contracts/change-source-port.md` and `data-model.md` — FR-003. Export both from
      `libs/integrations/src/index.ts`.
- [ ] T004 Extend `apps/core-api/src/signals/tenant-credential-resolver.ts`'s
      `SOURCE_TO_INTEGRATION` map and its doc comment (currently "the ONLY place the two
      vocabularies meet", `tenant-credential-resolver.ts:43-45`) so change-source resolution
      reuses the same map and the same per-tenant resolver caching/fail-closed outcomes
      (not-configured / ambiguous / unknown-connection) — Decision 4, FR-012, FR-013. Update the
      comment to explicitly name change-source resolution as a second consumer, not leave it
      stale.
- [ ] T005 Define the `ChangeReadOutcome` discriminated result (`not-connected` | `degraded` |
      `answered`) described in `data-model.md`, as a small pure function/type alongside T003 or in
      `apps/core-api/src/signals/` (implementer's choice of exact file) — FR-007, FR-008.

**Checkpoint**: `change` capability exists, the port contract compiles, and resolution has
somewhere to plug into. User story implementation can now begin.

---

## Phase 3: User Story 1 - An organization sees whether it has a change source connected (Priority: P1)

**Goal**: The integrations listing can surface a `change`-capable adapter, and an organization with
none configured gets an explicit, distinguishable "not connected" state rather than silence.

**Independent Test**: Query `IntegrationRegistry.describe('change')` (the same mechanism behind
`GET /o/:slug/integrations?capability=change`) for an org with nothing configured vs. one with the
`aws` adapter configured — responses must differ.

### Implementation for User Story 1

- [ ] T006 [US1] Add `'change'` to the `aws` adapter's declared `capabilities` array in
      `libs/integrations/src/aws-adapter.ts` — FR-002. (The `aws` integration is what backs the
      CloudWatch-log-group `ChangeSourceRead` implementation, so it is the first adapter able to
      declare this honestly.)

### Tests for User Story 1

- [ ] T007 [P] [US1] Unit test in `libs/integrations/test/integrations.spec.ts` (or a new
      `change-capability.spec.ts` alongside it): `describe('change')` returns `[]` for a registry
      with no change-capable adapter registered, and includes the `aws` descriptor once its
      capabilities include `'change'` — asserting the two cases are distinguishable in shape, per
      spec Acceptance Scenario 1-2.

**Checkpoint**: User Story 1 is independently testable — the capability vocabulary works end to
end at the configuration-listing layer, with no dependency on the watcher/agent changes below.

---

## Phase 4: User Story 2 - A responder gets a truthful answer about correlated changes (Priority: P1)

**Goal**: Change correlation for an incident resolves through the organization's configured change
source (not a hardcoded literal or entity-kind gate), and the caller can always distinguish
not-connected / degraded / answered-with-changes / answered-with-none.

**Independent Test**: Run `WatcherService.evaluate()` for an incident on an entity kind other than
`cloudfront_distribution` with a registered `ChangeSourceQuery`, and confirm the read is driven by
that configuration, not a literal at the call site; separately confirm a degraded read is
observably distinct from "no change found."

### Implementation for User Story 2

- [ ] T008 [US2] Implement `CloudWatchLogChangeSource` (satisfies `ChangeSourceRead` from T003) in
      a new file `apps/core-api/src/incidents/watcher/cloudwatch-change-source.ts`, moving the
      existing `filterLogEvents` invocation + `findChangeLine` substring-match logic out of
      `watcher.service.ts` (currently `watcher.service.ts:219-275` / `:338-349`) into this
      implementation — no behavior change yet, purely a relocation behind the new port.
- [ ] T009 [US2] Replace the entity-kind gate in `apps/core-api/src/incidents/watcher/watcher.types.ts`
      (`monitoredForEntity`, `:110-121`, and `cloudfrontChangeSources`, `:93-102`) with a per-entity
      `ChangeSourceQuery` lookup table (Decision 3) — remove the
      `entity.kind === 'cloudfront_distribution'` branch entirely; the CloudFront/simulator entry
      becomes one registered entry among however many are configured, not a hardcoded fallback —
      FR-004, FR-005.
- [ ] T010 [US2] Update `WatcherService.evaluateChange` in
      `apps/core-api/src/incidents/watcher/watcher.service.ts:219-275` to: (a) resolve the
      `ChangeSourceQuery` for the entity via T009's lookup, (b) resolve the provider/connection via
      T004's extended resolver rather than the hardcoded `'cloudwatch'` literal, (c) call
      `CloudWatchLogChangeSource.getChanges` (T008) through that resolution, and (d) produce a
      `ChangeReadOutcome` (T005) so `not-connected` and `degraded` are distinguishable — appending
      `change.detected` only for `answered` with a match, exactly as today — FR-006, FR-007, FR-008.
- [ ] T011 [US2] Surface the `not-connected` outcome at the diagnosis agent's discovery port: add a
      `change`-capability check to `apps/core-api/src/signals/tenant-credential-resolver.ts`'s
      `configuredSources` (`:150-165`, the same method `TenantPluginRegistry.listFor` in
      `apps/core-api/src/signals/tenant-plugin-registry.ts:78-87` already consumes for telemetry)
      so an agent asking "what can I read?" sees `change` as explicitly not connected rather than
      silently absent — FR-007.
- [ ] T012 [US2] Remove the hardcoded `'deploy/changes': { logGroupName: '/landfall/deployments/web-edge' }`
      entry in `apps/core-api/src/dashboards/live-resource-catalog.ts:41` — route the
      `deploy/changes` resource key through the same T009/T010 resolution instead of a literal —
      FR-004, FR-011.
- [ ] T013 [US2] Remove the equivalent hardcoded change/deploy mapping in
      `apps/core-api/src/diagnosis/live-data.ts` (~`:60`) — route through the same resolution —
      FR-004, FR-011.
- [ ] T014 [US2] Register the simulator's existing `deployLogGroup`
      (`libs/simulation/src/scenarios/cloudfront-5xx.ts`, `deployLogGroup: '/landfall/deployments/web-edge'`)
      as an ordinary `ChangeSourceQuery` entry for the scenario's `cloudfront_distribution` entity
      (`E123ABC`) via T009's lookup table — no simulator-specific branch in production source —
      Decision 6, FR-010.

### Tests for User Story 2

- [ ] T015 [P] [US2] Unit test in `apps/core-api/src/incidents/watcher/watcher.service.spec.ts` (or
      equivalent): register a `ChangeSourceQuery` for an entity of kind `service` (not
      `cloudfront_distribution`) with a stub `ChangeSourceRead`, and confirm `evaluateChange` is
      actually invoked and can append a `change.detected` event for that entity whose payload
      still validates against the existing, unchanged `ChangeDetectedPayloadSchema`
      (`libs/contracts/src/trigger-events.ts`) — FR-005, FR-009, SC-002.
- [ ] T016 [P] [US2] Structural test asserting the literal string `/landfall/deployments/` appears
      nowhere under `apps/` or `libs/` except `libs/simulation/` (e.g. a new
      `apps/core-api/src/incidents/watcher/no-hardcoded-change-source.spec.ts`, mirroring the
      existing `apps/core-api/src/signals/no-env-credentials.spec.ts` structural-test pattern) —
      FR-011, SC-001.
- [ ] T017 [P] [US2] Unit test: a `ChangeSourceRead` implementation that returns
      `{ partial: true, error }` produces a `degraded` `ChangeReadOutcome`, distinguishable from an
      `answered` outcome with zero matches, and both append no `change.detected` event — FR-008.
- [ ] T018 [US2] Run `pnpm nx run simulation:evals -- --scenario cloudfront-5xx` (per
      `quickstart.md`) and confirm the canonical scenario + eval pass unmodified end to end,
      exercising the real T009/T010 resolution path via T014's registration — SC-004. No code
      change expected from this task; a failure here means an earlier task in this phase regressed
      behavior.

**Checkpoint**: User Stories 1 AND 2 both work independently; the canonical demo/eval scenario
still passes.

---

## Phase 5: User Story 3 - The next adapter has an interface, not a log-group shape (Priority: P2)

**Goal**: The `ChangeSourceRead` contract itself is provably provider-agnostic, so a future GitHub
or LaunchDarkly change source implements it without inheriting CloudWatch-specific vocabulary.

**Independent Test**: Inspect the `ChangeSourceRead` interface and confirm it names no
CloudWatch/log-group/substring-match concept; confirm `CloudWatchLogChangeSource` (T008) satisfies
it as one implementation among possible others.

### Tests for User Story 3

- [ ] T019 [P] [US3] Add a structural/contract test (e.g.
      `libs/integrations/test/change-source.spec.ts`) asserting the `ChangeSourceRead` interface
      file (`change-source.ts`) contains none of the strings `logGroup`, `CloudWatch`, or `match`
      (case-insensitive) — only `libs/integrations/src/change-source.ts` itself is asserted on, not
      its implementations — spec User Story 3 Acceptance Scenario 1.
- [ ] T020 [US3] Confirm (via existing T015/T018 coverage) that `CloudWatchLogChangeSource`
      satisfies `ChangeSourceRead` with unchanged behavior for the canonical CloudFront scenario —
      spec User Story 3 Acceptance Scenario 2. No new code; this task is a verification checkpoint
      that closes out the story.

**Checkpoint**: All three user stories are independently functional and tested.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T021 [P] Update `libs/integrations/src/index.ts`'s header comment and export list to mention
      the `change-source` module, matching the existing per-module documentation convention.
- [ ] T022 Run the full `quickstart.md` validation sequence (unit suites + the canonical eval) and
      confirm no regression in `apps/core-api/src/incidents/watcher/*.spec.ts`,
      `libs/integrations/test/*.spec.ts`, or `libs/simulation/src/evals/cloudfront-5xx.evals.ts`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories (T002/T003 define the
  vocabulary and contract every story either declares against or implements against).
- **User Story 1 (Phase 3)**: Depends only on Foundational. Independent of US2/US3.
- **User Story 2 (Phase 4)**: Depends on Foundational (T003 port, T004 resolver, T005 outcome
  type). Independent of US1's configuration-listing work, though both ship together sensibly.
- **User Story 3 (Phase 5)**: Depends on Foundational (T003) and on T008 (US2) existing to serve as
  the "one implementation" the contract test/checkpoint references — sequenced after US2 for that
  reason, even though its own test (T019) only inspects the interface file.
- **Polish (Phase 6)**: Depends on all three user stories.

### Parallel Opportunities

- T002 and T003 (Foundational) touch different files and can run in parallel.
- T007 (US1) is independent of all of Phase 4/5 and can run in parallel with them once Foundational
  is done.
- T015, T016, T017 (US2 tests) touch different files and can run in parallel with each other once
  T008-T014 land.
- T019 (US3) can run in parallel with US2's tests once T003 exists.

---

## Implementation Strategy

### MVP First

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (US1) — the seam is visible at the configuration layer even before the watcher
   changes land.
3. **STOP and VALIDATE**: `describe('change')` behaves correctly for configured/unconfigured orgs.

### Incremental Delivery

1. Foundational → US1 (configuration-layer honesty) → US2 (investigation-time correctness, the
   epic's actual defect) → US3 (contract hardening for future adapters) → Polish.
2. US2 is the highest-value increment and the one SC-004 (the canonical eval) gates on — do not
   consider this feature done without T018 green.
