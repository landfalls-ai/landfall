---

description: "Task list for feature 085: widen the structural shared-credential guard"
---

# Tasks: Widen the Structural Shared-Credential Guard

**Input**: Design documents from `/specs/085-credential-guard-widen/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/guard-contract.md, quickstart.md
**Source**: GitHub issue [#291](https://github.com/landfalls-ai/landfall/issues/291) (epic #289, story 2 of 4)

**Tests**: This entire feature IS a test file change — there is no separate "implementation vs.
test" split. Verification tasks are listed explicitly since they are this story's actual proof of
correctness (SC-001/SC-002).

**Organization**: US1 ("the next defect fails CI") and US2 ("our own infra is never flagged") are
proven by the exact same code change to the exact same file, so they share one implementation
phase; US3 (the explanatory comment) is a small, distinct addition; Polish is verification.

## Format: `[ID] [P?] [Story?] Description`

Single-file feature — most tasks touch the same file and are therefore sequential, not `[P]`.

---

## Phase 1: Setup

None needed — no new project, dependency, or infrastructure.

---

## Phase 2: Foundational

None — this story has no shared prerequisite separate from its one implementation phase.

---

## Phase 3: User Story 1 + User Story 2 - The next defect fails CI, and Landfall's own infra never does (Priority: P1)

**Goal**: `no-env-credentials.spec.ts` catches a `this.config.aws`-shaped tenant-credential leak
in any `libs`/`apps` directory not explicitly exempted, while never flagging Landfall's own
infrastructure credentials.

**Independent Test**: Run the widened check against the pre-issue-#290 commit — it reports
`remediation.service.ts:64`. Run it against the post-#290 tree — zero findings anywhere, including
the four exempt locations.

### Implementation for User Story 1 + 2

- [ ] T001 [US1] In `apps/core-api/src/signals/no-env-credentials.spec.ts`, add an `EXEMPT_PATHS` constant (near `TELEMETRY_DIRS` at line 47) listing exactly four entries with inline comments: `apps/core-api/src/object-store` (Landfall's own artifact/recording storage — a tenant credential cannot bootstrap Landfall's own storage), `apps/core-api/src/integrations/aws-secrets-manager-backend.ts` (the secret store itself), `libs/simulation` (local dev/CTF harness reading LocalStack dummy creds), `libs/config/src` (the `AppConfigService` definition site — the one legitimate place these env vars are read by design). See `data-model.md` for the exact wording basis.
- [ ] T002 [US1] Add a helper (or extend the existing `grep()`/`sourceFiles()` helpers) that walks `libs` + `apps` excluding any path matching an `EXEMPT_PATHS` entry (directory-prefix or exact-file match), reusing the existing comment-skipping behavior `grep()` already has.
- [ ] T003 [US1] Widen the SC-013 `describe` block (lines 49-59) to scan the new exempt-aware `libs`+`apps` walk (T002) instead of `TELEMETRY_DIRS`, for both of its existing regexes (the `process.env.AWS_*`/`DATADOG_*` pattern and the string-literal credential-key pattern) — this is a footprint change only; the regexes themselves are unchanged. Remove the now-unused `TELEMETRY_DIRS` constant (line 47) once nothing references it, rather than leaving dead code. (Depends on T001, T002.)
- [ ] T004 [US1] Add a new assertion (new `it(...)` inside the SC-013 block, or a clearly-labeled sibling block immediately after it) using the same exempt-aware walk (T002) with the new pattern `this\.config\.(aws|awsClientConfig)\b`, asserting zero hits. (Depends on T001, T002.)
- [ ] T005 [US1][US2] Manually verify (no new test needed — this is a design-review step, not code) that `libs/signals/src/proxy/proxy.ts:59`'s `if (config.aws) registry.register(new CloudWatchPlugin(config.aws))` does NOT match the new `this\.config\.` pattern (it reads a bare `config` parameter of type `SignalsProxyConfig`, never `this.config`) — confirm by running T004's new assertion and checking `proxy.ts` is not in the failure list. If it IS somehow matched (e.g. the file is later refactored to receive `this.config`), treat that as a genuine finding, not a false positive to suppress. (Depends on T004.)

**Checkpoint**: Running the widened test against the pre-#290 commit (per quickstart.md §2) reports `remediation.service.ts:64`; running it against the current tree reports nothing.

---

## Phase 4: User Story 3 - The next reviewer understands the boundary (Priority: P2)

**Goal**: The code defining coverage explains itself well enough that a reviewer never has to ask.

### Implementation for User Story 3

- [ ] T006 [US3] Confirm each `EXEMPT_PATHS` entry from T001 has its justification as an inline comment (not just this spec's prose) — if T001's comments were terse, expand them here to match the reasoning in `data-model.md`'s table (why this specific file/directory, not just what it is). (Depends on T001.)
- [ ] T007 [US3] Add a short header comment at the `EXEMPT_PATHS`/new-pattern definitions (mirroring the file's existing header style at lines 1-12) stating what "covered" means under the new scheme — default-covered unless exempted — so the file's own prose matches its new behavior, not just the old `TELEMETRY_DIRS` framing. (Depends on T001, T003, T004.)

**Checkpoint**: A reviewer reading only the file (per quickstart.md §5) can state the coverage rule without asking anyone.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Prove SC-001/SC-002 (pre/post-#290 behavior) and SC-004 (other blocks untouched).

- [ ] T008 Run `pnpm nx run core-api:test -- no-env-credentials` against the current tree; confirm all four `describe` blocks (SC-002, SC-006, SC-013, SC-021) pass, including the new T004 assertion. (Depends on T001-T007.)
- [ ] T009 Per quickstart.md §2: create a scratch git worktree of the commit immediately before issue #290 (feature 084)'s fix, copy the widened `no-env-credentials.spec.ts` into it, and run the test there. Record the output (must report `remediation.service.ts:64` or the equivalent pre-fix line) in the PR description for SC-001. If feature 084 has not yet merged at the time this task runs, this is instead demonstrated directly on `dev`/`main` — see T010. Remove the scratch worktree afterward. (Depends on T008.)
- [ ] T010 Sequencing check: if issue #290 (specs/084-remediation-credential-resolution) has NOT merged by the time this PR is opened, confirm the widened guard correctly FAILS CI on the current `dev`/`main` at `remediation.service.ts:64` — do not narrow the rule or add a temporary skip to force green; per the source issue, land it red with a linked follow-up to 084, or hold this PR until 084 merges. Record which choice was made and why in the PR description. (Depends on T008.)
- [ ] T011 [P] Diff the pass/fail outcome of the SC-002, SC-006, and SC-021 `describe` blocks before and after this story's change (e.g. `git stash` the change, run the suite, compare) to confirm FR-008: their behavior is byte-identical, not merely "still present in the file."

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 3 (US1+US2)**: No dependency on other phases — this is the whole fix. T001 → T002 → T003/T004 (can be done in either order once T002 exists, but not parallel since both edit the same file in nearby regions) → T005 (verification, depends on T004).
- **Phase 4 (US3)**: Depends on Phase 3's T001/T003/T004 existing (the comments describe what those add) — cannot be written first.
- **Phase 5 (Polish)**: Depends on all of Phase 3 + Phase 4 being complete.

### Parallel Opportunities

- Very little genuine parallelism — nearly every task edits the same single file in adjacent
  regions, so sequential execution is both correct and simpler here than forcing artificial
  parallel tracks. T011 is the only task marked `[P]` (it's a read-only diff/comparison step that
  can run alongside T009/T010's PR-description work).

---

## Implementation Strategy

### MVP First (and only)

This story has no meaningful smaller slice than "the whole thing" — T001-T005 together are the
complete fix (US1+US2), T006-T007 are the explanatory layer (US3), and T008-T011 are the proof.
There is no partial-value intermediate state worth shipping alone.

### Notes

- Zero new files, zero new dependencies, zero migration — consistent with plan.md's Constitution
  Check (no violations recorded).
- T009/T010 are the two ways SC-001 can be demonstrated depending on whether epic #289's story 1
  (issue #290) has already merged — implementers should check `dev`'s current state before
  deciding which applies, per research.md R5's explicit sequencing note.
