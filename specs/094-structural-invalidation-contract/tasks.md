---

description: "Task list for making the invalidation contract structural"
---

# Tasks: Make the invalidation contract structural

**Input**: Design documents from `/specs/094-structural-invalidation-contract/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/structural-checks.md, quickstart.md

**Tests**: The entire deliverable IS tests — there is no separate "implementation" phase distinct
from writing the two structural checks themselves.

**Cross-story dependencies, both verified by reading the tree, not assumed**:
- Story #308 (`specs/091-credential-cache-invalidation/`, branch `091-credential-cache-invalidation`)
  has NOT merged to `dev` — `IntegrationsService` has no `invalidator?.invalidate(` call site yet.
  Check 1 tasks are `[BLOCKED: #308]`.
- Story #291 (`specs/085-credential-guard-widen/`, branch `085-credential-guard-widen`) has NOT
  merged to `dev` — `no-env-credentials.spec.ts` has no resolver-bypass exempt-list symbol yet.
  Check 2 tasks are `[BLOCKED: #291]`.
- Research (this story's own `research.md` R1) found story #291 already covers almost all of this
  story's originally-scoped second check — Check 2's tasks below are deliberately small and
  additive, not a parallel implementation.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [ ] T001 Confirm merge status of both dependencies before starting: check whether
  `apps/core-api/src/signals/credential-cache-invalidator.port.ts` exists on `dev` (story #308) and
  whether `apps/core-api/src/signals/no-env-credentials.spec.ts` contains a resolver-bypass
  exempt-list symbol (story #291). Record findings in this task's completion note — they determine
  which of US1/US2 below can start immediately.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Ground truth reads that both user stories' tasks depend on getting exactly right —
no code, but wrong assumptions here would produce brittle or incorrect assertions.

- [ ] T002 [P] Re-read `libs/integrations/src/config-store.ts`'s current `ConfigStore` interface in
  full and confirm the method list is still exactly `{save, get, list, remove, recordHealth}` as
  research.md R2 recorded — if it has changed since this story was planned, update the derivation
  and the canary assertion's expected set accordingly before writing T005.
- [ ] T003 [P] `[BLOCKED: #308]` Re-read `apps/core-api/src/integrations/integrations.service.ts`'s
  landed `configure()`/`removeConnection()` methods once story #308 has merged, and confirm the
  exact call-site shape (`invalidator?.invalidate(...)`) matches what `contracts/structural-checks.md`
  assumes — adjust the regex in T006/T007 if story #308's landed code differs from its own
  currently-drafted `contracts/invalidation-port.md`.
- [ ] T004 [P] `[BLOCKED: #291]` Re-read `apps/core-api/src/signals/no-env-credentials.spec.ts`
  once story #291 has merged, and confirm the exact name and shape of its resolver-bypass
  exempt-list symbol (referred to as `RESOLVER_BYPASS_EXEMPT` in `contracts/structural-checks.md`
  as a placeholder) — that name is story #291's own implementation decision, not something this
  story can know until #291's code exists.

**Checkpoint**: Ground truth confirmed (or the drift from what was researched is understood) —
user story implementation can now proceed accurately.

---

## Phase 3: User Story 1 - A future config-store mutation cannot silently skip invalidation (Priority: P1) 🎯 MVP

**Goal**: A structural test derives which `ConfigStore` operations must invalidate the credential
cache from the interface itself, and asserts the two real call sites (`configure()`,
`removeConnection()`) actually do so — failing if either omission recurs.

**Independent Test**: Add a throwaway new mutating method to `ConfigStore` locally; confirm the
new test's canary assertion fails without any additional wiring; remove the throwaway addition;
confirm it passes again (spec.md's own Independent Test, verbatim).

### Implementation for User Story 1

- [ ] T005 [P] [US1] `[BLOCKED: #308]` Create `apps/core-api/src/signals/credential-invalidation-contract.spec.ts`
  per `contracts/structural-checks.md` Check 1 — the derivation test (must-invalidate set equals
  `['remove', 'save']`, derived from `config-store.ts`'s interface text minus the
  `{get, list, recordHealth}` exclusion list, each exclusion carrying an inline comment citing
  research.md R2's rationale).
- [ ] T006 [US1] `[BLOCKED: #308]` Add the `configure()` call-site assertion to the same file:
  `store.save(...)` is followed (within the method body) by `invalidator?.invalidate(`.
- [ ] T007 [US1] `[BLOCKED: #308]` Add the `removeConnection()` call-site assertion to the same
  file: `store.remove(...)` is followed by `invalidator?.invalidate(`.
- [ ] T008 [US1] `[BLOCKED: #308]` Every `expect(...)` in this file carries a failure context
  (custom message or an immediately preceding comment) containing the literal string `#307`, per
  FR-008 — verified by grepping the finished file for that string once per assertion block.
- [ ] T009 [US1] `[BLOCKED: #308]` Per quickstart.md steps 1–2: temporarily comment out the
  `invalidator?.invalidate(...)` call in `removeConnection()` and confirm T007 fails; restore it
  and confirm it passes. Temporarily add a throwaway sixth `ConfigStore` method (not excluded) and
  confirm T005's canary fails; revert and confirm it passes. Record both transitions in this task's
  completion note (FR-010, SC-001).

**Checkpoint**: User Story 1 is independently complete, demonstrated to actually catch the class of
regression it exists to catch — the story's own MVP, and its genuinely novel contribution.

---

## Phase 4: User Story 2 - A resolver-bypassing credential consumer cannot go undetected (Priority: P1)

**Goal**: The resolver-bypass guarantee (FR-004–FR-006) is discharged via a small, additive
assertion on story #291's already-widened guard — not a duplicate structural test.

**Independent Test**: Confirm the additive assertion fails against an uncommented, undocumented
addition to story #291's exempt list, and passes once that addition is reverted or properly
commented (spec.md's own Independent Test, verbatim).

### Implementation for User Story 2

- [ ] T010 [US2] `[BLOCKED: #291, depends on T004]` Add the additive `describe` block to
  `apps/core-api/src/signals/no-env-credentials.spec.ts` per `contracts/structural-checks.md` Check
  2, using T004's confirmed exempt-list symbol name (not the placeholder name) — asserting every
  entry in that list carries a preceding explanatory comment.
- [ ] T011 [US2] `[BLOCKED: #291]` This block's `expect(...)` carries a failure context containing
  the literal string `#310` and `#291`, per FR-008.
- [ ] T012 [US2] `[BLOCKED: #291]` Per quickstart.md step 3: temporarily add an uncommented entry to
  story #291's exempt list and confirm T010 fails; revert and confirm it passes. Record the
  transition in this task's completion note (FR-010, SC-002).
- [ ] T013 [US2] `[BLOCKED: #291]` Confirm (do not construct) that no second, independent structural
  test duplicating story #291's own scope was introduced — verified via `git diff` showing this
  story's PR touches only `no-env-credentials.spec.ts` (an addition) and no new file for this
  concern, per research.md R1's explicit decision.

**Checkpoint**: Both user stories complete — the invalidation contract (US1) and the
resolver-bypass contract (US2) are both structurally enforced, with US2 achieved without
duplicating story #291's own work.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T014 [P] `[BLOCKED: #308, #291]` Run `pnpm nx test core-api` in full and confirm:
  `no-env-credentials.spec.ts`'s pre-existing blocks (SC-002/SC-006/SC-013/SC-021, and story #291's
  own additions) pass unmodified; `sc010-no-bespoke-wiring.spec.ts` and story #308's
  `tenant-credential-resolver.spec.ts` pass unmodified (SC-004).
- [ ] T015 [P] Confirm via `git diff` against the merge base that this story's PR contains zero
  production (`.ts`, non-`.spec.ts`) file changes anywhere in the repository (FR-009) — the only
  exception permitted would be a comment-only annotation, and none is expected.
- [ ] T016 Write the PR description per quickstart.md's "Proving both checks can actually fail"
  section — include the recorded before/after transitions from T009 and T012 directly (not merely
  a claim that they were checked), since FR-010 requires the demonstration, not just the assertion
  that a demonstration happened.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — a verification step.
- **Foundational (Phase 2)**: T002 is unblocked today; T003 needs #308, T004 needs #291 — both
  BLOCKS their respective user story's tasks specifically (not each other).
- **User Story 1 (Phase 3)**: Depends on T002 (Foundational) and #308 landing. Independent of US2
  and of story #291 entirely.
- **User Story 2 (Phase 4)**: Depends on T004 (Foundational) and #291 landing. Independent of US1
  and of story #308 entirely.
- **Polish (Phase 5)**: Depends on both user stories being complete, which in turn depends on both
  #308 and #291 having landed.

### User Story Dependencies

- US1 and US2 are fully independent of each other (different files, different upstream
  dependencies) — either can land first, or in the same PR, once its own upstream story is ready.

### Parallel Opportunities

- T002/T003/T004 (Foundational) all run in parallel — three independent re-reads.
- Once unblocked, US1's T005 and US2's T010 can be authored in parallel (different files); T006-T009
  are sequential within US1's single file, T011-T013 sequential within US2's single file.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (T001) + the T002/T003 half of Phase 2.
2. The moment story #308 merges: complete Phase 3 (US1) — this alone delivers the epic's (#307)
   most direct ask: a test that would have caught the original defect.
3. **STOP and VALIDATE**: run T009's fail/pass demonstration independently.

### Incremental Delivery

1. Land US1 the moment #308 merges — independently valuable, and this story's genuinely novel
   contribution (research.md R1).
2. Land US2 the moment #291 merges — a small additive PR, not a race against US1.
3. Land Polish (T014-T016) once both are in, as a final confirmation pass — or fold T014/T015 into
   whichever of US1/US2 lands second, since both already prove no regression in their own scope.
