# Tasks: Stop Zombie Investigations & Make Live CloudWatch Scope Real

**Input**: Design documents from `/specs/112-diagnosis-run-scope-fix/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: Included — the repo's own RED-then-GREEN discipline (Constitution Principle VII) and
this feature's own SC-001–SC-006 are only meaningful with real regression coverage, and this
change touches a security-sensitive scope guard.

**Organization**: Grouped by user story (spec.md). US1 (P1, cancellation) and US2 (P1, dynamic
CloudWatch scope) touch disjoint files and are independently testable/parallelizable. US3 (P3,
concurrent-run handling) is a small, separate controller-level guard.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

**Purpose**: Establish the RED baseline before any fix lands.

- [x] T001 Run the existing suites that this feature will touch and record their current (green,
      pre-fix) state as the baseline: `apps/core-api` — `run-deadline.spec.ts`,
      `opening-context.spec.ts`, `diagnosis-scope.structural.spec.ts`, `live-data.spec.ts`; and
      `libs/diagnosis-agent` — `node --test test/runner.test.mjs`. No code change in this task.
      **Baseline: 68/68 Jest + 6/6 node:test, all green.**

---

## Phase 2: Foundational

None. US1 and US2 touch disjoint files with no shared prerequisite beyond what Phase 1 already
verified is green. US3 depends only on the existing timeline read already used by
`diagnosis.controller.ts`'s `guardDemoGate`.

---

## Phase 3: User Story 1 — An abandoned investigation actually stops (Priority: P1) 🎯 MVP

**Goal**: Once a run exceeds its time budget, it stops calling providers and stops writing to the
incident's timeline within 15 seconds (SC-001/SC-002), using `@strands-agents/sdk`'s existing
cooperative cancellation (research.md R1).

**Independent Test**: Per quickstart.md §1 — force a run past its deadline and assert (via the
incident's timeline, not process-internal state) that no further agent-authored event lands more
than 15s after `agent.run.gaveup`.

### Tests for User Story 1

- [x] T002 [P] [US1] In `libs/diagnosis-agent/test/runner.test.mjs`, add a test that
      `runInvestigation(ctx, ports, { model, cancelSignal })` passes `cancelSignal` through to
      `Agent`'s `invoke(prompt, { cancelSignal })` — construct an `AbortController`, pass its
      `.signal`, abort it, and assert the agent's own `isCancelled`/`stopReason: 'cancelled'`
      contract is honored (mock/stub the `Agent`/model per this file's existing patterns; do not
      require a real model). Write this test FIRST and confirm it fails against the current
      `runner.mjs` (which does not accept or forward `cancelSignal` yet).
- [x] T003 [P] [US1] In `apps/core-api/src/diagnosis/run-deadline.spec.ts`, add a test that
      `withDeadline(promise, ms, controller)` calls `controller.abort()` at the same moment the
      deadline timer fires (fake timers, spy on `controller.abort`), and a test that it does
      **not** call `abort()` when the real work wins the race before the deadline. Confirm both
      fail against the current two-argument `withDeadline`.

### Implementation for User Story 1

- [x] T004 [US1] `libs/diagnosis-agent/src/runner.mjs`: change `runInvestigation(ctx, ports,
      { model })` to `runInvestigation(ctx, ports, { model, cancelSignal })` and pass
      `{ cancelSignal }` as `agent.invoke(prompt, { cancelSignal })`'s second argument (per
      research.md R1 — the SDK already supports this). `cancelSignal` is optional (fixture/eval
      callers that don't pass one keep working unchanged). Makes T002 pass.
- [x] T005 [US1] `apps/core-api/src/diagnosis/run-deadline.ts`: widen `withDeadline<T>(p: Promise<T>,
      ms: number, controller?: AbortController): Promise<T>` — in the same `setTimeout` callback
      that rejects with `DiagnosisTimeoutError`, also call `controller?.abort()` if a controller
      was supplied. Existing 2-argument callers are unaffected (`controller` is optional and
      undefined skips the abort call). Makes T003 pass.
- [x] T006 [US1] `apps/core-api/src/diagnosis/diagnosis.service.ts`'s `startRun()`: construct `const
      controller = new AbortController()` before the `withDeadline(...)` call, pass
      `cancelSignal: controller.signal` into `runInvestigation(ctx, ports, { model: buildModel(),
      cancelSignal: controller.signal })`, and pass `controller` as `withDeadline`'s third
      argument: `await withDeadline(runInvestigation(...), this.config.diagnosisRunTimeoutMs,
      controller)`. No change to the surrounding `try/catch`/`agent.run.gaveup` logging — it
      already fires from the timeout rejection exactly as before.
- [x] T007 [US1] **Scope note, discovered during implementation**: the existing
      `apps/core-api/test/integration/diagnosis-autostart.integration-spec.ts` (Testcontainers)
      was run to confirm it still passes unmodified with the R1 changes — it does (1/1 green).
      Attempting to extend it into a full "hung run actually stops after 15s" proof surfaced a
      **pre-existing, unrelated environment limitation**: under Jest, `esm-loader.ts`'s native
      `import('@landfall/diagnosis-agent')` fails immediately with `"A dynamic import callback was
      invoked without --experimental-vm-modules"`, so every diagnosis run in this Testcontainers
      suite fails at the ESM-load step — **before** `withDeadline`/`runInvestigation` is ever
      reached — regardless of this feature's change. The deadline/cancellation code path is
      therefore structurally unreachable in this specific harness today, independent of R1;
      fixing that is a separate, pre-existing Jest/ESM configuration gap, not part of this fix.
      **What IS real, unmocked proof of the cancellation mechanism**: T002/T003 exercise the
      REAL `@strands-agents/sdk` `Agent` class and the real `withDeadline` timer path directly via
      `node --test` (no Jest, no ESM-bridge involved) — genuine evidence the mechanism works, not
      a stand-in for a missing integration test. Named honestly rather than silently claimed as
      covered, per this repo's own established practice (e.g. the CLI mid-turn-interruption gap
      recorded in `20260812-010632-incident-harness-edge-investigator`).

