---

description: "Task list template for feature implementation"
---

# Tasks: Escalation Timer

**Input**: Design documents from `/specs/056-escalation-timer/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/escalation-timer.md, quickstart.md

**Tests**: Included — plan.md's Testing section calls for both fixture-based unit tests on the pure `libs/oncall` functions and Testcontainers integration specs, matching this epic's sibling stories (#207/#208/#209).

**Organization**: Tasks are grouped by user story (spec.md: US1–US3 are P1, US4 is P2) to enable independent implementation and testing of each story.

**Known pre-existing scaffolding**: two rough task issues, #243 ("Escalation chain resolution: PD policy levels + org fallback list") and #244 ("Escalation timer sweep + next-level page draft"), were hand-authored against story #210 before this epic had a full spec/plan/tasks breakdown. The tasks below supersede them; T010/T017 (chain resolution) and T014 (the sweep) cover the same ground as #243/#244 respectively — check those issues' content/any linked work before duplicating effort, do not create parallel tickets for the same code.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- File paths are exact per plan.md's Project Structure

## Path Conventions

Single project (NestJS monorepo, Option 1 per plan.md) — `libs/oncall/src/`, `apps/core-api/src/oncall/`, `libs/persistence/prisma/`, tests under the matching `test/`/`test/integration/` directories.

---

## Phase 1: Setup

**Purpose**: Confirm the concrete migration slot; no new dependencies to install (plan.md — zero new npm packages).

- [ ] T001 Confirm the next available Prisma migration number against the current `dev` HEAD (last is `0029_opsgenie_alert_link`; this feature's migration is expected to be `0030_oncall_escalation_config` but MUST be re-confirmed at task-start time in case a sibling in-flight story claimed it first) and scaffold `libs/persistence/prisma/migrations/0030_oncall_escalation_config/` (directory only, empty `migration.sql`).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared types, event vocabulary, idempotency-key extension, and the DB schema every user story phase below builds on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 [P] Add the `OnCallEscalationConfig` Prisma model to `libs/persistence/prisma/schema.prisma` — tenant-scoped, `FORCE ROW LEVEL SECURITY`, `@@unique([tenantId])`, fields `timeoutMinutes Int @default(5)` + `fallbackResponders Json` (data-model.md).
- [ ] T003 Write `libs/persistence/prisma/migrations/0030_oncall_escalation_config/migration.sql`: create the `OnCallEscalationConfig` table + its RLS policy (mirror `0017_integration_configs`'s policy shape) + the `landfall_list_oncall_escalation_tenant_ids()` `SECURITY DEFINER` function that returns only tenant ids with an OPEN incident carrying an outstanding page, granted to `landfall_app` (research.md R2, mirrors `0012_slo_tenant_discovery`'s `landfall_list_slo_tenant_ids`). Depends on: T002.
- [ ] T004 [P] Extend `libs/oncall/src/types.ts` with `EscalationChainResolution`, `EscalationRoundState`, `EscalationConfig`, `StandingApprovalPort`, `EscalationPolicyPort` (data-model.md, contracts/escalation-timer.md) — port interfaces, PLUS a safe-default `AlwaysRefuseApprovalPort` implementing `StandingApprovalPort` whose `getValidApproval()` always resolves `null`. This is not a placeholder to swap out later so much as the load-bearing fail-closed default: **T014 (US1) binds to this stub from the very first PR that makes the sweep able to send anything at all**, so unattended escalation sends are refused-by-default from day one of this feature's rollout, not merely from whenever story #211's own PR happens to land. (Rationale: this repo's incremental per-task-PR delivery means US1 can merge and deploy before US4/#211 do — sequencing the approval gate as a "later, P2" addition would leave a real unattended-send window with no gate at all, a genuine Principle V violation during rollout, not just a documentation gap. See plan.md Constitution Check / Complexity Tracking.)
- [ ] T005 [P] Extend `libs/oncall/src/events.ts`: add `ONCALL_EVENT_TYPES.escalationExhausted = 'oncall.escalation.exhausted'`, an `escalationExhaustedEvent(resolutionSeq, levelsTried, chainSource, policyRef?, at)` builder, and update `isOnCallEvent()` to recognize it (data-model.md).
- [ ] T006 [P] Extend `libs/oncall/src/paging.ts` with `escalationIdempotencyKey(incidentId, responderId, resolutionSeq, level)` = `` `${pagingIdempotencyKey(...)}:L${level}` `` (research.md R4).
- [ ] T007 [P] Unit tests for T005/T006: extend `libs/oncall/test/paging.spec.ts` with `escalationIdempotencyKey` cases (uniqueness across level/responder/round) and add `libs/oncall/test/escalation-events.spec.ts` for the new event builder + `isOnCallEvent` recognition.

**Checkpoint**: Foundation ready — user story implementation can now begin.

---

## Phase 3: User Story 1 - Silence past the timeout escalates automatically (Priority: P1) 🎯 MVP

**Goal**: A periodic sweep detects a page outstanding past the org's timeout (no ack, no join) and sends the next-level page via the org's fallback responder list, recording the escalation on the timeline.

**Independent Test**: Page a responder, let a short configured timeout elapse with no ack/join, verify the next fallback-list responder is paged and a timeline event records it — no PagerDuty dependency required for this story's own demonstration (spec Assumptions).

### Tests for User Story 1

- [ ] T008 [P] [US1] Unit tests for `outstandingPages(timelineSnapshot, config, now)` in `libs/oncall/test/escalation-sweep.spec.ts`: past-timeout-unanswered → outstanding; acked-before-timeout → not outstanding; joined-before-timeout → not outstanding; acked seconds before `now` → not outstanding (the race in spec Acceptance Scenario 1.3). Write first; must fail before T009.
- [ ] T011 [P] [US1] Unit tests for the fallback-list branch of `resolveNextResponder()` in `libs/oncall/test/escalation.spec.ts`: resolves next fallback-list entry; empty/absent list → `no-chain-configured`. Write first; must fail before T010.

### Implementation for User Story 1

- [ ] T009 [US1] Implement `outstandingPages(timelineSnapshot, config, now)` in `libs/oncall/src/escalation-sweep.ts` (research.md R3 — pure, no I/O, `now` passed explicitly). Depends on: T008, T004.
- [ ] T010 [US1] Implement `resolveNextResponder()` in `libs/oncall/src/escalation.ts`, fallback-list branch only (the PagerDuty-policy branch is T017/US2) — returns `EscalationChainResolution` (`resolved` / `no-chain-configured`), never a fabricated responder (FR-006). Depends on: T011, T004.
- [ ] T012 [US1] Implement `EscalationConfigService` in `apps/core-api/src/oncall/escalation-config.service.ts` — `get(tenantId)` (returns documented defaults when no row exists) and `set(tenantId, {timeoutMinutes, fallbackResponders})` (validates `timeoutMinutes > 0` integer and each fallback entry has `responderId`, per data-model.md's validation rules), both inside `withTenant`. Depends on: T003.
- [ ] T013 [US1] Implement `EscalationConfigController` (`GET`/`PUT /o/:slug/oncall/escalation-config`) in `apps/core-api/src/oncall/escalation-config.controller.ts`, mirroring `oncall-egress.controller.ts`'s `SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('admin', ...)` shape (contracts/escalation-timer.md). Depends on: T012.
- [ ] T014 [US1] Implement `EscalationSweepService` in `apps/core-api/src/oncall/escalation-sweep.service.ts`: `@Cron` every 60s (research.md R1) → call `landfall_list_oncall_escalation_tenant_ids()` → per tenant, re-enter `withTenant`, read the relevant timeline slice, call `outstandingPages()`, call `resolveNextResponder()` (fallback-list path for this story), **call the injected `StandingApprovalPort.getValidApproval(tenantId)` and, on `null`, append a refusal timeline event with a named reason and skip the send entirely (FR-007) — this check is NOT optional or deferred, it gates every send from this task's first version**, otherwise draft+send the escalation page through the existing feature-009 approval-gated comms path using `escalationIdempotencyKey`, append the page event extended with `escalationLevel`/`chainRef`/`standingApprovalVersion` (data-model.md). Depends on: T003, T009, T010, T013, T004.
- [ ] T015 [US1] Register `EscalationConfigService`, `EscalationConfigController`, `EscalationSweepService` in `apps/core-api/src/oncall/oncall.module.ts`, binding `StandingApprovalPort` to T004's `AlwaysRefuseApprovalPort` stub (the real, #211-backed binding is T025's job — swapping this line, nothing else). Depends on: T013, T014.
- [ ] T016 [US1] Integration test in `apps/core-api/test/integration/oncall-escalation.integration-spec.ts` (Testcontainers, new file): escalate-on-timeout via fallback list; no-escalate when acked/joined before timeout; no-escalate on a late-ack race; **and — because T015 binds the always-refuse stub — confirm that with no approval-port override, every one of the above "escalates" assertions actually observes a refusal-recorded, zero-send outcome instead, proving the fail-closed default is real and not just documented.** A second setup within this same spec that binds a fake `StandingApprovalPort` returning a valid approval is what the "escalates" assertions above actually run against. Depends on: T015.

**Checkpoint**: User Story 1 fully functional and independently testable via the fallback-list chain (PagerDuty not required).

---

## Phase 4: User Story 2 - Chain from PagerDuty when configured, else org fallback (Priority: P1)

**Goal**: Chain resolution also follows the org's PagerDuty escalation policy when one is configured/resolvable, and reports honest `lookup-failed`/`no-chain-configured` outcomes otherwise.

**Independent Test**: Given a fixture PD escalation policy for one org and a fixture fallback list for another, verify resolution picks the right source for each — a pure function test, no timer.

### Tests for User Story 2

- [ ] T018 [P] [US2] Unit tests for the PD-policy branch of `resolveNextResponder()` in `libs/oncall/test/escalation.spec.ts`: PD policy resolvable → next PD level; PD lookup fails + no fallback configured → terminal `lookup-failed`; PD lookup fails + fallback IS configured → resolves via fallback list with `substitutedAfterLookupFailure: true` (FR-005/FR-014 — distinct from the ordinary "PD simply not configured" fallback case, which must NOT carry that flag); neither PD nor fallback configured → `no-chain-configured`. Write first; must fail before T017.

### Implementation for User Story 2

- [ ] T017 [US2] Implement the PagerDuty-policy branch of `resolveNextResponder()` in `libs/oncall/src/escalation.ts`, consuming `EscalationPolicyPort` (T004) as opaque input data (research.md R6) — `[BLOCKED: #212]` for wiring the *real* PagerDuty adapter; the branch itself ships and is fully unit-testable now against #212's documented contract shape via a fixture/fake port. Depends on: T018, T010.
- [ ] T019 [US2] Wire `EscalationSweepService` to try the PD-policy branch (T017) before falling back to the org fallback list, per FR-004/FR-005 precedence — `[BLOCKED: #212]` for the real adapter binding only; the precedence logic itself is testable with a fake `EscalationPolicyPort`. Depends on: T014, T017.
- [ ] T020 [US2] Integration test additions in `oncall-escalation.integration-spec.ts`: PD-unconfigured org still escalates via fallback list (unblocked today); neither configured → `no-chain-configured` recorded honestly, no fabricated page (unblocked today); PD-configured org escalates via PD levels — `[BLOCKED: #212]`, added as a skipped/pending case with a comment pointing at the block until #212 lands. Depends on: T019.

**Checkpoint**: Full chain resolution (US1+US2) functional; PD branch ships pre-wired and unblocks automatically once #212 lands (no rework needed).

---

## Phase 5: User Story 3 - An exhausted chain is loud, never silent (Priority: P1)

**Goal**: When every level of the resolved chain has been tried with no ack/join, append exactly one loud `oncall.escalation.exhausted` event.

**Independent Test**: Drive a fixture two-responder chain through consecutive timeouts with no response from either; verify the exhaustion event appears once.

### Tests for User Story 3

- [ ] T022 [P] [US3] Unit tests for `isExhausted(round, chainLength)` in `libs/oncall/test/escalation-sweep.spec.ts`: last level timed out → exhausted; a level still within its timeout → not exhausted; already-exhausted round queried again → still reports exhausted (idempotent read, not a re-trigger). Write first; must fail before T021.

### Implementation for User Story 3

- [ ] T021 [US3] Implement `isExhausted(round, chainLength)` in `libs/oncall/src/escalation-sweep.ts`. Depends on: T022, T009.
- [ ] T023 [US3] Wire `EscalationSweepService` to, when `isExhausted()` is true, check the timeline for an existing `oncall.escalation.exhausted` event for that `resolutionSeq` first (FR-011) and only then append one via T005's builder — never a second one for the same round. Depends on: T014, T021, T005.
- [ ] T024 [US3] Integration test in `oncall-escalation.integration-spec.ts`: two-level fixture chain exhausts → exactly one `oncall.escalation.exhausted` event; repeated/overlapping sweep ticks after exhaustion → still exactly one. Depends on: T023.

**Checkpoint**: US1+US2+US3 — the full P1 scope of this feature — functional; escalation is never silently swallowed at any point (running out of chain, PD lookup failure, or missing config all produce a visible, honest outcome).

---

## Phase 6: User Story 4 - Escalation pages require, and honor, the standing pre-approval (Priority: P2)

**Goal**: Escalation actually goes out for an org with a real, valid standing approval (not just refused-by-default forever), sourced from story #211's real approval store, with the refusal reason and re-grant behavior explicitly verified.

**Important**: the *gate itself* (refuse-by-default, refusal is never mistaken for exhaustion) is **already load-bearing as of T014/T015/T016** (Phase 3) — it is not deferred to this phase. What THIS phase adds is (a) the real, #211-backed `StandingApprovalPort` binding so escalation can actually send once an org has a genuine approval, and (b) the specific re-grant/version-tracking behavior. This phase being P2 reflects "PagerDuty-caliber real approval isn't wired yet," never "the safety gate isn't wired yet."

**Independent Test**: With story #211 available (or faked to return a valid approval), verify escalation proceeds normally once a valid approval exists, and that revoking it reverts to the refused state T016 already proved.

### Tests for User Story 4

- [ ] T026 [P] [US4] Integration test in `oncall-escalation.integration-spec.ts`: with a *real* (or #211-faked) approval granted, escalation proceeds and `standingApprovalVersion` is recorded on the sent page event (FR-009); approval revoked mid-incident → next sweep tick reverts to the refused/no-send state; approval re-granted → the sweep tick after that proceeds normally again (not a permanent per-round dead end, spec Acceptance Scenario 4.2). Write first; must fail before T025.

### Implementation for User Story 4

- [ ] T025 [US4] Swap `oncall.module.ts`'s `StandingApprovalPort` DI binding from T004/T015's `AlwaysRefuseApprovalPort` stub to the real, #211-backed implementation. `[BLOCKED: #211]` — until #211 lands, this task cannot start, but nothing about US1–US3's shipped behavior depends on it: the stub keeps refusing safely in the meantime (T016 already proves this). Depends on: T026, T015.

**Checkpoint**: All four user stories functional. Per plan.md's Constitution Check, the FR-007 guardrail is live from T015 onward — this phase only replaces its backing store, it does not introduce it.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: The remaining Success Criteria (SC-002, SC-005) and edge cases not already covered by a single user story's own tests, plus final validation.

- [ ] T027 [P] Overlapping-sweep-tick idempotency test (SC-002) in `oncall-escalation.integration-spec.ts`: fire two sweep passes concurrently/back-to-back against the same unanswered round and assert exactly one page is sent per level, never two. Depends on: T014.
- [ ] T028 [P] Restart-safety test (SC-005): a unit test on `outstandingPages()`/`isExhausted()` proving both are computed purely from a fresh timeline snapshot + `now`, with no field read from any process-local/module-level state, in `libs/oncall/test/escalation-sweep.spec.ts`. Depends on: T009, T021.
- [ ] T029 Freeze-on-close regression test: `EscalationSweepService` MUST NOT evaluate or escalate an incident that is not OPEN (FR-012, mirrors feature 028's freeze-on-close), in `oncall-escalation.integration-spec.ts`. Depends on: T014.
- [ ] T030 Reconfigured-timeout regression test: lowering `timeoutMinutes` mid-incident is honored by the *next* sweep tick using the current value, not a value captured at page-send time (FR-013), in `oncall-escalation.integration-spec.ts`. Depends on: T014.
- [ ] T031 Run `quickstart.md` end-to-end (locally or via the same Testcontainers harness) and confirm every numbered step's expected outcome; fix any drift found before marking this feature ready for review. Depends on: T016, T020, T024, T026, T027, T028, T029, T030.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational only. No dependency on US2/US3 — independently demonstrable via the fallback-list chain (spec Assumptions). Structurally *includes* US4's approval gate in refuse-by-default form (T014/T015) — see the note under Phase 6 for why this is not a layering violation.
- **User Story 2 (Phase 4)**: Depends on Foundational + US1 (extends `resolveNextResponder()` and `EscalationSweepService` US1 already created). Its PD-adapter-binding tasks (T017/T019/T020's PD case) are additionally `[BLOCKED: #212]`.
- **User Story 3 (Phase 5)**: Depends on Foundational + US1 (extends `escalation-sweep.ts` and `EscalationSweepService` US1 already created). Independent of US2 — exhaustion logic works the same regardless of which chain source produced the levels.
- **User Story 4 (Phase 6)**: Depends on US1 (T015's stub binding). Its one task (T025) is `[BLOCKED: #211]` outright — the safety property itself does not wait on this phase, only the ability to ever actually send does.
- **Polish (Phase 7)**: Depends on all four user stories being complete.

### Parallel Opportunities

- T002/T004/T005/T006 (Foundational, different files) run in parallel; T007 waits on T005+T006.
- Within US1: T008 and T011 (tests, different files) run in parallel; T010 and T012 run in parallel once their respective test/schema prerequisites land.
- Within US2: T018 alone (test) before T017.
- Within US3: T022 alone (test) before T021.
- T027/T028 (Polish) run in parallel; both are read-only-of-behavior additions with no shared file.

---

## Parallel Example: Foundational Phase

```bash
Task: "Extend libs/oncall/src/types.ts with EscalationChainResolution, EscalationRoundState, EscalationConfig, StandingApprovalPort, EscalationPolicyPort"
Task: "Extend libs/oncall/src/events.ts with ONCALL_EVENT_TYPES.escalationExhausted + builder"
Task: "Extend libs/oncall/src/paging.ts with escalationIdempotencyKey(...)"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (US1) — escalation via the org fallback list, fully functional with zero dependency on stories #211/#212, and already fail-closed on the approval gate via T004's stub (so this MVP is safe to merge and deploy on its own, ahead of #211/#212 landing).
3. **STOP and VALIDATE**: run T016's integration test + the relevant `quickstart.md` steps (1–3, 5, 8) independently. Note that step 6 (the approval-gate check) is also already true at this point, just always in the "refused" branch until US4/#211 lands.
4. This is a legitimate, demoable MVP: an org with no PagerDuty at all gets working escalation, safely gated the whole time.

### Incremental Delivery

1. Setup + Foundational → foundation ready.
2. US1 → fallback-list escalation works end-to-end (MVP).
3. US2 → PD-policy branch added; PD case unblocks automatically once #212 lands, no rework.
4. US3 → exhausted chains become loud instead of silently stopping.
5. US4 → the standing-approval gate (already live and refusing since US1) starts actually approving sends, once #211's real approval store is wired in.
6. Polish → the remaining cross-cutting success criteria (idempotency under overlap, restart-safety, freeze-on-close, live-reconfiguration) plus a full `quickstart.md` pass.

### Notes on the two `[BLOCKED: ...]` tasks

T017/T019/T020 (PD case) and T025 (real approval port) are written so the *behavior this feature owns* ships and is fully tested today; only the literal call into a sibling story's not-yet-existing adapter is blocked. This mirrors story #208's sequencing against #206/#207 in this same epic — do not treat "blocked" as "cannot start," only as "cannot bind to the real adapter yet."
