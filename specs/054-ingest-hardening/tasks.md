---

description: "Task list for feature 054: Paging-Tool Ingest Hardening"
---

# Tasks: Paging-Tool Ingest Hardening (Tests, Replay/Flood Posture, Docs)

**Input**: Design documents from `/specs/054-ingest-hardening/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ingest-hardening.md, quickstart.md

**Tests**: This story's entire purpose *is* test/verification coverage — every user story below is
test-shaped by design (spec.md FR-001–FR-007), so test tasks are included throughout, not optional.

**Organization**: Tasks are grouped by user story (P1, P2, P3 from spec.md) for independent
implementation and testing.

## ⚠️ Story-level dependency (verified at task-generation time, 2026-08-07)

`apps/core-api/src/triggers/` currently contains **no PagerDuty or Opsgenie code**
(`grep -rl "pagerduty\|opsgenie" apps/core-api/src/triggers/` returns nothing), and
`apps/core-api/test/integration/` has no `trigger-pagerduty*`/`trigger-opsgenie*` spec file yet.
Sibling stories **#206** (PagerDuty Webhooks v3 inbound) and **#207** (Opsgenie action webhook
inbound, `specs/052-opsgenie-webhook-ingest/`) have not merged their controllers/guards/
normalizers as of this writing. Every task below that references a concrete PD/OG guard,
controller, or normalizer file is **blocked on that sibling story's implementation landing
first** — each such task is marked `[BLOCKED: #206]` or `[BLOCKED: #207]` below. Tasks that do
not need the concrete code yet (writing the doc skeleton, the shared uniform-rejection test
helper) are not blocked and can start immediately.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- **[BLOCKED: #NNN]**: Cannot start until the referenced sibling story's implementation is on
  this branch's base

## Path Conventions

Single project (NestJS monorepo, backend-only) — `apps/core-api/src/`, `apps/core-api/test/`,
`docs/` at repository root, per plan.md's Project Structure.

---

## Phase 1: Setup

**Purpose**: Scaffolding shared by every user story below; nothing here depends on #206/#207.

- [ ] T001 Create `docs/integrations/` directory and stub `docs/integrations/paging-tool-setup.md`
      with section headers (PagerDuty, Opsgenie) per plan.md's Project Structure and research.md R3.
- [ ] T002 [P] Add a shared test helper `apps/core-api/test/integration/support/uniform-rejection.ts`
      exporting an `assertUniformRejection(responses: Response[])` function that diffs a set of
      HTTP responses and fails if their status code or body differ — used by every "byte-identical
      rejection" assertion in US1 (contracts/ingest-hardening.md's rejection-response table).

**Checkpoint**: Setup complete; US1/US2/US3 phases below can proceed once their per-story
blockers clear.

---

## Phase 2: Foundational

No cross-story blocking infrastructure beyond Phase 1 — this story adds no shared
model/service/migration of its own (data-model.md: zero new entities). Each user story phase
below is independently blocked only on its own sibling story's code landing.

**Checkpoint**: N/A — proceed directly to user story phases.

---

## Phase 3: User Story 1 - Fail-closed under attack or malformed input (Priority: P1) 🎯 MVP

**Goal**: Prove both PD and OG ingest endpoints reject bad-signature/replayed/malformed input the
same fail-closed, oracle-free way feature 040's SNS endpoint does (spec.md US1, FR-001–FR-004).

**Independent Test**: Run the two new Testcontainers integration suites below in isolation; all
assertions pass against a real Postgres with no manual step.

- [X] T003 [P] [US1] ~~[BLOCKED: #206]~~ **unblocked 2026-08-08** — the marker's stated basis
      ("no PagerDuty code in `apps/core-api/src/triggers/`") is discharged: `pagerduty.controller.ts`,
      `pagerduty.service.ts`, `pagerduty-signature.guard.ts` and `pagerduty-secrets.ts` are all on
      `dev`. Wrote `apps/core-api/test/integration/trigger-pagerduty-hardening.integration-spec.ts`:
      valid signed `incident.triggered` opens an incident, with the normalizer's title/entity/severity
      and the `externalRef` a follow-up attaches by; a second, DIFFERENT event about the same
      PagerDuty incident is `linked` rather than opening a second room (contracts/ingest-hardening.md,
      spec.md Scenario 1).
- [X] T004 [P] [US1] ~~[BLOCKED: #206]~~ Extended T003's suite: five distinct invalid-auth causes —
      the three required (wrong secret, tampered signature, missing signature header) plus unknown
      organization slug and an organization with no webhook secret configured, both of which sit in
      the same rejection class in contracts.md and are the two that make the difference an
      enumeration oracle — each rejected with a response `assertUniformRejection` (T002) confirms is
      byte-identical across all five (spec.md Scenario 2, contracts.md rejection-response table).
- [ ] T005 [P] [US1] [BLOCKED: #206] Extend T003's suite: redelivering the identical
      `incident.triggered` payload results in exactly one incident and exactly one timeline event
      — assert both counts explicitly (spec.md Scenario 3, FR-004, data-model.md's alert-link
      entity).
- [ ] T006 [P] [US1] [BLOCKED: #207] Write `apps/core-api/test/integration/trigger-opsgenie-hardening.integration-spec.ts`
      (or extend #207's own integration spec file if it already exists on this branch's base by
      the time this task starts — check before creating a duplicate, per research.md R4): valid
      signed `Create` action opens an incident.
- [ ] T007 [P] [US1] [BLOCKED: #207] Extend T006's suite: three distinct invalid-auth causes,
      `assertUniformRejection`-checked, mirroring T004.
- [ ] T008 [P] [US1] [BLOCKED: #207] Extend T006's suite: redelivered `Create` → exactly one
      incident, exactly one event; separately, a redelivered `Acknowledge`/`Close` for an
      already-processed event appends no duplicate event (spec.md Scenario 3, FR-004).
- [ ] T009 [US1] [BLOCKED: #206, #207] Add one shared assertion (co-located in whichever of T003/
      T006 lands second, per research.md R4) POSTing a payload shaped like neither CloudWatch,
      Datadog, PagerDuty, nor Opsgenie to each of the four `POST /triggers*` routes and confirming
      422 with zero partial incident on each (spec.md Scenario 4, FR-003).
- [ ] T010 [US1] [BLOCKED: #206] Add the edge-case assertion: a correctly-signed PD
      `incident.escalated`/`incident.resolved` webhook whose `incident_key` was never seen before
      is handled without creating a new incident (attach-if-match-else-audited-no-op) — see
      spec.md's "well-formed but unknown alertId, non-create event type" edge case.
- [ ] T011 [US1] [BLOCKED: #207] Same edge case for Opsgenie's `Close`/`Acknowledge` action on an
      unlinked `alertId`.

**Checkpoint**: US1 independently delivers the whole fail-closed/idempotency guarantee and is
demonstrable on its own once #206/#207 land.

---

## Phase 4: User Story 2 - Cost-ascending check ordering (Priority: P2)

**Goal**: Prove structurally that a rejected request never reaches a later, more expensive check
— the mechanism that makes US1's flood-safety claim hold under load (spec.md US2, FR-005/FR-006).

**Independent Test**: Unit-level tests with a mocked repository/Prisma client injected into each
guard; assert call counts, no real database or HTTP layer needed.

- [ ] T012 [P] [US2] [BLOCKED: #206] Write `apps/core-api/src/triggers/pagerduty.guard.spec.ts`
      (or extend the file #206 ships, if #206 already includes one — check first): inject a
      mocked repository per research.md R5; assert a structurally-malformed request results in
      **zero** mock calls (FR-006, contracts.md ordering contract step 1-2).
- [ ] T013 [P] [US2] [BLOCKED: #206] Extend T012: a well-formed request with an invalid secret
      results in **at most one** mock call (the org secret lookup) and no further calls
      (contracts.md ordering contract step 3-4).
- [ ] T014 [P] [US2] [BLOCKED: #207] Write `apps/core-api/src/triggers/opsgenie-webhook.guard.spec.ts`
      (or extend #207's existing guard spec if present) mirroring T012.
- [ ] T015 [P] [US2] [BLOCKED: #207] Extend T014 mirroring T013.
- [ ] T016 [US2] [BLOCKED: #206, #207] Confirm (read, do not modify) that both guards' request
      body reading enforces a fixed size cap before full buffering, matching feature 040's
      `MAX_BODY_BYTES` pattern (FR-007); if no cap exists in #206/#207's shipped code, file this
      as a blocking finding in this task rather than silently passing — the cap is a **precondition
      this story tests, not one it adds** (contracts.md size-cap contract).

**Checkpoint**: US2 independently proves the ordering guarantee that underwrites US1's flood
claim; can be verified/delivered even before US1's full integration suite if #206/#207 land their
guard code before their controller/service wiring.

---

## Phase 5: User Story 3 - Admin setup documentation (Priority: P2)

**Goal**: A person unfamiliar with the implementation can go from "I have a PagerDuty/Opsgenie
account" to "a test alert appears as a Landfall incident" using only the written doc (spec.md US3,
FR-008/FR-009).

**Independent Test**: Manually walk `docs/integrations/paging-tool-setup.md` end-to-end against a
running `dev:up` (or live `dev`) environment.

- [ ] T017 [US3] Write the PagerDuty section of `docs/integrations/paging-tool-setup.md` (started
      in T001): where to find the org's ingest URL + secret (via feature 041's integrations page),
      exact PagerDuty Webhooks v3 subscription steps, and how to send PagerDuty's test-event
      feature. `[BLOCKED: #206]` for verifying the exact URL path and secret-location UI copy —
      the section can be drafted from #206's contract doc first and confirmed once merged.
- [ ] T018 [US3] Write the Opsgenie section of the same doc: ingest URL + secret location, exact
      Opsgenie action-webhook configuration steps, and the required 2027-04-05 end-of-life note
      (spec.md Scenario 2, FR-008). `[BLOCKED: #207]` for the same reason as T017.
- [ ] T019 [US3] [BLOCKED: #206, #207] Manually walk the completed doc end-to-end per
      quickstart.md §4 against a `dev:up` environment; record pass/fail of each doc step in this
      story's implementation PR description (SC-003, FR-009).

**Checkpoint**: US3 independently delivers adoptability; can ship as soon as #206/#207's actual
URL/secret UX is stable, even if US1/US2's full test matrix is still being finished.

---

## Phase 6: Polish & Cross-Cutting

- [ ] T020 [P] Run `apps/core-api/test/integration/trigger.integration-spec.ts` (unmodified) and
      confirm it is still green and has zero diff attributable to this story (FR-010, SC-004,
      contracts.md regression contract).
- [ ] T021 Update this story's implementation PR description with: which of T003–T019 required
      adjusting once #206/#207's actual shipped shape (route paths, guard class names, response
      status codes) differed from this plan's assumptions — plan.md's Technical Context notes the
      exact route paths are "owned by #206/#207," so a divergence here is expected, not a defect.

---

## Dependencies & Execution Order

- **Phase 1 (Setup)**: No dependencies. Start immediately.
- **Phase 2 (Foundational)**: N/A for this story.
- **US1 (P1)**: Blocked on #206 (T003–T005, T009 partially, T010) and #207 (T006–T008, T009
  partially, T011) landing. T003–T005 and T006–T008 are independent of each other (different
  providers) and can proceed in parallel once their respective sibling story lands.
- **US2 (P2)**: Same per-provider blocking as US1, but independent *of* US1 — US2's unit tests do
  not require US1's integration suite to exist first, only the same underlying guard code.
- **US3 (P2)**: Independent of US1/US2's test code; only needs #206/#207's actual URL/secret UX,
  which typically stabilizes before their full test suites are finished — T017/T018 can be
  drafted early from the sibling stories' contract docs and confirmed late.
- **Polish**: T020 has no blocker (the file already exists today). T021 depends on the rest of
  this story being substantially complete.

## Parallel Execution Examples

Once #206 has merged (independently of #207's status):
```
T003, T004, T005, T012, T013, T017(draft), T020 — all can run in parallel (different files,
PagerDuty-only or provider-agnostic).
```

Once #207 has merged (independently of #206's status):
```
T006, T007, T008, T014, T015, T018(draft) — all can run in parallel.
```

## Implementation Strategy

**MVP = US1 alone**, gated per-provider on #206/#207. If only #206 has landed by the time this
story is picked up, T003–T005, T010, T012, T013 (the PagerDuty half of US1/US2) can be completed
and merged as a partial increment; the Opsgenie half follows once #207 lands. US3's documentation
can be drafted in parallel with either half and finalized once both are stable.
