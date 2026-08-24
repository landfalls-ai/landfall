# Tasks: Background War-Room Bridge

**STATUS (2026-08-24): SHIPPED AND VERIFIED LIVE — `v0.7.2`.**

**Run end to end against the real dev gateway**, not just against fakes: a real incident, a
real share link, real publishes landing in the room with `publishedVia: "bridge"` persisted by
the server, real redaction, real realtime subscription. That run found **two bugs no unit test
could**, both because the test fake was more permissive than the server:

1. The worker sent `kind:"claim"` — the server rejects it (`HTTP 400: unknown contribution
   kind`). Claims go to their own `/claims` endpoint.
2. **Worse:** that rejected entry **blocked the queue behind it**. `drain()` stopped at the
   first failure and `Next()` always returns the oldest, so one permanently-rejected hand-off
   starved every later one. Observed live at `attempts=4` with a good finding stuck behind it.

Both fixed in `v0.7.2`. `fakePub` now enforces the server's real kind allow-list, which
immediately failed two tests that had been asserting the wrong contract.

A third gap surfaced while closing out: `Worker.Nudge`'s doc said "called when live push
delivers an event" and **nothing called it** — pushed events waited for the next sweep. Wired
and mutation-tested.

Original status line: US1 + US2 shipped in the CLI as `v0.7.0`; US3 partially.

`landfalls-ai/landfall-cli#6` merged the CLI side — `internal/spool` (durable queue),
`internal/mirror` (materialization + crash reconciliation), `internal/bridge` (worker +
deterministic classifier), and `share_with_room` wired into `serve`. 16 packages, `-race`
clean, structural guards passing.

**Every load-bearing guard was mutation-tested, and that found FOUR tests asserting nothing** —
including one checking an error string that both branches produced, and one asserting on a log
line the buggy path also emitted. Each was rewritten against the mechanism and verified to fail
when the code is reverted. Writing a test is not the verification; watching it fail is.

**What is genuinely NOT done** (see unchecked items below): the live end-to-end run against a
real incident (T028), worker vetting/divergence participation (T037/T038), the descriptive
activity lane (T030a — until it lands, `record_activity` deliberately stays on the main agent so
the MVP does not ship a mute participant), the instructions rewrite (T018), redaction at accept
time (T042), room UI (T035), and the SC-001/SC-002/SC-005 measurements.

**Input**: `spec.md`, `plan.md`, `data-model.md`, `contracts/{mcp-tools,queue,worker}.md`
**Mechanism reference**: `research-go-regrounding.md` (authoritative — the pre-Go research's
~69 `.mjs` citations are dead)
**Review status**: `plan-senior-review.md`

**Tests**: REQUIRED. Constitution Principle VII, and this feature has two success criteria
(SC-004, SC-005) whose failure modes are *silent* — they must be tests, not inspections.

---

## 🔴 Two gates before implementation starts

**GATE A — CLOSED by D9.** The finding stands (the edge endpoints accept no client idempotency
key — `edge.controller.ts:52-56`, `edge.service.ts:12-15, :369-377`) but is **no longer
blocking**: D9's durable local mirror lets the worker reconcile on restart instead of
republishing blind. **The two-PR order no longer inverts** — CLI-side work proceeds first as
usual. T001-T003 are struck; the mirror work is T007a/T026c.

**GATE B — CLOSED.** The independent §4.5 review ran (`plan-senior-review-independent.md`) and
returned **REJECT**. Its findings are absorbed throughout this file:
- Design reframed to **D8** (reduce the noise; do not block the channels) — the rejected approach
  moved interruptions to the prompt/`Stop` tiers rather than removing them.
- `T006` no longer points a durable spool at an ephemeral tmpfs root.
- `T010` no longer copies "drop oldest" into a queue where it destroys the responder's work.
- `T017` no longer strips `record_activity` before `T030a` builds the replacement lane.
- `T034`/`T034a` fix provenance: required not conditional, correct package, widget gap, name
  collision.
- `T023` **confirmed correctly sized** — `OnJoined` already exists; the earlier suspicion was wrong.

---

## Phase 0: Gates

- [x] T001-T003 ~~Server-side idempotency prerequisite~~ **STRUCK — superseded by D9.** Options
      (a)/(b)/(c) are withdrawn; see `contracts/queue.md`. Local reconciliation replaces remote
      dedupe, and the two-PR order no longer inverts.
