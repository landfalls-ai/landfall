---

description: "Task list for: Manual Declare Appends `incident.opened`"

---

# Tasks: Manual Declare Appends `incident.opened`

**Input**: Design documents from `/specs/20260831-062001-declare-incident-opened-event/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all present)

**Tests**: Included — the spec's FR-008/FR-009 explicitly require both new tests and verified-
unmodified-intent updates to existing ones; this is a behavior-correctness bugfix where the
Testcontainers integration suite is the only thing that actually exercises the affected code path
(no unit-test coverage of `IncidentsService.create()` exists today — research.md R4).

**Organization**: Grouped by user story per spec.md. Both user stories in this spec are Priority
P1 — US1 (the fix itself) and US2 (proof the other four `create()` callers are untouched) ship
together; neither is optional for a correct release, per spec.md's own "Why this priority" note
on US2 ("a fix that closes the gap for manual declares while silently corrupting demo-incident
seeding... is not a net improvement").

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 or US2, per spec.md
- File paths are exact, verified against live source during planning (research.md)

---

## Phase 1: Setup

**Purpose**: No new project, dependency, or scaffolding is needed — this is a same-file behavior
change to an existing service and controller. One confirmation task only.

- [ ] T001 Confirm the local Testcontainers integration stack runs (`pnpm dev:up`, then `pnpm nx
  run-many -t test:integration --projects=core-api` against `main`/`dev` unmodified) — establishes
  a known-green baseline before any change, since (per CLAUDE.md) this suite does NOT gate PRs and
  is the only thing that would have caught this feature's own design-review findings if skipped.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The actual production-code fix. Both user stories' tests depend on this being
correct — US1 tests assert the new behavior; US2 tests assert everything else is unaffected by it.

**⚠️ CRITICAL**: Do not start Phase 3/4 test-writing until this phase's code compiles and the
existing (pre-change) test suite still passes against it with the new parameter unused.

- [ ] T002 In `apps/core-api/src/incidents/incidents.service.ts`, add an `opts?: {
  appendOpenedEvent?: boolean }` parameter to `IncidentsService.create()`'s signature (after the
  existing `source` parameter), defaulting to `{}`/undefined so every existing call site (no
  argument change required at any of them) keeps its exact current behavior.
- [ ] T003 In the same file, inside the `createIncident(tx)` closure (the function passed to `tx
  ? await createIncident(tx) : await withTenant(...)`), immediately after the existing
  `tx.incidentMetrics.create(...)` call: when `opts?.appendOpenedEvent` is true, call
  `await this.appendEventInTx(tx, tenantId, created.id, { type: 'incident.opened', expectedSeq: 0,
  payload: {} }, 'human', actor)`, then re-read the row (`const refreshed = await
  tx.incident.findUnique({ where: { id: created.id } })`) and return `refreshed ?? created`
  instead of the stale `created` object (data-model.md's "return-value wrinkle" section — the
  in-memory `created` object predates the refold `appendEventInTx` triggers). Depends on T002.
- [ ] T004 [P] In `apps/core-api/src/incidents/incidents.controller.ts`, update
  `IncidentsController.create()` to call `this.incidents.create(slug, req.user!.sub, undefined,
  'manual', { appendOpenedEvent: true })` — the ONLY call site in the entire codebase that sets
  this new flag (research.md R5's whole point: every other caller — `TriggersService.ingest`,
  `SelfmonService`, `DemoSeedService` ×2, `IncidentsService.seedDemoIncidents()` — keeps calling
  `create()` with zero argument changes). Also update this method's docblock ("Create an incident
  with an empty ordered timeline") to reflect that it is no longer literally empty. Depends on
  T002 (signature must exist), independent file from T003.
- [ ] T005 Run `pnpm nx build core-api` (or the repo's typecheck target) to confirm T002-T004
  compile together with no other call site needing a change (verifies FR-002's "zero argument
  change at every other caller" claim mechanically, not just by inspection).

**Checkpoint**: The fix exists and compiles; no test has been updated yet, so the FULL existing
integration suite is expected to have ~13 failing seq assertions at this point (per research.md
R2b) — that is the expected, diagnosed state, not a surprise, and is what Phase 4 fixes.

---

## Phase 3: User Story 1 - A manually-declared incident has a real status from the moment it exists (Priority: P1) 🎯 MVP

**Goal**: `POST /o/:slug/incidents` (the dashboard's declare action) produces an incident whose
`status` reads `"open"` from every read surface immediately, with zero further timeline events.

**Independent Test**: Call `POST /o/:slug/incidents` directly (no other events appended) and read
back status from the create response, the list endpoint, the state endpoint, and the metrics
rollup — all four MUST show `"open"`, not `null`.

### Tests for User Story 1

- [ ] T006 [P] [US1] In `apps/core-api/test/integration/incidents.integration-spec.ts`, add a new
  `it(...)` (separate from the existing "appends an ordered sequence..." test, which already needs
  its own seq-bump in Phase 4 — do not conflate the two): `POST /o/:slug/incidents` alone, then
  assert the response body has `status: 'open'`, and `GET .../events` returns exactly one event —
  `{ seq: 0, type: 'incident.opened', actorType: 'human' }` with `payload.number` equal to the
  incident's own `number` (FR-004, FR-009a, SC-001, SC-002).
- [ ] T007 [P] [US1] In `apps/core-api/test/integration/incidents-list.integration-spec.ts` (or
  wherever that suite's fixtures live), add a case: declare an incident via `POST
  /o/:slug/incidents` with no further appends, then `GET /o/:slug/incidents` (list) and assert the
  returned item's `status` is `'open'`, not `null` (FR-004's list-surface requirement).
- [ ] T008 [P] [US1] In `apps/core-api/test/integration/metrics.integration-spec.ts`, add a case:
  declare an incident via `POST /o/:slug/incidents` with no further appends, then `GET
  /o/:slug/metrics` and assert `byStatus.open` counts it, and `bySeverity` does NOT include it
  under any key (severity stays null — FR-005/SC-003, this is the integration-level assertion
  `research.md` R4 says a pure-function rollup test alone cannot substitute for).

### Implementation for User Story 1

No additional implementation beyond Phase 2 — the fix is the shared root-cause change; these
tests are what prove it. If any test above fails after Phase 2, the fix in T002/T003 has a defect
to correct before proceeding.

**Checkpoint**: User Story 1 is independently verifiable — declare an incident, see `status:
"open"` everywhere, with no other work needed.

---

## Phase 4: User Story 2 - Every other incident-creation path is byte-for-byte unaffected (Priority: P1)

**Goal**: Prove, not assume, that `TriggersService.ingest`, `SelfmonService`, `DemoSeedService`
(both call sites), and `IncidentsService.seedDemoIncidents()` are unaffected — and bring the
existing integration suite's hardcoded seq assumptions up to date with the one new event on the
one path that changed.

**Independent Test**: Run each of the four other paths' own test coverage and confirm their first
self-appended event still lands at its existing, unchanged seq — zero `ConflictException`s.

### Tests for User Story 2

- [ ] T009 [P] [US2] Add a new regression test exercising `IncidentsService.seedDemoIncidents()`
  directly — no existing coverage of this method was found (research.md R4/R5). Suggested
  location: a new `apps/core-api/src/incidents/seed-demo-incidents.spec.ts` (unit-level, mocking
  Prisma/`appendEvent` the way `demo-seed.service.spec.ts` does) OR a new integration case in
  `apps/core-api/test/integration/` if a real DB round-trip is preferred — implementer's choice,
  but it MUST assert every seeded demo incident ends up with its OWN scripted `incident.opened` at
  seq 0 (title/status/severity from `libs/simulation/src/demo-incidents.ts`), not the new
  synthetic empty-payload one, and that no `ConflictException` is thrown or logged via the
  method's own `catch` (research.md R5 — this is the path a naive `source`-keyed gate would have
  silently broken).
- [ ] T010 [P] [US2] Run (and if no existing coverage, add a minimal case to) whatever test file
  covers `SelfmonService`'s incident creation — confirm its `expectedSeq: 0` append for
  `incident.triggered`-equivalent still succeeds unchanged (`selfmon.service.ts:332,344-349`).
- [ ] T011 [P] [US2] Run the existing trigger-ingest suites unmodified —
  `apps/core-api/src/triggers/opsgenie-link.spec.ts`, `pagerduty-webhook.spec.ts`, and any other
  `TriggersService.ingest`-covering spec — confirm zero failures (these mock the append call per
  research.md's corrected R2 finding, so no seq-bump is expected here; this task is verification,
  not modification).
- [ ] T012 [P] [US2] Run `apps/core-api/src/demo/demo-seed.service.spec.ts` unmodified — confirm
  zero failures (`DemoSeedService` never sets the new opt-in, so its hardcoded `expectedSeq: 0`
  for `demo.marked` is untouched; verification only, per research.md R3).

### Seq-bump updates for User Story 2 (the ~12-file surface identified in research.md R2b)

Each of the following creates an incident via `POST /o/:slug/incidents` and then appends its own
next event at a hardcoded `expectedSeq` starting at `0`. Each now needs: its first hardcoded
`expectedSeq` bumped by one, and any assertion on an exact seq array / event-type array /
timeline-length extended by one leading `{ seq: 0, type: 'incident.opened' }` entry. These are
independent files — safe to parallelize.

- [ ] T013 [P] [US2] Update `apps/core-api/test/integration/incidents.integration-spec.ts`'s
  EXISTING "appends an ordered sequence and projects timeline + state" test (distinct from T006's
  new test): bump its first append's `expectedSeq` from `0` to `1`, extend the asserted seq array
  from `[0, 1, 2]` to `[0, 1, 2, 3]` and the type array to prepend `'incident.opened'`, and update
  the timeline-length assertion from `3` to `4`.
- [ ] T014 [P] [US2] Update `apps/core-api/test/integration/resilience.integration-spec.ts` (seq
  bump on its create+append pair).
- [ ] T015 [P] [US2] Update `apps/core-api/test/integration/incidents-list.integration-spec.ts`
  (seq bump — distinct from T007's new case in the same file).
- [ ] T016 [P] [US2] Update `apps/core-api/test/integration/realtime-split.integration-spec.ts`
  (seq bump).
- [ ] T017 [P] [US2] Update `apps/core-api/test/integration/realtime.integration-spec.ts` (seq
  bump).
- [ ] T018 [P] [US2] Update `apps/core-api/test/integration/lifecycle-emails.integration-spec.ts`
  (seq bump).
- [ ] T019 [US2] Update `apps/core-api/test/integration/incident-number.integration-spec.ts` (seq
  bump) AND explicitly verify its existing assertion that the appended `incident.opened`'s payload
  carries `number: 5` still passes now that it is the SECOND `incident.opened` on the timeline
  (the new synthetic seq-0 one also carries `number`, per data-model.md; `applyEvent`'s case is a
  plain override, so the later, real one must still win — confirm this holds, don't just assume
  it). Not marked [P]: this one needs the extra verification step read carefully before editing.
- [ ] T020 [P] [US2] Update `apps/core-api/test/integration/incident-pagination.integration-spec.ts`
  (seq bump).
- [ ] T021 [P] [US2] Update `apps/core-api/test/integration/mcp-connector.integration-spec.ts` —
  THREE separate create+append call sites in this file (research.md R2b); bump all three.
- [ ] T022 [P] [US2] Update `apps/core-api/test/integration/metrics.integration-spec.ts` (seq
  bump — distinct from T008's new case in the same file).
- [ ] T023 [P] [US2] Update
  `apps/core-api/test/integration/incident-metrics-rebuild.integration-spec.ts` (seq bump across
  its several append call sites).
- [ ] T024 [P] [US2] Update
  `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts` (seq bump
  across its several append call sites — the largest single file in this list).

**Checkpoint**: All five `create()` callers have explicit, passing regression coverage; the full
existing integration suite passes again, now correctly reflecting the one new event on the one
path that changed.

---

## Phase 5: Polish & Cross-Cutting Concerns

- [ ] T025 Run the FULL integration suite (`pnpm nx run-many -t test:integration
  --projects=core-api`) end-to-end and confirm 100% green — per CLAUDE.md this suite does not gate
  PR CI (only lint/typecheck/unit do), so this is the only mechanical check that would catch a
  missed seq-bump before `dev`.
- [ ] T026 [P] Walk `quickstart.md` steps 1-5 end-to-end against a local `pnpm dev:up` stack,
  including its step 4 regression checks for all four unaffected callers.
- [ ] T027 [P] Re-read `IncidentsService.create()`'s and `appendEventInTxImpl`'s existing
  docblocks (e.g. the "creator becomes a participant by construction" claim referenced in
  research.md R7) and confirm none of them now describe stale behavior; update any that do.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Phase 1. BLOCKS Phase 3 and Phase 4 — both stories' tests
  exercise the same code change.
- **User Story 1 (Phase 3)**: Depends on Phase 2. Independent of Phase 4 (can run in parallel with
  it once Phase 2 lands, since T006-T008 touch different assertions than T013-T024 even where they
  share a file — e.g. T007/T015 are both in `incidents-list.integration-spec.ts` but add/edit
  different, non-overlapping cases).
- **User Story 2 (Phase 4)**: Depends on Phase 2. Not gated on Phase 3's completion, but MUST land
  before merge alongside it — see spec.md's US2 priority note; this is a "both ship together"
  pair, not a strict sequence.
- **Polish (Phase 5)**: Depends on Phase 3 AND Phase 4 both complete.

### Parallel Opportunities

- T002-T005 (Phase 2) are mostly sequential (same-file edits building on each other; T004 is the
  one parallelizable file).
- Within Phase 3, T006/T007/T008 are three different files — fully parallel.
- Within Phase 4, T009-T012 (four different test-verification tasks) and T013-T024 (twelve
  different files) are all parallelizable against each other, EXCEPT T019 which calls for extra
  care and is called out as non-[P] for attention, not a real file dependency.
- Phase 3 and Phase 4 can proceed in parallel once Phase 2 is done, per above.

---

## Parallel Example: Phase 4's file-update tasks

```bash
# Once Phase 2 (T002-T005) is merged, launch the independent seq-bump updates together:
Task: "Update incidents.integration-spec.ts's existing ordered-sequence test (seq bump)"
Task: "Update resilience.integration-spec.ts (seq bump)"
Task: "Update incidents-list.integration-spec.ts (seq bump)"
Task: "Update realtime-split.integration-spec.ts (seq bump)"
Task: "Update realtime.integration-spec.ts (seq bump)"
Task: "Update lifecycle-emails.integration-spec.ts (seq bump)"
Task: "Update incident-pagination.integration-spec.ts (seq bump)"
Task: "Update mcp-connector.integration-spec.ts (seq bump, 3 call sites)"
Task: "Update metrics.integration-spec.ts (seq bump)"
Task: "Update incident-metrics-rebuild.integration-spec.ts (seq bump)"
Task: "Update incident-metrics-projection.integration-spec.ts (seq bump)"
# incident-number.integration-spec.ts (T019) done separately — needs the extra number-precedence check
```

---

## Implementation Strategy

### MVP First

1. Phase 1 (T001) — baseline.
2. Phase 2 (T002-T005) — the actual fix. **This is the smallest possible correct change** — do
   not skip T005's build check; it is what verifies FR-002's "zero other call site changes"
   promise mechanically.
3. Phase 3 (T006-T008) — prove the fix works. This alone is a demoable MVP (the declare button now
   produces a real status), but per spec.md's US2 priority note, do NOT ship without Phase 4 —
   this is not a staged rollout, it's a correctness pair.
4. Phase 4 (T009-T024) — prove nothing else broke, and bring the existing suite's assumptions up
   to date. Both phases 3 and 4 gate the same PR.
5. Phase 5 (T025-T027) — final validation sweep, in particular T025 since the integration suite
   does not run on the PR itself.

### Why no "incremental story-by-story deploy" here

Unlike a typical multi-story feature, US1 and US2 are not sequential value increments — US2 is the
safety net for US1's change, not a separate capability. Per spec.md: "a fix that closes the
`status: null` gap for manual declares while silently corrupting demo-incident seeding... is not a
net improvement." Treat Phases 2-4 as one PR-sized unit of work; Phase 1 and Phase 5 bookend it.

---

## Notes

- [P] tasks = different files, no dependencies on each other.
- This tasks list reflects the SPEC AS REVISED after the mandatory senior design review
  (constitution v1.3.0) — see spec.md's Revision Note and research.md R1/R5/R6 for what the first
  draft got wrong and why the task list below (an opt-in flag, reused append pipeline, ~12-file
  seq-bump surface) looks the way it does rather than the smaller, source-gated version a first
  pass would have produced.
- Commit after each phase, not each task — Phase 2's three files are one logical unit; Phase 4's
  twelve file updates are naturally one mechanical commit (or a few grouped ones) rather than
  twelve individual commits.
