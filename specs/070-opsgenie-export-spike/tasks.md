# Tasks: Opsgenie Export Importer Spike

**Input**: Design documents from `/specs/070-opsgenie-export-spike/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Not applicable in the conventional sense — this is a documentation spike with no code.
"Verification" tasks below check produced artifacts against spec.md's acceptance scenarios
(quickstart.md's checklist), which stands in for automated tests here.

**Organization**: Tasks are grouped by user story (US1/US2/US3, matching spec.md's priorities).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: US1 / US2 / US3, per spec.md

---

## Phase 1: Setup

- [ ] T001 Confirm branch `070-opsgenie-export-spike` is rebased on latest `dev` (no code baseline to verify — this spike touches no production code, so there is nothing to typecheck/test; this step is branch hygiene only).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Ground the spike in the existing codebase before drafting any fixture, so US1's cross-check (spec.md Acceptance Scenario 3) has real material to check against.

- [ ] T002 [P] Read and extract the Opsgenie shapes this repo already models: `apps/core-api/src/triggers/opsgenie-webhook.controller.ts`, `opsgenie-link.service.ts`, `normalize-opsgenie.spec.ts`'s fixtures, and the `NormalizedOpsgenieAction` type — summarize the concrete field names/conventions found (feeds T003's cross-check).
- [ ] T003 [P] Read `libs/persistence/prisma/schema.prisma` and Epic #202's "if greenlit" scope (schedule/rotation/override/escalation-policy models) to establish the candidate Landfall-side vocabulary the mapping table (US2) will map onto.

**Checkpoint**: Existing-codebase context gathered — US1's fixtures can now be drafted and cross-checked; US2's mapping table has a target vocabulary.

---

## Phase 3: User Story 1 - Capture what an Opsgenie export actually contains (Priority: P1) 🎯 MVP

**Goal**: Four representative, provenance-tagged fixtures exist for users/schedules/routing-rules/escalation-policies, cross-checked against this repo's existing Opsgenie knowledge.

**Independent Test**: Each fixture file exists, reflects Opsgenie's documented field structure, states its provenance, and is free of contradictions with T002's findings.

### Implementation for User Story 1

- [ ] T004 [P] [US1] Draft `specs/070-opsgenie-export-spike/fixtures/users.json` from Opsgenie's published user-resource API documentation, with a `_provenance` field per data-model.md (depends on T002 for cross-check readiness, not blocking to start drafting).
- [ ] T005 [P] [US1] Draft `specs/070-opsgenie-export-spike/fixtures/schedules.json`, including nested rotation layers and overrides, with `_provenance`.
- [ ] T006 [P] [US1] Draft `specs/070-opsgenie-export-spike/fixtures/routing-rules.json`, with `_provenance`.
- [ ] T007 [P] [US1] Draft `specs/070-opsgenie-export-spike/fixtures/escalation-policies.json`, with `_provenance`.
- [ ] T008 [US1] Cross-check all four fixtures (T004–T007) against T002's summary of already-shipped Opsgenie shapes; note any inconsistency found directly in the relevant fixture or in a short addendum to `research.md` (depends on T002, T004, T005, T006, T007).

**Checkpoint**: All four fixtures exist, provenance-tagged, and cross-checked. US2 can now build the mapping table from real material.

---

## Phase 4: User Story 2 - Know where each Opsgenie concept would live in Landfall (Priority: P1)

**Goal**: A complete mapping table, one row per distinct Opsgenie concept in the fixtures, honestly marking "no home yet" where nothing corresponds.

**Independent Test**: Every distinct concept present across the four fixtures has exactly one row in `mapping-table.md`, correctly classified per data-model.md's status vocabulary, with fidelity-risk notes on the schedule/override rows.

### Implementation for User Story 2

- [ ] T009 [US2] Enumerate every distinct Opsgenie concept present across the four fixtures (T004–T007) — including sub-concepts like rotation layers and overrides, not just top-level resources (depends on T004–T007).
- [ ] T010 [US2] Build `specs/070-opsgenie-export-spike/mapping-table.md` per data-model.md's column structure, using T003's Landfall-side vocabulary to classify each row as `existing`, `planned`, or `no home yet` (depends on T009, T003).
- [ ] T011 [US2] Add explicit fidelity-risk notes to every schedule/rotation/override-related row, directly addressing the "rebuilt-schedules-from-scratch" failure mode named in the story (FR-005) (depends on T010).

**Checkpoint**: The mapping table is complete and traceable. US3 can now derive the effort estimate from it.

---

## Phase 5: User Story 3 - Have a defensible effort estimate for a real importer (Priority: P2)

**Goal**: A structured, mapping-table-cited effort estimate, checked against the 2027-04-05 deadline.

**Independent Test**: Every sized area in `effort-estimate.md` cites specific `mapping-table.md` rows; "no home yet" areas read as larger/riskier than areas with an existing/planned home; a closing note addresses the deadline.

### Implementation for User Story 3

- [ ] T012 [US3] Group `mapping-table.md`'s rows into major estimate areas (e.g. users, schedule/rotation modeling, override handling, escalation-policy modeling, importer mechanics) per data-model.md (depends on T010, T011).
- [ ] T013 [US3] Write `specs/070-opsgenie-export-spike/effort-estimate.md`: size each area (S/M/L/XL), cite the specific mapping-table row(s) driving that size, and distinguish "no home yet" areas from mechanical-transform areas (depends on T012).
- [ ] T014 [US3] Add the closing "deadline check" section to `effort-estimate.md`, weighing the rough total against 2027-04-05 given a stated illustrative start-date assumption (depends on T013).

**Checkpoint**: All three user stories are complete — the spike's full deliverable set exists.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T015 Run through `quickstart.md`'s full manual verification checklist against the finished artifacts; fix any gap found.
- [ ] T016 Confirm via `git diff` that this branch touches only files under `specs/070-opsgenie-export-spike/` (FR-009 scope guard) — no accidental change under `apps/` or `libs/`.
- [ ] T017 [P] Leave a short pointer note in this story's closing summary for sibling story #232 (whenever unblocked) naming exactly which files (`mapping-table.md`, `effort-estimate.md`) it should read first — satisfies SC-005 without requiring #232 to rediscover this spike's location.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS US1's cross-check step (T008) and US2's classification vocabulary (T010), though fixture *drafting* (T004–T007) can start in parallel with T002/T003 since drafting from Opsgenie's own docs doesn't need the cross-check material yet.
- **US1 (Phase 3)**: Fixture drafting (T004–T007) can start once Setup completes; the cross-check (T008) needs T002 done first.
- **US2 (Phase 4)**: Depends on US1's fixtures (T004–T007) and Foundational's T003.
- **US3 (Phase 5)**: Depends on US2's completed mapping table (T010, T011).
- **Polish (Phase 6)**: Depends on US1, US2, US3 all complete.

### Parallel Opportunities

- T002 and T003 (Phase 2) — different reading tasks, no shared output until both feed later steps.
- T004, T005, T006, T007 (Phase 3) — four independent fixture files.
- T016 and T017 (Phase 6) — independent checks.

---

## Implementation Strategy

### MVP First (User Story 1)

1. Complete Phase 1: Setup.
2. Complete Phase 2: Foundational (context-gathering).
3. Complete Phase 3: US1 — the four fixtures exist and are cross-checked. **STOP and VALIDATE**: these are independently useful even before the mapping table exists (spec.md's own framing: knowing the real shapes has value on its own).

### Incremental Delivery

1. Setup + Foundational → context ready.
2. US1 (fixtures) → concrete Opsgenie shapes captured.
3. US2 (mapping table) → shapes translated into Landfall terms, gaps named.
4. US3 (effort estimate) → gaps translated into a sized, deadline-checked plan.
5. Polish → verified against spec.md, scope-guarded, handed off to #232.