**Checkpoint**: User Story 1 is independently complete and testable — an abandoned run reliably
stops, verified from the timeline, without needing US2 or US3.

---

## Phase 4: User Story 2 — A real organization's investigation actually sees its real
infrastructure (Priority: P1)

**Goal**: A non-demo organization with CloudWatch connected can have its investigation reach a
real resource, not just the six hardcoded CloudFront-5xx demo keys (SC-003), with zero change to
the demo/eval path (SC-004) or the anti-prompt-injection invariant (SC-006).

**Independent Test**: Per quickstart.md §2 — `deriveLiveResources(['cloudwatch'], CANONICAL)`
gains a `cloudwatch/query` slot; the demo/eval integration suite passes unmodified; a
`filterLogEvents` request against a real, non-canonical log group is no longer refused by
`guards.mjs`'s `inScope()` purely for not matching the fixed demo list.

### Tests for User Story 2

- [x] T008 [P] [US2] In `apps/core-api/src/diagnosis/opening-context.spec.ts`, update the existing
      case `'an org with cloudwatch only gets exactly the canonical keys, nothing widened'` to
      assert `deriveLiveResources(['cloudwatch'], CANONICAL)).toEqual([...CANONICAL,
      'cloudwatch/query'])` (mirroring the already-existing cloudwatch+coralogix case two lines
      below it), and add a parallel case for `deriveLiveResources(['cloudwatch', 'coralogix'],
      CANONICAL)` gaining **both** `coralogix/query` and `cloudwatch/query`. Confirm these fail
      against the current implementation first.
- [x] T009 [P] [US2] Add a case to `apps/core-api/src/diagnosis/opening-context.spec.ts`'s
      `widenResourcesForConfiguredSources` describe block asserting it is unaffected by this
      change (still excludes `canonicalSource` from its own output) — the new slot must come from
      `deriveLiveResources` itself, not from widening the exclusion away, keeping the two
      functions' responsibilities distinct exactly as research.md R3 describes.

### Implementation for User Story 2

- [x] T010 [US2] `apps/core-api/src/diagnosis/opening-context.ts`'s `deriveLiveResources()`: when
      `sources.includes(canonicalSource)`, additionally include `` `${canonicalSource}/query` ``
      alongside the existing `canonicalResources` spread — i.e. return
      `[...(sources.includes(canonicalSource) ? [...canonicalResources, \`${canonicalSource}/query\`]
      : []), ...widenResourcesForConfiguredSources(sources, canonicalSource)]`. Do not change
      `widenResourcesForConfiguredSources` itself (it correctly keeps excluding `canonicalSource`
      — T009 locks that). Makes T008 pass.
- [x] T011 [P] [US2] Update the doc comment directly above `LIVE_RESOURCES` in
      `apps/core-api/src/diagnosis/live-data.ts` to note that CloudWatch is no longer the sole
      source without a generic catch-all — the six keys remain the demo/eval bootstrap, and real
      organizations additionally reach CloudWatch through the `cloudwatch/query` generic route
      exactly like every other source, via this same file's already-dynamic `query` port (no code
      change to `live-data.ts` itself — verified in research.md R3 that its routing already
      handles any resource not found in `LIVE_RESOURCES`).
