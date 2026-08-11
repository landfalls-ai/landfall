# Tasks: One Trigger-Source Vocabulary

**Input**: Design documents from `/specs/095-trigger-source-vocab/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/trigger-source.md, quickstart.md

**Tests**: Included — the spec's own acceptance criteria (FR-006, FR-007, FR-010) are test
assertions, not narrative, so test tasks are part of each story's implementation, not optional.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent
implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

## Path Conventions

Single monorepo project. Paths are repo-relative from `/home/user/landfall`.

---

## Phase 1: Setup

**Purpose**: Confirm the ground this change stands on before editing anything.

- [ ] T001 Confirm `libs/contracts` has zero dependency on `libs/triggers` (`grep -rn "@landfall/triggers" libs/contracts` returns nothing; `cat libs/contracts/package.json` shows only `zod`) — re-verifies research.md Decision 1 immediately before implementation, so the import direction chosen there is still safe to build on.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Establish the single, widened canonical declaration both user stories depend on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 Widen `TriggerSourceSchema` in `libs/contracts/src/trigger-events.ts` to add `'coralogix'` and `'grafana'` to its existing 6 members (`datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie`), producing the 8-value union documented in research.md/data-model.md. Update the schema's doc comment (currently states the two enums "genuinely disagree; reconciling them is story #320's job") to state it is now the sole trigger-source declaration, superseding `libs/triggers/src/types.ts`'s own (about to be removed in T004).
- [ ] T003 Export a `TRIGGER_SOURCES` runtime array alongside `TriggerSourceSchema` in `libs/contracts/src/trigger-events.ts` (e.g. `TriggerSourceSchema.options`), so `libs/triggers` (T004) and any future consumer can enumerate the vocabulary without re-parsing the zod schema by hand.

**Checkpoint**: The canonical vocabulary is widened and exports everything downstream consumers need. User story work can now begin.

---

## Phase 3: User Story 1 - A non-Datadog alert survives normalization all the way to the timeline (Priority: P1) 🎯 MVP

**Goal**: `normalizeTrigger('coralogix' | 'grafana', …)`'s output `source` validates against `IncidentTriggeredPayloadSchema` — the defect from issue #320 is closed.

**Independent Test**: Call `normalizeTrigger` for every member of the (now-shared) source list and validate each `source` output against `IncidentTriggeredPayloadSchema` — all pass.

- [ ] T004 [US1] Remove `libs/triggers/src/types.ts`'s own `TriggerSource` type and `TRIGGER_SOURCES` array declarations; replace with `import type { TriggerSource } from '@landfall/contracts'` and `import { TRIGGER_SOURCES } from '@landfall/contracts'`, re-exported from `libs/triggers/src/types.ts` so existing `import { TRIGGER_SOURCES } from '@landfall/triggers'` call sites (`normalize.ts`, tests) keep working unchanged. Remove the now-resolved "two enums disagree" comment on `CanonicalTrigger.source`.
- [ ] T005 [US1] Update `libs/triggers/src/normalize.ts`'s import line (`import { TRIGGER_SOURCES, type CanonicalTrigger, type TriggerSource } from './types'`) — no change needed if T004 re-exports correctly from the same path; verify the dispatch guard (`(TRIGGER_SOURCES as readonly string[]).includes(source)`) and `switch (source as TriggerSource)` still typecheck against the shared type with no other edits required.
- [ ] T006 [P] [US1] Add a test in `libs/triggers/test/normalize.spec.ts` (or a new `libs/triggers/test/trigger-source.spec.ts` if that file doesn't already exist) that imports `TRIGGER_SOURCES` from `@landfall/triggers` and `IncidentTriggeredPayloadSchema`/`TriggerSourceSchema` from `@landfall/contracts`, and asserts `TriggerSourceSchema.parse(source)` succeeds for every member of `TRIGGER_SOURCES` — enumerated programmatically, not spot-checked (FR-006, SC-002).
- [ ] T007 [US1] Update `libs/contracts/test/trigger-events.spec.ts`'s `'is still a closed vocabulary'` test (currently asserts `TriggerSourceSchema.parse('coralogix')` / `'grafana'` throw): replace those two assertions with ones asserting successful parse, remove the now-stale comment naming story #320 as pending, and keep the `''`-throws assertion (an empty string must still be rejected — the vocabulary stays closed to genuinely invalid values, FR-005).

**Checkpoint**: User Story 1 is independently testable — every value the normalizer can produce now persists.

---

## Phase 4: User Story 2 - Every existing persisted trigger keeps validating unchanged (Priority: P1)

**Goal**: The widening in Phase 2/3 is provably additive — nothing that validated before this feature stops validating.

**Independent Test**: Every pre-existing `source` value validates identically against the post-change schema; the existing (unmodified) core-api trigger integration suites stay green.

- [ ] T008 [P] [US2] Extend `libs/contracts/test/trigger-events.spec.ts`'s existing `'still accepts every source that predates story #207'` case (or add an adjacent case) to explicitly assert all 6 pre-existing values (`datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie`) continue to validate against `IncidentTriggeredPayloadSchema` end-to-end (not just `TriggerSourceSchema` alone) after T002's widening — FR-007, SC-003.
- [ ] T009 [US2] Run the full pre-existing core-api trigger integration suites (`apps/core-api/test/integration/*trigger*.integration-spec.ts`, `apps/core-api/test/integration/opsgenie-ingest.integration-spec.ts`) unmodified and confirm 100% pass — the story's explicit regression gate (FR-010). Record the result (pass count) in the PR description.
- [ ] T010 [P] [US2] Run `grep -rn "TriggerSource\b" libs apps --include="*.ts"` and confirm the output shows exactly one declaration site (`libs/contracts/src/trigger-events.ts`) with every other match being an `import` — SC-001. Record the grep output in the PR description as evidence.

**Checkpoint**: User Stories 1 AND 2 both hold — new sources persist, old sources are unaffected, and the single-declaration invariant is verified by inspection.

---

## Phase 5: User Story 3 - The design decision is a recorded artifact (Priority: P2)

**Goal**: A future maintainer can read *why* the vocabulary was reconciled this way without reverse-engineering the diff.

**Independent Test**: `research.md` states the chosen design (single flat `source` enum) and the rejected alternative (`source`+`ingest` split) with reasoning, independently of the code.

- [ ] T011 [US3] Verify `specs/095-trigger-source-vocab/research.md`'s "Decision 2" section states the chosen design and the rejected alternative with concrete reasoning (already drafted during planning — this task is a final read-through, not new writing) — cross-check it still accurately describes the code as implemented by T002-T007 (e.g. that `ingest` was in fact left untouched). Fix any drift found. Closes FR-008/SC-004.

**Checkpoint**: All three user stories are independently satisfied.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T012 [P] Update the file-header/doc comments in `libs/contracts/src/trigger-events.ts` and `libs/triggers/src/types.ts` that currently describe the split as a live, unresolved problem, so neither file's comments contradict the resolved state after T002-T007 land.
- [ ] T013 Run `pnpm nx run-many -t typecheck` and `pnpm nx run-many -t test` repo-wide to confirm no downstream consumer (e.g. `apps/core-api/src/triggers/triggers.types.ts`, already importing from `@landfall/contracts`) broke.
- [ ] T014 Walk through `specs/095-trigger-source-vocab/quickstart.md` steps 2-4 manually (or as an ad-hoc script) and confirm each documented command produces the stated result.
- [ ] T015 [P] Verify FR-009 (no migration) and FR-011 (no HTTP-surface change) directly: `git diff --stat <base>...HEAD` for this feature's branch touches only `libs/contracts/**`, `libs/triggers/**`, and this spec's own `specs/095-trigger-source-vocab/**` — zero files under `libs/persistence/prisma/migrations/` and zero `*.controller.ts`/route files. Record the diffstat in the PR description as evidence for both requirements.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup (T001) confirming the safe import direction — BLOCKS all user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational (T002/T003) — the widened, shared declaration must exist before `libs/triggers` can import it.
- **User Story 2 (Phase 4)**: Depends on Foundational (T002) — asserts the widening was additive. Can proceed in parallel with Phase 3 once Phase 2 is done (different files: US2's tests touch `libs/contracts/test/trigger-events.spec.ts`'s pre-existing-values case, distinct from US1's `'is still a closed vocabulary'` case in the same file — coordinate T007/T008 if both land in one PR to avoid a merge conflict in the same file).
- **User Story 3 (Phase 5)**: Depends on Phase 3/4 completing (T011 verifies the artifact matches the actually-implemented code) — effectively last, though it edits no application code.
- **Polish (Phase 6)**: Depends on all of Phases 3-5 being complete.

### User Story Dependencies

- **User Story 1 (P1)**: Depends on Foundational only. This is the MVP — closes the actual defect (#320).
- **User Story 2 (P1)**: Depends on Foundational only; independently testable from US1 (different assertions, same underlying change) — but sequencing T007 before T008 in the same file avoids rework.
- **User Story 3 (P2)**: Depends on US1+US2's code being final, since it verifies the artifact against the implemented result.

### Parallel Opportunities

- T002 and T003 both touch `libs/contracts/src/trigger-events.ts` — sequential, not parallel (T003 is not marked [P] for this reason).
- T006 (new test file) can run in parallel with T004/T005 (implementation) once Phase 2 is done, since it targets a possibly-new file.
- T008 and T010 are read/verify-only and can run in parallel with each other and with T009.
- T012 (comment cleanup) can run in parallel with T013/T014 (verification).
- T015 (diffstat verification) can run in parallel with T013/T014 — read-only, no file it edits.

---

## Parallel Example: User Story 1

```bash
# After Phase 2 completes, T004+T005 (implementation) and T006 (new test) can be
# drafted in parallel, then T007 (editing the pre-existing test file) done last
# to avoid a conflicting concurrent edit to trigger-events.spec.ts with US2's T008:
Task: "Remove libs/triggers/src/types.ts's own TriggerSource/TRIGGER_SOURCES; import from @landfall/contracts"
Task: "Add libs/triggers/test/normalize.spec.ts coverage enumerating TRIGGER_SOURCES against IncidentTriggeredPayloadSchema"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (T001).
2. Complete Phase 2: Foundational (T002, T003) — the widened shared declaration.
3. Complete Phase 3: User Story 1 (T004-T007) — closes issue #320 itself.
4. **STOP and VALIDATE**: run `libs/triggers`'s and `libs/contracts`'s unit suites; confirm `normalizeTrigger('coralogix', …)`'s output validates.

### Incremental Delivery

1. Setup + Foundational → shared vocabulary widened, nothing consumes it differently yet.
2. Add User Story 1 → the actual defect closes → this is a completable, mergeable increment on its own.
3. Add User Story 2 → the regression proof is explicit and recorded, not merely implied by "the tests still pass."
4. Add User Story 3 → the design rationale is a durable, readable artifact, not tribal knowledge.
5. Polish → comments and full-repo verification.

Given the small size of this story, all three user stories are expected to land in one PR rather
than be staged across multiple releases — the "independently testable" property here is about
verification granularity (each story's acceptance criteria can be checked in isolation), not
about needing separate deploys.

---

## Notes

- No test task in this file requires new test infrastructure — every test task extends an
  existing Jest spec file already exercising the code being changed.
- [P] tasks operate on different files, or are read-only verification steps with no file lock
  conflict.
- This feature adds no route, no migration, and no new dependency — Phase 6's repo-wide
  typecheck/test run (T013) is the practical proxy for "nothing outside `libs/contracts` and
  `libs/triggers` needed to change," since no other file is targeted by any task above.
