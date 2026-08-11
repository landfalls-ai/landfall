# Tasks: PD adapter — read schedules + escalation policies

**Input**: Design documents from `/specs/058-pd-schedules-escalation/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/pagerduty-adapter-reads.md, quickstart.md

**Tests**: Included — the spec explicitly requires fixture-driven unit tests per operation (FR-011,
SC-001–SC-003), following the existing `pagerduty-oncall.contract-spec.ts` pattern.

**Organization**: Tasks are grouped by user story (US1 = schedules/shift boundaries, US2 =
escalation-policy → named responders) per `spec.md`. Both are P1; US2 depends on one small piece of
shared logic built in Foundational (Phase 2), not on US1's public method — each story's own public
adapter method and tests are independently completable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1 or US2 — maps to `spec.md`'s two user stories
- All file paths are relative to the repo root

---

## Phase 1: Setup

**Purpose**: Confirm the existing extension point and dependency; no new scaffolding needed (this
is a pure extension of an existing, already-wired monorepo lib).

- [ ] T001 Confirm `@pagerduty/pdjs` is already declared in `libs/integrations/package.json`
      (`"@pagerduty/pdjs": "^2.2.4"`) and that no version bump or new dependency is required (per
      research.md R1). No file changes expected from this task — it is a verification gate before
      writing code that assumes the client is already available.

**Checkpoint**: Confirmed — no setup work required beyond this check.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared types and the one piece of logic both user stories need — resolving "who is
currently on-call for a given PagerDuty schedule id" — extracted so US2's `schedule_reference`
target resolution (FR-008) reuses it rather than re-implementing shift-window parsing.

**⚠️ CRITICAL**: Both user story phases depend on this phase's types; US2 additionally depends on
this phase's shared current-on-call helper (T004).

- [ ] T002 [P] Add `ScheduleQuery`, `ScheduleShift`, `ScheduleResolution`, `ScheduleReadResult`
      interfaces to `libs/integrations/src/pagerduty-adapter.ts` per `data-model.md`'s "New types"
      section (field names/types verbatim). Place them near the existing `OnCallQuery`/
      `OnCallReadResult` interfaces for consistency. No re-export changes needed —
      `libs/integrations/src/index.ts` already does `export * from './pagerduty-adapter'`.
- [ ] T003 [P] Add `EscalationPolicyQuery`, `EscalationPolicyReadResult` interfaces to
      `libs/integrations/src/pagerduty-adapter.ts` per `data-model.md`'s "New types" section,
      importing `EscalationLevel`/`OnCallResponder` from `@landfall/oncall`'s `libs/oncall/src/types.ts`
      (the adapter does not redefine these — `EscalationPolicyReadResult.levels` is literally typed
      `EscalationLevel[]`, per FR-007/contracts/pagerduty-adapter-reads.md's compatibility check).
- [ ] T004 Implement a private helper method on `PagerDutyIntegrationAdapter` in
      `libs/integrations/src/pagerduty-adapter.ts` — e.g.
      `private async currentAndNextForSchedule(client: PdClientLike, scheduleId: string, sinceIso: string, untilIso: string, nowMs: number): Promise<ScheduleResolution>` —
      that calls `client.get('/schedules/${scheduleId}', { data: { since: sinceIso, until: untilIso } })`,
      throws `PagerDuty GET /schedules/{id} HTTP ${status}` on `res.ok === false` (matching
      `readOnCall`'s existing error-throw convention), parses
      `res.data.schedule.final_schedule.rendered_schedule_entries`, and returns `{ scheduleId,
      current, next }` per `contracts/pagerduty-adapter-reads.md`'s `readSchedules` step 4–5
      (current = entry with `start <= now < end`; next = entry with smallest `start >= now`; both
      `null` when none match). Maps each entry's `user` to an `OnCallResponder` with `role: 'other'`,
      `escalationPolicyRef: ''`, `provenance: { lookupSeq: -1, query: '/schedules/${scheduleId}' }`
      (depends on T002).

**Checkpoint**: Shared types + shared schedule-resolution helper exist and compile. US1 and US2 can
now proceed (US2 depends specifically on T004).

---

## Phase 3: User Story 1 - Resolve current + next on-call per schedule with shift boundaries (Priority: P1) 🎯 MVP

**Goal**: `PagerDutyIntegrationAdapter.readSchedules(config, query, ctx)` returns, for one or more
requested schedule ids and a `since`/`until` window, the current and next on-call responder(s) with
exact shift start/end boundaries — fully matching FR-001/FR-003/FR-004/FR-005/FR-006/FR-010.

**Independent Test**: Call `readSchedules` against a recorded fixture PagerDuty
`GET /schedules/{id}` response via the injected fake client and assert the returned current/next
on-call + shift boundaries match the fixture — no dependency on US2, #213, or #210.

### Tests for User Story 1 ⚠️

> Write these first; they must FAIL until the Implementation tasks below land.

- [ ] T005 [P] [US1] Contract-spec: successful resolution with an active + a next shift, in
      `libs/integrations/test/pagerduty-schedules.contract-spec.ts` (new file, mirrors
      `pagerduty-oncall.contract-spec.ts`'s `fakePd()` pattern) — asserts `current`/`next`
      responders and their `startsAt`/`endsAt` match the fixture exactly (spec Acceptance Scenario 1
      / SC-001).
- [ ] T006 [P] [US1] Contract-spec: no coverage in part of the window → honest `null` for
      `current` and/or `next` (never fabricated), in the same file (spec Acceptance Scenario 2 /
      Edge Cases).
- [ ] T007 [P] [US1] Contract-spec: missing `apiToken` → throws before any client call, zero calls
      recorded on the fake client (spec Acceptance Scenario 3, mirrors
      `pagerduty-oncall.contract-spec.ts`'s existing "missing token" test).
- [ ] T008 [P] [US1] Contract-spec: `res.ok === false` (HTTP error) on one of several requested
      schedule ids → the whole operation throws, no partial result returned (spec Edge Cases: "the
      whole operation fails").
- [ ] T009 [P] [US1] Contract-spec: multiple schedule ids requested together → each schedule's
      result is returned distinctly, keyed by `scheduleId`, in the same order requested (spec
      Acceptance Scenario 4 / FR-010).

### Implementation for User Story 1

- [ ] T010 [US1] Implement `readSchedules(config: IntegrationConfigValues, q: ScheduleQuery, ctx: VerifyContext): Promise<ScheduleReadResult>`
      on `PagerDutyIntegrationAdapter` in `libs/integrations/src/pagerduty-adapter.ts` — guards on
      missing `apiToken` (throw `'apiToken required'`, matching `readOnCall`), resolves `nowMs` from
      `ctx.nowMs ?? Date.now()`, calls `this.currentAndNextForSchedule()` (T004) once per
      `q.scheduleIds` entry, and returns `{ schedules: [...] }` in request order (depends on T004).
      Makes T005–T009 pass.

**Checkpoint**: User Story 1 is fully functional and independently testable — `readSchedules`
exists, is fail-closed, and is covered by fixture-driven tests with zero real network calls.

---

## Phase 4: User Story 2 - Resolve escalation policy levels to named responders (Priority: P1)

**Goal**: `PagerDutyIntegrationAdapter.readEscalationPolicy(config, query, ctx)` returns a given
escalation policy's levels, in ascending order, each resolved to named `OnCallResponder[]` — shaped
so `buildEscalationChain()` (`libs/oncall/src/escalation.ts`) accepts the result as `policyLevels`
unmodified, fulfilling FR-002/FR-007/FR-008/FR-009/SC-002/SC-004.

**Independent Test**: Call `readEscalationPolicy` against a recorded fixture PagerDuty
`GET /escalation_policies/{id}` response via the injected fake client and assert the returned
levels are ordered, every responder is named, and the result can be passed straight into
`buildEscalationChain()` — testable without US1's public method existing (only its internal helper,
T004, which is already in place from Phase 2).

### Tests for User Story 2 ⚠️

> Write these first; they must FAIL until the Implementation tasks below land.

- [ ] T011 [P] [US2] Contract-spec: multi-level policy with `user_reference` targets → ordered
      levels, each responder resolved to a name (never a bare PagerDuty user id), in
      `libs/integrations/test/pagerduty-escalation-policy.contract-spec.ts` (new file, mirrors
      `pagerduty-oncall.contract-spec.ts`'s pattern) (spec Acceptance Scenario 1 / SC-002).
- [ ] T012 [P] [US2] Contract-spec: a level whose target is `type: 'schedule_reference'` → resolved
      to the person(s) currently on-call for that schedule (inject a fake client whose
      `/schedules/{id}` response yields a known current on-call user; assert the escalation level
      carries that resolved responder, not an unresolved schedule reference) (spec Acceptance
      Scenario 2 / FR-008), in the same file.
- [ ] T013 [P] [US2] Contract-spec: missing `apiToken` → throws before any client call (spec
      Acceptance Scenario 3), in the same file.
- [ ] T014 [P] [US2] Contract-spec: policy with no rules, or rules resolving to no responder →
      returns `{ policyRef, levels: [] }`, does NOT throw (spec Acceptance Scenario 4 / FR-009), in
      the same file.
- [ ] T015 [P] [US2] Contract-spec: `res.ok === false` (HTTP error) → throws, distinguishing this
      from T014's honest-empty case (spec FR-006 applied to this operation), in the same file.
- [ ] T016 [US2] Unit test: feed a resolved fixture result through `buildEscalationChain()`
      (`@landfall/oncall`) and assert `chain.source === 'pagerduty-policy'` with a non-empty
      `levels` array — the SC-004 compatibility check from `quickstart.md`, added either to
      `pagerduty-escalation-policy.contract-spec.ts` or as a small dedicated test in the same file
      (depends on T011 existing as a fixture to reuse; can share its fixture data).

### Implementation for User Story 2

- [ ] T017 [US2] Implement `readEscalationPolicy(config: IntegrationConfigValues, q: EscalationPolicyQuery, ctx: VerifyContext): Promise<EscalationPolicyReadResult>`
      on `PagerDutyIntegrationAdapter` in `libs/integrations/src/pagerduty-adapter.ts` — guards on
      missing `apiToken` (same convention), calls
      `this.clientFactory(token).get('/escalation_policies/${q.policyId}')`, throws on
      `res.ok === false`, then for each rule (0-based index `i`) in
      `res.data.escalation_policy.escalation_rules` (ordered): resolves `user_reference` targets
      directly (`responderId/displayName/email:undefined/role: roleForLevel(i + 1)/
      escalationPolicyRef: q.policyId`); resolves `schedule_reference` targets by calling
      `this.currentAndNextForSchedule()` (T004) with a **fixed ±1 hour window around `nowMs`**
      (`sinceIso = new Date(nowMs - 3600_000).toISOString()`, `untilIso = new Date(nowMs + 3600_000).toISOString()`
      — resolved during `/speckit.analyze`/task creation, see finding F2), taking only
      `.current.responders` (`.next` is irrelevant — an escalation rule fires now, not at a future
      shift boundary) and **overriding** each resulting responder's `role` to `roleForLevel(i + 1)`
      rather than the helper's default `'other'`, so role stays consistent with `user_reference`-
      resolved responders at the same position (resolved during task creation, see finding F1);
      skips any other target `type`. Drops rules that resolve to zero responders (contributes no
      level) and renumbers the remaining levels `1..N` in original order (per
      `contracts/pagerduty-adapter-reads.md` step 5–6). Returns
      `{ policyRef: q.policyId, levels }` — empty `levels` array, never a throw, when no rule
      resolves to a responder (depends on T004, T003). Makes T011–T016 pass.

**Checkpoint**: User Story 2 is fully functional and independently testable — `readEscalationPolicy`
exists, reuses the schedule-resolution helper for FR-008, and is covered by fixture-driven tests.
Both user stories now work independently; together they satisfy the story's full acceptance
criteria.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Confirm the whole feature meets its success criteria with zero collateral damage to
existing behavior.

- [ ] T018 [P] Run `pnpm nx test integrations --testPathPattern='pagerduty-oncall.contract-spec'`
      and confirm it passes UNMODIFIED — zero change to `verify`/`readOnCall` behavior or their
      existing test file (spec SC-005).
- [ ] T019 [P] Run the full `libs/integrations` unit suite
      (`pnpm nx test integrations`) and confirm 100% pass, including the two new contract-spec
      files (spec SC-003).
- [ ] T020 Walk through `quickstart.md`'s inline REPL example manually (or as a scratch script) to
      sanity-check the end-to-end shape of both new operations' output against the documented
      examples, including the `buildEscalationChain()` handoff.
- [ ] T021 [P] Review `libs/integrations/src/pagerduty-adapter.ts`'s file-header comment (currently
      describes the adapter as of feature 018c/028) and extend it with one sentence noting the two
      new read-only operations added by this feature (058) and their consumers (#213, #210) —
      matching the file's existing documentation convention.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS both user stories (US2 specifically needs
  T004; US1 needs T002).
- **User Story 1 (Phase 3)**: Depends on Foundational (T002, T004). No dependency on US2.
- **User Story 2 (Phase 4)**: Depends on Foundational (T003, T004). Does **not** depend on US1's
  public `readSchedules` method (T010) — only on the shared internal helper (T004) — so US1 and US2
  implementation can proceed in parallel once Phase 2 is done.
- **Polish (Phase 5)**: Depends on both user stories being complete.

### Within Each User Story

- Tests (T005–T009 / T011–T016) before implementation (T010 / T017) — write first, confirm they
  fail, then implement.
- Each story's checkpoint is reached when its own tests pass without touching the other story's
  files.

### Parallel Opportunities

- T002 and T003 (Phase 2) can run in parallel — different type groups, same file but
  non-overlapping regions; land as two small sequential edits if strict same-file parallelism is a
  concern.
- All of T005–T009 (US1 tests) can be written in parallel (same new file, independent `it()` blocks
  — sequence the actual edits, but they have no logical dependency on each other).
- All of T011–T016 (US2 tests) can similarly be drafted in parallel.
- Once Phase 2 (T002–T004) is done, the US1 implementation (T010) and the US2 implementation
  (T017) can proceed in parallel by two different people/agents, since T017 only calls T004 (already
  landed), not T010.
- T018, T019, T021 (Phase 5) are independent and parallelizable; T020 is a manual walkthrough best
  done last.

---

## Parallel Example: Foundational → both stories

```bash
# Phase 2 (sequential edits to the same file, but logically independent):
Task: "Add ScheduleQuery/ScheduleShift/ScheduleResolution/ScheduleReadResult types (T002)"
Task: "Add EscalationPolicyQuery/EscalationPolicyReadResult types (T003)"
Task: "Implement currentAndNextForSchedule() helper (T004)"