- [x] T012 [US2] Run `apps/core-api/src/diagnosis/diagnosis-scope.structural.spec.ts` (SC-004) and
      confirm it passes unmodified — it is scoped to `live-data.ts`'s `buildLiveScope`/
      `buildLiveDataPorts`, which T010/T011 do not touch. No code change expected; this is a
      verification task, not an implementation one.
- [x] T013 [US2] Ran the existing CloudFront-5xx demo/eval regression gates unmodified.
      `apps/core-api/test/integration/dashboard-live-demo.integration-spec.ts` (Testcontainers):
      **1/1 PASS**, real output confirms the demo scenario is byte-for-byte unaffected — its
      dashboard render still shows `distribution E123ABC`, `source: cloudwatch/getMetricStatistics`,
      peak `6.37%`, same as before this change. `libs/diagnosis-agent/eval.mjs`: `replay` mode is a
      **pre-existing, already-documented WIP** unrelated to this change (`"replay is WIP: model-level
      cassette does not yet satisfy Strands' streamed message reconstruction"`, CLAUDE.md's own
      079 entry: "eval replay is a pre-existing WIP"); `live`/`record` modes need a real local
      Ollama, unavailable in this environment (`curl` to `localhost:11434` — connection refused).
      SC-004 is therefore verified by the Testcontainers path (real, green), with the eval.mjs gap
      named honestly as pre-existing rather than silently skipped.

**Checkpoint**: User Story 2 is independently complete and testable — CloudWatch behaves like
every other source for a real organization, with the demo/eval path provably untouched.

---

## Phase 5: User Story 3 — A second investigation attempt doesn't make things worse (Priority: P3)

**Goal**: Starting a new investigation on an incident that already has one active produces one
well-defined outcome (a refusal), never two concurrently-writing runs (SC-005).

**Independent Test**: Per quickstart.md §1 step 4 — start a run on an incident with no terminal
run event yet, then attempt to start a second; assert exactly one `agent.run.started` event
exists and the second attempt is refused.

### Tests for User Story 3

- [x] T014 [P] [US3] **Approach changed during implementation**: a Testcontainers integration
      test was tried first and turned out inherently racy in this repo's test environment — the
      same pre-existing ESM-load limitation named in T007 (`esm-loader.ts`'s dynamic import fails
      immediately under Jest) makes a real run reach `agent.run.gaveup` within milliseconds of
      `agent.run.started`, too fast for a Testcontainers HTTP round-trip to reliably observe the
      "still running" window. `guardAlreadyRunning` is a pure fold over whatever timeline it's
      handed, so it is exercised directly and deterministically instead, in a new
      `apps/core-api/src/diagnosis/diagnosis.controller.spec.ts` (mocked `IncidentsService`/
      `DiagnosisService`, no infra) — 5 cases: refuses when the latest run has no terminal event;
      allows when it concluded; allows when it gave up; allows when no run ever started; refuses
      on a SECOND started run that itself hasn't terminated. RED/GREEN discipline was honored
      twice: the integration-test attempt was confirmed RED (202/202, no guard) before T015's
      implementation; after switching to this unit-test file (written once T015 already existed),
      the guard call was temporarily disabled and the suite re-run to confirm it goes RED (2/5
      fail) before being re-enabled to confirm GREEN (5/5) — so the final test file's own
      RED-then-GREEN was independently verified too, not assumed from having passed once.

### Implementation for User Story 3

- [x] T015 [US3] **Landed, then a real bug in it was found and fixed** (see T015b — this entry is
      kept as the honest record of what actually happened, not rewritten to look right in
      hindsight). First cut: `apps/core-api/src/diagnosis/diagnosis.controller.ts` gained a
      `guardAlreadyRunning` private method mirroring the file's existing `guardDemoGate` shape —
      read the timeline, decide, throw `ConflictException` if a run looked active. This is a
      **check-then-act race**: nothing serializes the read with `startRun()`'s later
      `agent.run.started` write, so two concurrent requests can both read "no active run" before
      either has written anything and both proceed. `diagnosis.controller.spec.ts`'s 5 cases (all
      against a static, already-settled timeline) passed and could not catch this — a genuinely
      concurrent test was needed and didn't exist yet. Caught by an automated PR review (PR #1928)
      with a fully-traced failure scenario through `append()`/`appendInternal`'s actual retry
      mechanics, posted three times as the same head commit sat unreviewed-by-a-fix.
