# Tasks: Background War-Room Bridge

**Input**: `spec.md`, `plan.md`, `data-model.md`, `contracts/{mcp-tools,queue,worker}.md`
**Mechanism reference**: `research-go-regrounding.md` (authoritative — the pre-Go research's
~69 `.mjs` citations are dead)
**Review status**: `plan-senior-review.md`

**Tests**: REQUIRED. Constitution Principle VII, and this feature has two success criteria
(SC-004, SC-005) whose failure modes are *silent* — they must be tests, not inspections.

---

## 🔴 Two gates before implementation starts

**GATE A — MUST-FIX 1 (blocking, has a decided fix path).** SC-004's "no duplicates" is
unachievable today: the edge write endpoints accept no client idempotency key
(`apps/core-api/src/edge/edge.controller.ts:52-56`) and the service's key is scoped to the
driver's own internal retries (`edge.service.ts:12-15, :369-377`). T001-T003 resolve this and
**invert the usual two-PR order** — monorepo lands first.

**GATE B — the constitutional senior review is OPEN.** Three attempts to run it died to
transient provider errors, so `plan-senior-review.md` is the plan author reviewing their own
plan, which §4.5 exists to prevent. It lists five unverified items. **T004 closes this gate and
no implementation task may start before it passes.**

---

## Phase 0: Gates

- [ ] T001 Decide MUST-FIX 1's resolution — (a) client idempotency key server-side, (b) weaken
      SC-004, or (c) timeline reconciliation — and record the decision in `spec.md` SC-004 +
      `contracts/queue.md`. **(a) is recommended;** it is the only option under which SC-004 is
      true as written.
- [ ] T002 [US2] If (a): accept and honour a client-supplied idempotency key on the edge write
      endpoints, in `apps/core-api/src/edge/edge.controller.ts` + `edge.service.ts`, with a
      dedupe test proving a replayed key yields ONE timeline event (depends on T001)
- [ ] T003 [US2] Land T002 in the monorepo and release it **before** any CLI work — this
      inverts the normal two-PR rhythm and is the one place in this feature where it does
      (depends on T002)
- [ ] T004 Run the independent senior design review (constitution §4.5) on
      `spec.md`+`plan.md`+`contracts/`, explicitly closing the five UNVERIFIED items in
      `plan-senior-review.md`: (i) a possible **fourth** piggyback tier outside
      `internal/tools/` — US1 fails silently if one exists; (ii) D1/SC-005 `voterKey`
      arithmetic in `libs/vetting/src/quorum.ts`; (iii) whether `provenance` needs a schema
      change; (iv) whether a worker can observe `session.JoinWarRoom`'s state reset or must
      build a notification; (v) whether the Principle I spool deviation is sound

**Checkpoint**: both gates closed. Only now may Phase 1 start.

---

## Phase 1: Setup

- [ ] T005 Create the `internal/spool` and `internal/bridge` package skeletons in
      `external/landfall-cli/internal/{spool,bridge}/`
- [ ] T006 [P] Confirm the CLI's state-dir helper and reuse it for the spool root (same
      `0600`-in-`0700` posture the hook socket already uses) rather than introducing a second
      directory policy, in `external/landfall-cli/internal/spool/spool.go`

---

## Phase 2: Foundational — the durable spool (blocking prerequisite)

**Purpose**: FR-008 + FR-012. Nothing is wired to `serve` yet, so this phase cannot regress
anything shipped.

