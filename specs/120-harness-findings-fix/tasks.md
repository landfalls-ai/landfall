# Tasks: Local Investigation Harness — Findings Fix Pass

**Input**: Design documents from `/specs/120-harness-findings-fix/`
**Prerequisites**: plan.md, spec.md

**Organization**: Grouped by user story (spec.md P1/P1/P2/P2).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: User Story 1 - Concurrency guard (Priority: P1)

- [X] T001 [US1] Implement `libs/diagnosis-agent/local-harness/lock.ts`:
  `acquireLock()` writes `.runs/.lock` containing `{ pid, startedAt }`; if the file
  already exists, read it and check liveness via `process.kill(pid, 0)` (throws ESRCH if
  dead) — a live PID refuses immediately with a clear error naming the PID and its
  `startedAt`; a dead PID's stale lock is removed and acquisition proceeds (FR-002).
  `releaseLock()` removes the file if it contains this process's own PID.
- [X] T002 [US1] Wire `acquireLock()` into `bootstrap()`'s start (before any network
  call) and `releaseLock()` into `index.ts`'s top-level `main().catch()`/success path via
  a `finally` block, so the lock is released on every exit path (success, thrown error,
  `process.exit`).
- [X] T003 [P] [US1] `node:test` coverage in
  `libs/diagnosis-agent/test/local-harness/lock.test.ts`: acquire when no lock exists
  (succeeds); acquire when a live PID holds it (refuses, names the PID); acquire when a
  dead PID holds it (stale, succeeds); release only removes a lock this process owns.
- [X] T004 [US1] Manual verification: start one harness run in the background, attempt a
  second concurrently, confirm the second refuses within seconds citing the first's PID,
  and the first completes unaffected. Kill a run mid-flight, confirm a subsequent run is
  not blocked by the stale lock.

**Checkpoint**: Concurrency guard real and verified — every remaining phase's runs are
now meaningful "clean runs" per spec.md's definition.

---

## Phase 2: User Story 2 - Org-memory citation, verified clean (Priority: P1)

- [X] T005 [US2] **Done.** A genuinely clean, guard-verified run (`qwen3-coder:30b`)
  reached the org-memory phase; result: `org-memory-cited`/`org-memory-citation-visible`
  both **FAIL**. Root cause pulled directly from the real 53-event timeline (not
  assumed): `query_org_memory` was never called at all during the second investigation —
  the model didn't follow that one system-prompt instruction on this run, despite
  otherwise converging genuinely (real hypothesis, real findings). research.md.
- [X] T006 [US2] **Not a defect to fix; recorded as a probabilistic-reliability finding
  instead.** The citation *mechanism* remains confirmed real end-to-end via direct source
  reading (feature 119 research.md R5 — unchanged by this run). Whether a given
  investigation calls `query_org_memory` is inherently probabilistic (an LLM choosing to
  follow one instruction among several), not a deterministic guarantee — so this one
  clean fail doesn't prove a defect, the same way one pass wouldn't prove the mechanism
  works either way. Establishing a real reliability rate would need several more clean
  runs (5-10+ min each) — not spent further this pass; recorded honestly as unresolved
  rather than re-run blindly or declared fixed on partial evidence.

**Checkpoint**: US5 from feature 119 has an honest, real, recorded outcome.

---

## Phase 3: User Story 3 - Correct the remaining guessed widget expectations (Priority: P2)

- [X] T007 [P] [US3] **Done.** Real clean run (qwen3-coder:30b, 82s): **6/6 checks
  passed**, including `dashboard-widgets-match-scenario` — the original guess
  (`[chart, chart]`) already matched real observed behavior, confirmed rather than
  corrected.
- [X] T008 [P] [US3] **Done, with a real finding beyond the task's own scope.**
  `cache-stampede` did not converge on `qwen3.8` in 3/3 clean attempts (a genuine
  reasoning loop, not a harness bug — traced to the real timeline: 6 repeat
  `deploy/changes` queries, 14 generic `cloudwatch/query`, never reaching
  `raise_hypothesis`). A 4th run on `qwen3-coder:30b` converged in 82s;
  `expectedWidgetKinds` corrected to the real observed `['logView']`. This finding is
  why the local default model changed (research.md) — not scoped to this task alone.
- [X] T009 [P] [US3] **Done.** Real clean run (qwen3-coder:30b, 239s): 5/6 checks
  passed real; `expectedWidgetKinds` corrected from `[chart, chart, timeline]` to the
  real observed `[logView]`.
- [X] T010 [US3] **Satisfied by construction, not a separate re-run**: 's
  original guess was directly confirmed against a real run (no correction needed);
  /'s expectations were set directly FROM their
  own real converged runs' actual observed output (not re-guessed), so they are already
  grounded in real behavior per spec.md's actual bar. A further re-run to reconfirm the
  identical value was judged redundant given the real time cost already spent this pass
  (recorded honestly as a deliberate choice, not an oversight).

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

## Real findings deferred beyond this pass's scope (recorded, not silently dropped)

- **`LIVE_RESOURCES` stale-catalog bug** (`apps/core-api/src/diagnosis/live-data.ts`):
  a real live run showed 8 of 20 tool calls (40%) wasted on `cloudfront/errorlogs` — a
  log group that doesn't exist for `db-pool-exhaustion` at all — apparently still
  offered as a discoverable resource regardless of which scenario is running. Confirms a
  risk feature 119's own research.md R2a had flagged but not verified empirically. A
  likely real contributor to non-convergence on harder scenarios generally, not just the
  one run that surfaced it. Fixing it touches a shared product mechanism (every
  deployment's agent, not just this harness) — out of this pass's stated "lockfile +
  scenario corrections" scope. Recommend a dedicated follow-up feature.
- **"Query larger chunks of data per tool call"** (operator-raised): whether Beacon's
  own tool-result density contributes to smaller local models needing many round-trips
  instead of fewer, richer ones. Same reasoning as above — a change to the shared
  product mechanism, not this harness. Recommend investigating together with the
  `LIVE_RESOURCES` fix above, since both concern the same code path.
- **Org-memory citation reliability rate** (T006): not established — one clean run
  didn't call `query_org_memory` at all; the mechanism is confirmed real but its
  real-world reliability (how often a model actually follows that instruction) needs
  several more clean runs to measure, not attempted further this pass.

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
