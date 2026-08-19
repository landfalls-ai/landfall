# Tasks: Local Investigation Harness — Findings Fix Pass

**Input**: Design documents from `/specs/120-harness-findings-fix/`
**Prerequisites**: plan.md, spec.md

**Organization**: Grouped by user story (spec.md P1/P1/P2/P2).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: User Story 1 - Concurrency guard (Priority: P1)

- [ ] T001 [US1] Implement `libs/diagnosis-agent/local-harness/lock.ts`:
  `acquireLock()` writes `.runs/.lock` containing `{ pid, startedAt }`; if the file
  already exists, read it and check liveness via `process.kill(pid, 0)` (throws ESRCH if
  dead) — a live PID refuses immediately with a clear error naming the PID and its
  `startedAt`; a dead PID's stale lock is removed and acquisition proceeds (FR-002).
  `releaseLock()` removes the file if it contains this process's own PID.
- [ ] T002 [US1] Wire `acquireLock()` into `bootstrap()`'s start (before any network
  call) and `releaseLock()` into `index.ts`'s top-level `main().catch()`/success path via
  a `finally` block, so the lock is released on every exit path (success, thrown error,
  `process.exit`).
- [ ] T003 [P] [US1] `node:test` coverage in
  `libs/diagnosis-agent/test/local-harness/lock.test.ts`: acquire when no lock exists
  (succeeds); acquire when a live PID holds it (refuses, names the PID); acquire when a
  dead PID holds it (stale, succeeds); release only removes a lock this process owns.
- [ ] T004 [US1] Manual verification: start one harness run in the background, attempt a
  second concurrently, confirm the second refuses within seconds citing the first's PID,
  and the first completes unaffected. Kill a run mid-flight, confirm a subsequent run is
  not blocked by the stale lock.

**Checkpoint**: Concurrency guard real and verified — every remaining phase's runs are
now meaningful "clean runs" per spec.md's definition.

---

## Phase 2: User Story 2 - Org-memory citation, verified clean (Priority: P1)

- [ ] T005 [US2] With the concurrency guard in place (T001-T004) and no other harness
  invocation running, execute the org-memory sequence alone
  (`pnpm nx run diagnosis-agent:local-harness -- --scenario=db-pool-exhaustion`, letting
  it reach the org-memory phase) and record the real `org-memory-cited`/
  `org-memory-citation-visible` result.
- [ ] T006 [US2] If the clean result is a real defect (not the earlier contention
  artifact) — fix it, then re-run T005 to confirm the fix (FR-004). If the clean result
  is a genuine pass, record it as such; do not re-run further "just to be sure" (spec.md
  Assumptions: one clean, real result is the acceptance bar, not a repeated one).

**Checkpoint**: US5 from feature 119 has an honest, real, recorded outcome.

---

## Phase 3: User Story 3 - Correct the remaining guessed widget expectations (Priority: P2)

- [ ] T007 [P] [US3] Run `queue-backlog` once clean; observe its real widget kinds;
  correct `libs/simulation/src/scenarios/queue-backlog.ts`'s `expectedWidgetKinds` to
  match (same correction pattern already applied to `db-pool-exhaustion`).
- [ ] T008 [P] [US3] Same for `cache-stampede.ts`.
- [ ] T009 [P] [US3] Same for `adversarial-misleading.ts`.
- [ ] T010 [US3] Re-run each of the three scenarios once more; confirm
  `dashboard-widgets-match-scenario` now passes against the corrected expectation for
  each (FR-005/SC-004).

**Checkpoint**: All 6 registered scenarios have expectations grounded in real observed
behavior, none left as an untested guess.

---

## Phase 4: User Story 4 - One full clean six-scenario run (Priority: P2)

- [ ] T011 [US4] With the concurrency guard active and nothing else running, trigger
  `pnpm nx run diagnosis-agent:local-harness` (no `--scenario` filter — the full
  rotation) once, uninterrupted, and record the real per-scenario/per-check outcome
  (FR-006/SC-005).
- [ ] T012 [US4] **Acceptance gate (plan.md's self-review commitment, not left
  implicit)**: for every check that failed in T011, determine whether it's a real defect
  or a known/explained condition (e.g. local-model duration variance already documented
  in quickstart.md). Fix every real defect found and re-verify with a targeted re-run
  (FR-007) — a failure recorded without either a fix or an explicit, specific explanation
  is not an acceptable outcome for this task.

**Checkpoint**: Feature 119's four recorded honest gaps are each closed with a real,
verified outcome — not re-documented as still-open.

---

## Phase 5: Polish

- [ ] T013 Update `specs/119-local-investigation-harness/quickstart.md`'s concurrency
  note (added in that feature's own T039) to describe the guard as enforced, not merely
  documented — cross-reference this feature.
- [ ] T014 Update `CLAUDE.md`'s Active plan entry with this pass's final real outcomes.

## Dependencies

Phase 1 blocks Phases 2 and 4 (both need a real concurrency guarantee to produce a
meaningful "clean run"). Phase 3 is independent of Phase 2 (different scenarios) but
Phase 4 benefits from Phase 3 being done first (so the full run's widget checks are
already grounded). Phase 5 is last.