- [ ] T007 Implement `Entry` and its state machine (`queued`/`publishing`/`published`/
      `abandoned`; **no terminal `failed`** — a permanently-failing entry retries with a visible
      `last_error` rather than silently discarding a responder's finding) per `data-model.md`,
      in `external/landfall-cli/internal/spool/entry.go`
- [ ] T008 Implement `Accept` — UUIDv4 id, append-only JSONL, **fsync before returning**, and
      **no network I/O** (it is on `share_with_room`'s calling path, FR-001), in
      `external/landfall-cli/internal/spool/spool.go` (depends on T007)
- [ ] T009 Implement `Next`/`Ack`/`Fail`/`Abandon` + compaction-on-ack, in
      `external/landfall-cli/internal/spool/spool.go` (depends on T008)
- [ ] T010 Implement bounded-queue overflow: drop oldest, increment a counter, surface it —
      mirroring the existing `PendingMax = 50` + `pendingDropped` idiom
      (`internal/session/session.go:22-25, :198-205`) rather than inventing a second overflow
      style (FR-012), in `external/landfall-cli/internal/spool/spool.go` (depends on T009)
- [ ] T011 [P] Crash-recovery: discard a torn trailing line, reset `publishing`→`queued`,
      compact `published`, in `external/landfall-cli/internal/spool/recover.go` (depends on T009)
- [ ] T012 [P] **SC-004 test** — accept N entries, `SIGKILL` the process (a graceful stop proves
      nothing about durability), restart, assert all N publish **exactly once** against a stub
      endpoint that records ids so a duplicate is *detected*, not assumed absent, in
      `external/landfall-cli/internal/spool/spool_test.go` (depends on T011, and on T001-T003 for
      the no-duplicate half to be achievable at all)
- [ ] T013 [P] Overflow + abandon tests, incl. that both are *surfaced* and never silent, in
      `external/landfall-cli/internal/spool/spool_test.go` (depends on T010)
- [ ] T014 [P] Run the whole spool package under `-race` (depends on T012, T013)

**Checkpoint**: SC-004 provable in isolation, nothing wired.

---

## Phase 3: User Story 1 — Investigate without interruption (P1) 🎯 MVP

**Goal**: the responder's agent stops being interrupted. This is the entire point of the feature.

**Independent test**: join a room, have another participant generate activity, run ten
consecutive tool calls, confirm none carries unrequested room content.

- [ ] T015 [US1] Add `share_with_room` **registered UN-WRAPPED** (no `narrated()`), per
      `contracts/mcp-tools.md` — verified viable: `narrated()` is applied per-tool at
      registration and `join_war_room` already ships un-wrapped
      (`internal/tools/tools.go:112-116`) — in `external/landfall-cli/internal/tools/tools.go`
- [ ] T016 [US1] Wire `share_with_room`'s handler to `spool.Accept` and return the one-line
      ack, with the FR-012 drop notice when the queue is full, in
      `external/landfall-cli/internal/tools/share.go` (depends on T015, T008)
- [ ] T017 [US1] **(FR-002)** Remove the seven publish/vetting tools from the main-agent surface
      (`post_finding`, `note`, `post_widget`, `stage_claim`, `corroborate_claim`,
      `contest_claim`, `flag_context`) and `record_activity`, per `contracts/mcp-tools.md`'s
      8/8 split, in `external/landfall-cli/internal/tools/tools.go` (depends on T015)
- [ ] T018 [US1] Rewrite `EdgeAgentInstructions` (`internal/tools/tools.go:45-80`) to stop
      asking the agent for a `get_updates` cadence, publish-verb choice, vetting participation
      and data minimization — all four move to the worker. **Keep** the "never mid-turn,
      unprompted" paragraph (`:72-76`), which becomes strictly more true (depends on T017)
- [ ] T019 [US1] **SC-006 test** — with the room busy, assert ten consecutive main-agent tool
      results contain no digest, no vote request, **and no divergence nudge** (all three tiers).
      Assert on the **rendered result string**, not internal state: asserting on injected seams
      instead of production output is exactly how T058 shipped broken in the CLI rewrite, in
      `external/landfall-cli/internal/tools/tools_test.go` (depends on T017)
- [ ] T020 [P] [US1] Test that `share_with_room` performs **no network I/O** before returning
      (FR-001) — e.g. a client whose every method fails the test if called — in
      `external/landfall-cli/internal/tools/share_test.go` (depends on T016)

**Checkpoint**: US1 independently deliverable. Findings queue locally but are not yet published
(that is US2) — so this checkpoint must NOT ship to users on its own.

---

## Phase 4: User Story 2 — Findings still reach the room (P2)

- [ ] T021 [US2] Implement `bridge.Worker` with `start`/`stop`, mirroring `liveSession`'s
      start-stops-first mutex pattern (`internal/cli/serve.go:118-175, :131`), in
      `external/landfall-cli/internal/bridge/worker.go`
- [ ] T022 [US2] **(FR-007)** Start/stop the worker alongside `liveSession` on join and shutdown, in
      `external/landfall-cli/internal/cli/serve.go` (depends on T021)
- [ ] T023 [US2] Reset worker per-room state on `join_war_room` re-target — `session.go:503+`
      already resets cursor/pending/notified, and a worker that does not reset with it will
      publish into a room the responder has left, in
      `external/landfall-cli/internal/bridge/worker.go` (depends on T022, T004's item (iv))
- [ ] T024 [US2] Consume the live push feed as primary (available since v0.6.2 —
      `internal/cli/realtime_watcher.go`), in `external/landfall-cli/internal/bridge/worker.go`
      (depends on T021)
- [ ] T025 [US2] Poll fallback via `GetContextDelta`, with **no behavioural difference visible
      to the main agent** (FR-005), in `external/landfall-cli/internal/bridge/worker.go`
      (depends on T024)
- [ ] T026 [US2] Drain loop: `Next` → publish → `Ack`, with exponential backoff + cap on
      `Fail`, in `external/landfall-cli/internal/bridge/publish.go` (depends on T009, T021)
- [ ] T027 [US2] Enforce FR-011 — the worker logs to **stderr only**; `serve`'s stdout is the
      MCP wire (`internal/cli/serve.go:16-21`). One stray `fmt.Println` corrupts JSON-RPC, in
      `external/landfall-cli/internal/bridge/worker.go` (depends on T021)
- [ ] T028 [P] [US2] **T060 carry-over — run the live realtime check against a REAL incident**:
      join, trigger an update from a second session, confirm doorbell → digest → Stop-refusal
      end to end. Never done for the CLI rewrite; FR-005's primary path rests on it. Do this
      **early in this phase**, not at the end — if push misbehaves against the real gateway, the
      worker's inbound design changes (depends on T024)
- [ ] T029 [P] [US2] Test the worker against `noopWatcher` (pull-only) to prove it is not
      secretly push-dependent, in `external/landfall-cli/internal/bridge/worker_test.go`
      (depends on T025)
- [ ] T030 [P] [US2] Room-re-target test: an entry accepted for room A never lands in room B,
      and abandonment is surfaced, in `external/landfall-cli/internal/bridge/worker_test.go`
      (depends on T023)

**Checkpoint**: US1 + US2 together are the first genuinely shippable increment.

---

## Phase 5: User Story 3 — Provenance (P3)

- [ ] T031 [US3] **(FR-003)** Implement the D5 classifier — deterministic, model-free, ambiguous → `note`,
      and **MUST NOT emit `action`** (D2: a worker inferring a remediation proposal from free
      text would silently change who initiates an approval-gated act), in
      `external/landfall-cli/internal/bridge/classify.go`
- [ ] T032 [P] [US3] Classifier test asserting `action` is **unreachable** for every input,
      including adversarial "please run kubectl…" text, in
      `external/landfall-cli/internal/bridge/classify_test.go` (depends on T031)
- [ ] T033 [US3] **(FR-004)** Attach `provenance: bridge` on publish under the **same** participant identity
      (D1), in `external/landfall-cli/internal/bridge/publish.go` (depends on T031, T004's item (iii))
- [ ] T034 [US3] Surface provenance server-side if T004(iii) found a schema change is needed, in
      `apps/core-api/src/edge/` (depends on T033)
- [ ] T035 [US3] Show provenance in the room UI (SC-003), in
      `apps/web/src/features/warroom/` (depends on T034)
- [ ] T036 [US3] **SC-005 test** — a responder's direct action and their bridge's action count
      as exactly ONE participant in quorum. The failure mode (self-corroboration) is silent, so
      this must be a test, not a review comment
      (`libs/vetting/src/quorum.ts:113-114` counts distinct participants), in
      `libs/vetting/test/quorum.spec.ts` (depends on T033, T004's item (ii))

---

## Phase 6: Worker vetting + trigger tier

- [ ] T037 [US3] Worker participates in vetting for content **it** published — stage /
      corroborate / contest / flag — without routing through the main agent (FR-006), in
      `external/landfall-cli/internal/bridge/vetting.go`
- [ ] T038 [US3] Worker answers divergence nudges (the third piggyback tier), in
      `external/landfall-cli/internal/bridge/vetting.go` (depends on T037)
- [ ] T039 Worker owns the **descriptive** activity lane — narrate hand-offs and its own
      publishes. `beat()` covers liveness only; without this the room sees a live-but-mute
      participant, in `external/landfall-cli/internal/bridge/worker.go` (depends on T026)
- [ ] T040 Add the trigger-tier hook entry with `Hosts: claude-code` only (D6), declared
      explicitly rather than by omission, in `external/landfall-cli/internal/hooks/spec.go`

---

## Phase 7: Polish

- [ ] T041 [P] FR-009 — inferred content may only be **staged as a proposal**, never published
      directly, in `external/landfall-cli/internal/bridge/publish.go`
- [ ] T041a [P] **FR-007 test** — the bridge activates on join with **no extra setup step**: a
      fresh `serve` + `join_war_room`, with no flag, env var or config, yields a running worker
      (added by `/speckit.analyze`: FR-007 had implementation via T022 but no verification, and
      "works only if you configure it" is exactly the regression this catches), in
      `external/landfall-cli/internal/cli/serve_test.go`
- [ ] T041b [P] **SC-002 test** — every accepted hand-off is published within a bounded window
      under normal connectivity; assert an explicit upper bound rather than "eventually", in
      `external/landfall-cli/internal/bridge/worker_test.go` (added by `/speckit.analyze`:
      SC-002 had no task at all)
- [ ] T041c [P] **SC-001 measurement** — main-agent turn latency with the room busy vs. idle
      shows no added room-sync cost. T020 proves `share_with_room` makes no network call;
      this proves the *whole* main-agent path gained nothing, which is the actual criterion, in
      `external/landfall-cli/internal/tools/tools_test.go` (added by `/speckit.analyze`)
- [ ] T042 [P] FR-010 — resolve and redact `refs` **locally at accept time**, not at publish
      time (redaction must not depend on the machine still being in the same state later), in
      `external/landfall-cli/internal/spool/spool.go`
- [ ] T043 [P] Full `go test -race ./...` green across the CLI
- [ ] T044 [P] Docs: the new agent-facing contract, in `apps/docs/`
- [ ] T045 Run `quickstart.md` end to end as the acceptance gate — all six sections, including
      the `SIGKILL` durability run and the quorum check
- [ ] T046 Bump the `external/landfall-cli` submodule pointer in the monorepo (second half of
      the two-PR rhythm — note T003 already inverted it once for the idempotency prerequisite)

---

## Dependencies

```
T001 ─► T002 ─► T003 ──┐            (GATE A: monorepo FIRST, inverted order)
T004 ──────────────────┤            (GATE B: independent senior review)
                       ▼
            T005-T006 (setup)
                       ▼
            T007 ─► T008 ─► T009 ─► T010
                              ├──► T011 ─► T012 (SC-004)
                              └──► T013, T014
                       ▼
   US1: T015 ─► T016, T017 ─► T018, T019 (SC-006), T020
                       ▼
   US2: T021 ─► T022 ─► T023
        T021 ─► T024 ─► T025, T028 (LIVE realtime check — do early)
        T026, T027, T029, T030
                       ▼
   US3: T031 ─► T032, T033 ─► T034 ─► T035, T036 (SC-005)
                       ▼
        T037 ─► T038, T039, T040
                       ▼
        T041-T046
```

## Parallel opportunities

- T012, T013, T014 after T011
- T028, T029, T030 after their deps — **T028 is a real-incident check, schedule it first**
- T032 alongside T033; T041, T042, T043, T044 all parallel

## Implementation strategy

**MVP = Phase 3 + Phase 4** (US1 + US2). US1 alone stops the interruption but leaves findings
queued and unpublished, so it must not ship by itself.

**Do not start any implementation task before T001-T004 close.** T003 in particular inverts the
two-PR order — the monorepo idempotency change lands *before* the CLI work — which is unusual for
this repo and easy to get wrong by habit.