# Once Phase 2 lands, both stories in parallel:
Task: "US1 tests + readSchedules() implementation (T005-T010)"
Task: "US2 tests + readEscalationPolicy() implementation (T011-T017)"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup — verification only).
2. Complete Phase 2 (Foundational — types + shared helper).
3. Complete Phase 3 (US1 — `readSchedules`).
4. **STOP and VALIDATE**: run T005–T009 green, independent of US2.
5. This alone satisfies half the story's acceptance criteria ("Adapter returns current + next
   on-call per schedule with shift boundaries") and is mergeable on its own if desired — though the
   GitHub story #212 names both reads as required, so Phase 4 should follow immediately after.

### Incremental Delivery

1. Setup + Foundational → shared foundation ready.
2. Add US1 (`readSchedules`) → test independently.
3. Add US2 (`readEscalationPolicy`) → test independently (reuses Foundational's helper, not US1's
   public method).
4. Polish → confirm zero regression to `readOnCall`/`verify` and run the full suite.

---

## Notes

- No web/API-surface, UI, or `apps/core-api` change anywhere in this task list — enforced by FR-012;
  every task's file path is under `libs/integrations/` (per plan.md's Project Structure).
- No migration, no new event type, no new npm dependency — consistent with plan.md's Technical
  Context and Constitution Check (PASS, no deviations).
- Commit after each task or logical group, consistent with repo convention.
- `libs/oncall/src/escalation.ts` and `libs/oncall/src/types.ts` are read-only reference points for
  this feature (T003, T016) — this feature does not modify `libs/oncall` at all.