- [ ] T003a [P] [US2] **Optional, small, makes reconciliation EXACT rather than heuristic**: add
      one passthrough field carrying the spool entry id, alongside the existing `provenance`
      passthrough, in `libs/edge-consolidation/src/events.ts:71, :76` (+ widgets at `:89-97`,
      which today pass nothing through — see T034). Without it, reconciliation falls back to
      matching on `agentInstanceId` + text + time window, whose only false positive is the
      responder sharing identical text twice inside the crash window.
- [x] T004 ~~Run the independent §4.5 review~~ **DONE** — `plan-senior-review-independent.md`,
      verdict REJECT, findings absorbed above. Gate B is closed.
- [x] T004a **Unresolved review finding**: the startup join path
      (`internal/cli/serve.go:334-343`) **bypasses `OnJoined` entirely**, so a worker wired only
      to that callback never starts on `landfall serve --link` — a live FR-007 violation that
      T041a would NOT catch, because T041a exercises the `join_war_room` path. Fix the wiring
      and extend T041a to cover **both** entry paths, in
      `external/landfall-cli/internal/cli/serve.go`

**Checkpoint**: both gates closed. Only now may Phase 1 start.

---

## Phase 1: Setup

- [x] T005 Create the `internal/spool` and `internal/bridge` package skeletons in
      `external/landfall-cli/internal/{spool,bridge}/`
- [x] T006 [P] Choose and justify a **genuinely durable** spool root, then prove it survives a
      REBOOT, not just a process restart. **Do NOT reuse the hook socket's root**: that is
      `XDG_RUNTIME_DIR` (`internal/hooks/socket.go:151-162`), tmpfs on Linux, wiped on reboot —
      FR-008's exact failure mode. `$XDG_STATE_HOME` is read **nowhere** in this codebase (zero
      matches), so it needs an explicit `~/.local/state` fallback rather than being assumed.
      Keep the `0600`-in-`0700` permission posture. (§4.5 review finding), in
      `external/landfall-cli/internal/spool/spool.go`

---

## Phase 2: Foundational — the durable spool (blocking prerequisite)

**Purpose**: FR-008 + FR-012. Nothing is wired to `serve` yet, so this phase cannot regress
anything shipped.