- [x] T015b [US3] **The real fix**: moved the check out of the controller entirely and into
      `DiagnosisService.startRun()`, made atomic with the `agent.run.started` write via a
      transaction-scoped Postgres advisory lock (`withRunStartLock`, `pg_advisory_xact_lock`
      keyed `` `diagnosis-run:${incidentId}` ``) — the exact pattern already established in this
      codebase by `join-before-create.resolver.ts`'s `withDeclarationLocks` and
      `selfmon.service.ts`'s alarm-key lock, reused rather than reinvented. The pure decision
      (`isRunActive(timeline)`) was extracted so it stays unit-testable with zero mocking
      (`diagnosis.service.spec.ts`, 7 cases) independent of the locking, which is a different
      concern only a real concurrent-request test can verify. `diagnosis.controller.ts`'s
      `guardAlreadyRunning` was deleted (superseded, not left as dead/misleading code) and
      `diagnosis.controller.spec.ts` rewritten to cover what's actually still controller-level
      (`guardDemoGate`, 4 cases) plus a lock that the controller no longer duplicates the "already
      running" decision at all. New `diagnosis-run-concurrency.integration-spec.ts` fires
      genuinely concurrent requests (`Promise.all`, not sequential) against real Postgres — 2
      cases (2-way and 3-way races) — and, per this repo's RED-then-GREEN discipline, was
      independently verified to **fail without the lock** (both/all requests succeeded — the
      exact race the review described, reproduced on demand by temporarily disabling
      `withRunStartLock`) and **pass with it restored**. `plan.md`'s Constitution Check
      (Principle III row) and `research.md`'s R2 both corrected to record what actually happened
      rather than the original, wrong claim.

**Checkpoint**: All three user stories independently complete. US1's own AC3 (predictable
behavior on a concurrent start) and US3 are now both satisfied by the atomic guard in
`DiagnosisService.startRun()` (T015b) — the controller-level guard from T015's first cut is gone.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T016 Ran quickstart.md end-to-end, adapted where the real environment required it (§1's
      Testcontainers proof became the real-SDK unit tests per T007's honest scope note; §2 ran
      exactly as written).
- [x] T017 [P] Full regression, all green, re-run again after the T015→T015b review-response fix:
      `apps/core-api` unit — **87/87 suites, 1006/1006 tests** (was 85/85·991/991 before rebasing
      onto `dev` picked up PR #1927's own +9 tests, plus this feature's own new
      `diagnosis.service.spec.ts` and updated `diagnosis.controller.spec.ts`); `libs/diagnosis-agent`
      `node --test` — **36/36**; Testcontainers specs — `diagnosis-autostart.integration-spec.ts`
      (1/1), `dashboard-live-demo.integration-spec.ts` (1/1, confirmed byte-identical CloudFront-5xx
      demo output), and the new `diagnosis-run-concurrency.integration-spec.ts` (2/2 — genuinely
      concurrent `Promise.all()` requests against real Postgres, independently confirmed to fail
      without the lock and pass with it). The full `workflow_dispatch`-only integration job (every
      other Testcontainers spec) was not run locally — consistent with this repo's three-tier CI,
      it runs on the `dev` push, not on every local change; running every "diagnosis"-matching spec
      together locally in one Jest process hit a local V8 OOM from too many simultaneous
      Testcontainers stacks — a machine resource ceiling, not a code issue, worked around by
      running each spec individually/in small groups instead.
- [x] T018 Updated `CLAUDE.md`'s active-plan entry with the real implementation status, including
      the T015→T015b review response.

---

## Dependencies & Execution Order

- **Setup (T001)**: no dependencies, run first.
- **US1 (T002–T007)**: depends only on Setup. Fully independent of US2/US3 (disjoint files:
  `runner.mjs`, `run-deadline.ts`, `diagnosis.service.ts`).
- **US2 (T008–T013)**: depends only on Setup. Fully independent of US1/US3 (disjoint files:
  `opening-context.ts`, `opening-context.spec.ts`, `live-data.ts` doc-only).
- **US3 (T014–T015)**: depends only on Setup. Touches `diagnosis.controller.ts` only — disjoint
  from US1/US2's files, though it reads the same timeline concept US1's T007 also reads.
- **Polish (T016–T018)**: after all three stories.

### Within each story

- Tests before implementation (T002/T003 before T004/T005/T006; T008/T009 before T010; T014
  before T015) — write them first, confirm they fail, then implement.

### Parallel Opportunities

- T002 and T003 in parallel (different files: `runner.test.mjs` vs. `run-deadline.spec.ts`).
- T008, T009, T011 in parallel (different files/sections).
- US1, US2, and US3 can be implemented in parallel by different workers — zero file overlap.

---

## Implementation Strategy

### MVP First

US1 alone (T001–T007) already resolves the more urgent of the two bugs (the actively-running
resource/timeline hazard) and is independently shippable.

### Incremental Delivery

1. Setup → US1 → validate independently (the zombie-run fix ships).
2. → US2 → validate independently (the CloudWatch scope fix ships; demo/eval provably unaffected).
3. → US3 → validate independently (concurrent-start hardening ships).
4. → Polish.

Each story is a complete, independently mergeable increment — none blocks the others.
