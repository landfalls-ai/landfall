# Tasks: Coralogix Query Capability Example

**Input**: Design documents from `/specs/20260830-170207-real-account-agent-gaps/`
**Prerequisites**: plan.md, spec.md, research.md

**Tests**: Included — spec.md's Acceptance Scenarios and Success Criteria are structural/HTTP-shaped
and explicitly require live verification (FR-002/SC-002), so test tasks are load-bearing here, not
optional decoration.

**Organization**: Single user story (US1) — this feature's entire remaining scope after the Scoping
Note excluded issue #1208's other two asks. No Setup or Foundational phase: no new infra, no new
dependency, one existing file touched.

## Phase 1: User Story 1 - A real Coralogix connection's first query attempt succeeds (Priority: P1) 🎯 MVP

**Goal**: The Coralogix `query` operation's capability descriptor documents a concrete example
DataPrime query — using `discoverQuery()`'s already-shipped syntax family rather than an
independent guess — so the model's first live attempt is syntactically valid instead of a guess.

**Independent Test**: Read `CoralogixPlugin.operations()`'s `query` entry and confirm `params.query`
embeds a copy-pasteable example; submit that example through the plugin's `query` operation and
confirm a non-400 response.

### Tests for User Story 1 ⚠️

> Written first, confirmed failing (no example present) before T004's implementation. NOTE
> (research.md R2): this plugin currently has NO unit spec at all, and `libs/signals/jest.config.ts`
> only picks up `test/**/*.spec.ts` — a spec placed under `src/plugins/coralogix/` would silently
> never run. The new file below is the one location that actually executes. These tests prove the
> example is advertised, well-formed, and reaches the plugin's real request-building code — they do
> NOT prove Coralogix accepts it (a stub cannot prove that); only Phase 2's live call can.

- [ ] T001 [P] [US1] Create `libs/signals/test/coralogix.plugin.spec.ts` (new file — no existing
  coverage to extend).
- [ ] T002 [P] [US1] Structural test: `operations()`'s `query` entry's `params.query` string
  contains a concrete example query (not just the current bare type description), and
  `params.lookbackMinutes` is documented too (FR-007) — assert on the literal strings once chosen
  in T004/T005, so a future accidental revert is caught.
- [ ] T003 [P] [US1] HTTP-shaped test: stub `fetchImpl` (the pattern every sibling plugin's test in
  `libs/signals/test/` already uses); invoke `query` with the exact example string from
  `params.query` and assert the request body's `query` field matches verbatim, and that a
  200-shaped stub response resolves without throwing. Runnable in CI without a real credential —
  proves reachability/well-formedness only (see NOTE above), not Coralogix's actual acceptance.

### Implementation for User Story 1

- [ ] T004 [US1] In `libs/signals/src/plugins/coralogix/coralogix.plugin.ts`'s `operations()`, extend
  the `query` operation's `params.query` hint with a concrete, minimal example using the same
  DataPrime verb/pipe syntax family as `discoverQuery()` (`coralogix.plugin.ts:103-108`) — e.g. in
  the shape of `source logs | limit 10` (FR-001, FR-003, FR-006: text-only change to the existing
  `Record<string,string>` hint, no new `OperationDescriptor` field). Keep it single-line and free of
  literal `; ` (spec.md Edge Cases — `runner.mjs` joins hints with `'; '`).
- [ ] T005 [US1] Same `operations()` call, same `query` entry: add a `params.lookbackMinutes` hint
  matching the one `discover` already documents (FR-007) — `query()`'s implementation already
  honors this param (`coralogix.plugin.ts:111-112`); only the descriptor was missing it.
- [ ] T006 [US1] Run T002/T003 and confirm both pass against T004/T005.

**Checkpoint**: User Story 1's structural/CI-verifiable acceptance scenarios (1, 3) are done; scenarios
2 and 4 need a real Coralogix connection and are covered by Phase 2 below.

---

## Phase 2: Live verification (FR-002, SC-002, SC-003)

**Goal**: Prove the example is not just plausible-looking but actually accepted by Coralogix's real
DataPrime endpoint — the same standard issue #1208 itself was verified against (079/081's live
AWS/Coralogix run), and the reason `research.md`/`plan.md` mark this as load-bearing rather than
optional polish.

- [ ] T007 [US1] Using a real, working Coralogix connection (the same class of connection 079/081's
  live verification used), submit the T004 example query verbatim through the plugin's `query`
  operation (a small ad hoc script or an existing integration-test harness pointed at real
  credentials — whichever this repo's existing live-verification convention uses for other
  providers, e.g. `apps/core-api/test/integration/signals.integration-spec.ts`'s pattern) and record
  the response status. MUST be 200, not 400 (Acceptance Scenario 2, SC-002). This is also, as a side
  effect, the first live proof either `discover`'s or `query`'s DataPrime syntax has actually worked
  against a real Coralogix tenant (research.md R1) — record that observation too.
- [ ] T008 [US1] If reachable, spot-check Acceptance Scenario 4 / SC-003 end-to-end: run (or resume)
  a live investigation against an org with a real Coralogix connection reaching the `query` operation,
  and confirm the previously-reported repeated-HTTP-400-on-first-attempt pattern does not reproduce.
  If no such live investigation is readily available in this pass, record that explicitly as a
  follow-up rather than silently marking it done (matches this repo's convention of recording, not
  hiding, an unverified acceptance scenario — see e.g. `specs/119-local-investigation-harness`'s own
  honestly-recorded gaps, later closed by `specs/120-harness-findings-fix`).
- [ ] T009 [US1] Record T007/T008's actual results (status codes observed, any follow-up needed) in
  this feature's PR description per this repo's live-verification convention (spec.md's own Scoping
  Note models the same "verified against live source, not assumed" standard).

**Checkpoint**: SC-001/SC-002 verified live; SC-003 verified live or explicitly flagged as a recorded
follow-up, never silently skipped.

## Dependencies & Execution Order

- T001 (new test file) before T002/T003 (tests written into it).
- T002/T003 (tests) before T004/T005 (implementation) — write-tests-first per this feature's Tests
  section.
- T004/T005 before T006 (confirm tests pass).
- T006 (CI-verifiable acceptance) before Phase 2 (live verification) — no reason to spend a live
  Coralogix call on a change that hasn't even passed its own stubbed test yet.
- T007 before T008 (T008's live investigation spot-check is only worth running once T007 has already
  confirmed the example itself is accepted).

## Implementation Strategy

Single-story, single-file, single PR. No MVP-slicing needed beyond Phase 1 vs. Phase 2 — Phase 1
alone (structural + stubbed-HTTP tests, T001-T006) is safely mergeable and CI-verifiable on its own;
Phase 2 (T007-T009) is the live-credential proof this repo's own delivery discipline (constitution
VII) requires before the feature is considered actually done, not merely code-complete.