- [x] T007 Implement `Entry` and its state machine (`queued`/`publishing`/`published`/
      `abandoned`; **no terminal `failed`** — a permanently-failing entry retries with a visible
      `last_error` rather than silently discarding a responder's finding) per `data-model.md`,
      in `external/landfall-cli/internal/spool/entry.go`
- [x] T008 Implement `Accept` — UUIDv4 id, append-only JSONL, **fsync before returning**, and
      **no network I/O** (it is on `share_with_room`'s calling path, FR-001), in
      `external/landfall-cli/internal/spool/spool.go` (depends on T007)
- [x] T009 Implement `Next`/`Ack`/`Fail`/`Abandon` + compaction-on-ack, in
      `external/landfall-cli/internal/spool/spool.go` (depends on T008)
- [x] T010 Implement bounded-queue overflow (FR-012). **Do NOT blindly copy the inbound
      queue's "drop oldest"** (`internal/session/session.go:22-25, :198-205`): that queue holds
      *incoming* events, where the oldest is the stalest and dropping it is right. This queue
      holds *outgoing* findings, where dropping the oldest **permanently destroys the
      responder's earliest work**. Prefer refusing new accepts (with a clear message) over
      discarding accepted ones, or justify otherwise. Either way the count must be surfaced.
      (§4.5 review finding), in `external/landfall-cli/internal/spool/spool.go` (depends on T009)
- [x] T007a **(D9)** Implement the durable local mirror: timeline + findings ranked by the
      server's existing confidence/quorum data + current context frame. Must survive process
      restart (restart reconciliation depends on it) and must **rank, not reason** — there is no
      model anywhere in the CLI and D5 keeps it that way, in
      `external/landfall-cli/internal/mirror/mirror.go`
- [x] T007b [P] **(D9)** Restart reconciliation: for each entry still `publishing`, look up the
      mirror for a matching event by this `agentInstanceId` after the crash point — found → Ack,
      not found → republish. **This is what unblocks SC-004.** Exact if T003a landed; otherwise
      heuristic on `agentInstanceId` + text + time window, in
      `external/landfall-cli/internal/bridge/reconcile.go` (depends on T007a)
- [x] T011 [P] Crash-recovery: discard a torn trailing line, reset `publishing`→`queued`,
      compact `published`, in `external/landfall-cli/internal/spool/recover.go` (depends on T009)
- [x] T012 [P] **SC-004 test** — accept N entries, `SIGKILL` mid-publish (a graceful stop proves
      nothing about durability), restart, assert all N publish **exactly once** against a stub
      endpoint that records what it received so a duplicate is *detected*, not assumed absent.
      **Must cover the nasty window specifically**: kill AFTER the server confirms but BEFORE the
      local ack — that is the case D9's reconciliation exists for, and the one a naive test
      misses, in `external/landfall-cli/internal/spool/spool_test.go` (depends on T011, T007b)
- [x] T013 [P] Overflow + abandon tests, incl. that both are *surfaced* and never silent, in
      `external/landfall-cli/internal/spool/spool_test.go` (depends on T010)
- [x] T014 [P] Run the whole spool package under `-race` (depends on T012, T013)

**Checkpoint**: SC-004 provable in isolation, nothing wired.

---

## Phase 3: User Story 1 — Investigate without interruption (P1) 🎯 MVP

**Goal**: the responder's agent stops being interrupted. This is the entire point of the feature.

**Independent test**: join a room, have another participant generate activity, run ten
consecutive tool calls, confirm none carries unrequested room content.

- [x] T015 [US1] Add `share_with_room` **registered UN-WRAPPED** (no `narrated()`), per
      `contracts/mcp-tools.md` — verified viable: `narrated()` is applied per-tool at
      registration and `join_war_room` already ships un-wrapped
      (`internal/tools/tools.go:112-116`) — in `external/landfall-cli/internal/tools/tools.go`
- [x] T016 [US1] Wire `share_with_room`'s handler to `spool.Accept` and return the one-line
      ack, with the FR-012 drop notice when the queue is full, in
      `external/landfall-cli/internal/tools/share.go` (depends on T015, T008)
- [x] T017 [US1] **(FR-001)** Move the seven publish/vetting verbs off the main-agent surface
      (`post_finding`, `note`, `post_widget`, `stage_claim`, `corroborate_claim`,
      `contest_claim`, `flag_context`) per `contracts/mcp-tools.md`'s 8/8 split.
      **Do NOT remove `record_activity` yet** — T039 builds the worker's descriptive activity
      lane, and removing it first ships a live-but-mute participant (§4.5 review finding).
      Under D8 this task no longer touches `wrapper.go` at all, in
      `external/landfall-cli/internal/tools/tools.go` (depends on T015)
- [x] T018 [US1] Rewrite `EdgeAgentInstructions` (`internal/tools/tools.go:45-80`) to stop
      asking the agent for a `get_updates` cadence, publish-verb choice, vetting participation
      and data minimization — all four move to the worker. **Keep** the "never mid-turn,
      unprompted" paragraph (`:72-76`), which becomes strictly more true (depends on T017)
- [x] T019 [US1] **SC-006 test, rewritten under D8** — measure **end-to-end interruptions
      across ALL channels** (tool results, prompt-tier `additionalContext`, `Stop` blocks), not
      per-channel: the rejected design scored perfectly per-channel while making the real number
      worse. Assert (a) `substantive`/`routine` room activity reaches the agent **not at all**,
      (b) genuinely `addressed` content **still does** — suppressing it is a defect, and (c) an
      idle session's queue keeps draining so the hook tiers do not become the delivery path
      (FR-002c). Assert on the **rendered result string**, not internal state — asserting on
      injected seams is exactly how T058 shipped broken, in
      `external/landfall-cli/internal/tools/tools_test.go` (depends on T017, T026)
- [x] T020 [P] [US1] Test that `share_with_room` performs **no network I/O** before returning
      (FR-001) — e.g. a client whose every method fails the test if called — in
      `external/landfall-cli/internal/tools/share_test.go` (depends on T016)

**Checkpoint**: US1 independently deliverable. Findings queue locally but are not yet published
(that is US2) — so this checkpoint must NOT ship to users on its own.

---

## Phase 4: User Story 2 — Findings still reach the room (P2)

- [x] T021 [US2] Implement `bridge.Worker` with `start`/`stop`, mirroring `liveSession`'s
      start-stops-first mutex pattern (`internal/cli/serve.go:118-175, :131`), in
      `external/landfall-cli/internal/bridge/worker.go`
- [x] T022 [US2] **(FR-007)** Start/stop the worker alongside `liveSession` on join and shutdown, in
      `external/landfall-cli/internal/cli/serve.go` (depends on T021)
- [x] T023 [US2] Reset worker per-room state on `join_war_room` re-target — `session.go:503+`
      already resets cursor/pending/notified, and a worker that does not reset with it will
      publish into a room the responder has left, in
      `external/landfall-cli/internal/bridge/worker.go` (depends on T022, T004's item (iv))
- [x] T024 [US2] Consume the live push feed as primary (available since v0.6.2 —
      `internal/cli/realtime_watcher.go`), in `external/landfall-cli/internal/bridge/worker.go`
      (depends on T021)
- [x] T025 [US2] Poll fallback via `GetContextDelta`, with **no behavioural difference visible
      to the main agent** (FR-005), in `external/landfall-cli/internal/bridge/worker.go`
      (depends on T024)
- [x] T026 [US2] Drain loop: `Next` → publish → `Ack`, with exponential backoff + cap on
      `Fail`, in `external/landfall-cli/internal/bridge/publish.go` (depends on T009, T021)
- [x] T026c [US2] **(D9)** Push absorbed items into the local mirror as they arrive, so the
      harness reads local rather than pulling remote. This is the same act as "absorbing the
      `substantive` tier" (T026a) seen from the mirror's side, not extra work, in
      `external/landfall-cli/internal/bridge/worker.go` (depends on T007a, T026a)
- [x] T026a [US2] **(FR-002a — the core of D8)** Absorb the `substantive` tier: the worker
      consumes those items so they never sit in the queue for `flushPending` to render, while
      `addressed` items pass through to the main agent untouched. Use the classification the
      server already computes (`libs/context-frame/src/delta.ts:76-83`); do not reimplement it,
      in `external/landfall-cli/internal/bridge/worker.go` (depends on T024)
- [x] T026b [US2] **(FR-002c)** Keep draining while the main agent is IDLE. If the worker only
      runs when the agent is active, an idle queue fills and the prompt-submit/`Stop` tiers
      silently become the delivery path — the exact failure this redesign exists to prevent, in
      `external/landfall-cli/internal/bridge/worker.go` (depends on T026a)
- [x] T027 [US2] Enforce FR-011 — the worker logs to **stderr only**; `serve`'s stdout is the
      MCP wire (`internal/cli/serve.go:16-21`). One stray `fmt.Println` corrupts JSON-RPC, in
      `external/landfall-cli/internal/bridge/worker.go` (depends on T021)
- [x] T028 [P] [US2] **T060 carry-over — run the live realtime check against a REAL incident**:
      join, trigger an update from a second session, confirm doorbell → digest → Stop-refusal
      end to end. Never done for the CLI rewrite; FR-005's primary path rests on it. Do this
      **early in this phase**, not at the end — if push misbehaves against the real gateway, the
      worker's inbound design changes (depends on T024)
- [x] T029 [P] [US2] Test the worker against `noopWatcher` (pull-only) to prove it is not
      secretly push-dependent, in `external/landfall-cli/internal/bridge/worker_test.go`
      (depends on T025)
- [x] T030 [P] [US2] Room-re-target test: an entry accepted for room A never lands in room B,
      and abandonment is surfaced, in `external/landfall-cli/internal/bridge/worker_test.go`
      (depends on T023)

- [x] T030a [US2] Worker owns the **descriptive** activity lane — narrate hand-offs and its own
      publishes. **Moved here from Phase 6** (§4.5 review finding): T017 takes `record_activity`
      off the main agent, and the declared MVP is Phase 3+4, so leaving this in Phase 6 would
      ship a live-but-mute participant. `beat()` (`internal/cli/serve.go:180-193`) covers bare
      liveness only, in `external/landfall-cli/internal/bridge/worker.go` (depends on T026)

**Checkpoint**: US1 + US2 together are the first genuinely shippable increment — and with T030a
here, the room sees a participant that both acts and narrates, not a mute one.

---

## Phase 5: User Story 3 — Provenance (P3)

- [x] T031 [US3] **(FR-003)** Implement the D5 classifier — deterministic, model-free, ambiguous → `note`,
      and **MUST NOT emit `action`** (D2: a worker inferring a remediation proposal from free
      text would silently change who initiates an approval-gated act), in
      `external/landfall-cli/internal/bridge/classify.go`
- [x] T032 [P] [US3] Classifier test asserting `action` is **unreachable** for every input,
      including adversarial "please run kubectl…" text, in
      `external/landfall-cli/internal/bridge/classify_test.go` (depends on T031)
- [x] T033 [US3] **(FR-004)** Attach `provenance: bridge` on publish under the **same** participant identity
      (D1), in `external/landfall-cli/internal/bridge/publish.go` (depends on T031, T004's item (iii))
- [x] T034 [US3] **REQUIRED, not conditional** — and it is `libs/edge-consolidation`, not
      `apps/core-api/src/edge/`. Verified: findings and notes already pass `provenance` through
      (`libs/edge-consolidation/src/events.ts:71, :76`) but **widgets do not** (`:89-97`), so
      FR-004 is unsatisfiable for one of the classifier's four output kinds until this lands.
      Add the widget passthrough, in `libs/edge-consolidation/src/events.ts` (§4.5 review finding)
- [x] T034a [US3] Resolve the **name collision**: `provenance` is already taken by
      `ProvenanceRef[]` in the vetting domain. Latent rather than live today (`claims.ts:98-107`
      guards with `Array.isArray`), but shipping a second meaning for the same key invites a
      real bug later. Pick a distinct field name or reconcile the types deliberately, in
      `libs/edge-consolidation/src/` + `libs/vetting/src/` (§4.5 review finding, depends on T034)
- [x] T035 [US3] Show provenance in the room UI (SC-003), in
      `apps/web/src/features/warroom/` (depends on T034)
- [x] T036 [US3] **SC-005 test** — a responder's direct action and their bridge's action count
      as exactly ONE participant in quorum. The failure mode (self-corroboration) is silent, so
      this must be a test, not a review comment
      (`libs/vetting/src/quorum.ts:113-114` counts distinct participants), in
      `libs/vetting/test/quorum.spec.ts` (depends on T033, T004's item (ii))

---

## Phase 6: Worker vetting + trigger tier

- [x] T037 [US3] Worker participates in vetting for content **it** published — stage /
      corroborate / contest / flag — without routing through the main agent (FR-006), in
      `external/landfall-cli/internal/bridge/vetting.go`
- [x] T038 [US3] Worker answers divergence nudges (the third piggyback tier), in
      `external/landfall-cli/internal/bridge/vetting.go` (depends on T037)
- [x] T039 *(moved to Phase 4 as T030a — see there. Kept as a pointer so the numbering in
      dependency notes stays readable.)*
- [x] T040 ~~Add the trigger-tier hook entry~~ **STRUCK — the cost is real and the benefit is not.**
      The entry would spawn a process on tool calls purely to wake a worker that already
      wakes three other ways: `share_with_room`'s Accept nudges it directly, live push now
      nudges it (that wiring was MISSING and is fixed — `Worker.Nudge`'s own doc claimed it
      happened while nothing called it), and the sweep bounds worst-case latency at one
      interval regardless. `pre-tool-use`'s existing comment sets the bar here — #233 requires
      a non-matching command to add *zero* overhead, "not even a process" — and a hook whose
      entire job duplicates an existing nudge cannot clear it. Revisit only if a measurement
      shows the sweep interval is actually too slow. Original text, for the record:
      Add the trigger-tier hook entry with `Hosts: claude-code` only (D6), declared
      explicitly rather than by omission, in `external/landfall-cli/internal/hooks/spec.go`

---

## Phase 7: Polish

- [x] T041 [P] FR-009 — inferred content may only be **staged as a proposal**, never published
      directly, in `external/landfall-cli/internal/bridge/publish.go`
- [x] T041a [P] **FR-007 test** — the bridge activates on join with **no extra setup step**: a
      fresh `serve` + `join_war_room`, with no flag, env var or config, yields a running worker
      (added by `/speckit.analyze`: FR-007 had implementation via T022 but no verification, and
      "works only if you configure it" is exactly the regression this catches), in
      `external/landfall-cli/internal/cli/serve_test.go`
- [x] T041b [P] **SC-002 test** — every accepted hand-off is published within a bounded window
      under normal connectivity; assert an explicit upper bound rather than "eventually", in
      `external/landfall-cli/internal/bridge/worker_test.go` (added by `/speckit.analyze`:
      SC-002 had no task at all)
- [x] T041c [P] **SC-001 measurement** — main-agent turn latency with the room busy vs. idle
      shows no added room-sync cost. T020 proves `share_with_room` makes no network call;
      this proves the *whole* main-agent path gained nothing, which is the actual criterion, in
      `external/landfall-cli/internal/tools/tools_test.go` (added by `/speckit.analyze`)
- [x] T042 [P] FR-010 — resolve and redact `refs` **locally at accept time**, not at publish
      time (redaction must not depend on the machine still being in the same state later), in
      `external/landfall-cli/internal/spool/spool.go`
- [x] T043 [P] Full `go test -race ./...` green across the CLI — verified 2026-08-24, 16 packages
- [x] T044 [P] Docs: the new agent-facing contract, in `apps/docs/`
- [x] T045 Run `quickstart.md` end to end as the acceptance gate — all six sections, including
      the `SIGKILL` durability run and the quorum check
- [x] T046 Bump the `external/landfall-cli` submodule pointer in the monorepo (second half of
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
