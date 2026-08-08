# Tasks: PD incident create/ack/resolve from the room (approval-gated)

**Input**: Design documents from `/specs/060-pd-write-actions/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included — Constitution Principle VII requires test-backed
delivery for this repo.

**Organization**: Tasks are grouped by user story (US1/US2/US3, priorities
from spec.md).

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [ ] T001 Run `pnpm nx run-many -t build,test --projects=integrations,core-api,web` and confirm a clean baseline before starting

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The new credential field + write methods every user story's
tasks build on.

- [ ] T002 Add `writeApiToken` (`type: 'secret'`, `required: false`) to `PagerDutyIntegrationAdapter.configSchema.fields` in `libs/integrations/src/pagerduty-adapter.ts`, distinct from the existing `apiToken`/`webhookSecret` fields (research.md R2)
- [ ] T003 Implement `createIncident(config, params, ctx)`, `acknowledgeIncident(config, params, ctx)`, `resolveIncident(config, params, ctx)` on `PagerDutyIntegrationAdapter` — each reads ONLY `config.writeApiToken`, fails closed (throws a named "write credential not configured" error) when absent, and otherwise calls the corresponding PD REST write endpoint via the existing injectable `PdClientFactory`/`PdClientLike` seam (extended with a `post`/`put` method as needed) — depends on T002
- [ ] T004 [P] Unit tests in `libs/integrations/test/pagerduty-write.contract-spec.ts` — fixture-driven, covering: success for each of the 3 methods; missing-`writeApiToken` failure (distinct error from a PagerDuty-side failure); a PagerDuty-side failure (bad id / permission / transport) surfaced as an honest detail; confirms zero read of `apiToken` anywhere in these three methods — depends on T003

**Checkpoint**: The credential-gated write methods exist and are independently tested — user story implementation can begin.

---

## Phase 3: User Story 1 - Propose and approve a PagerDuty incident action from the room (Priority: P1) 🎯 MVP

**Goal**: A member can propose, approve, and see sent a create/acknowledge/
resolve PD action from the room, through the existing generic remediation
gate.

**Independent Test**: Propose an "acknowledge" action, confirm it is
pending and unsent, approve it as a human, confirm it sends exactly once
with its outcome recorded on the timeline.

### Tests for User Story 1

- [ ] T005 [P] [US1] Unit tests for `PagerDutyWriteAdapter.supports()`/`execute()` in `apps/core-api/src/remediation/pagerduty-write-adapter.spec.ts` — mirrors `aws-remediation-adapter`'s existing test style; covers create success (asserts `pagerduty.incident.linked` is appended), ack/resolve success, and each honest-failure path
- [ ] T006 [P] [US1] Integration test in `apps/core-api/test/integration/remediation-pagerduty.integration-spec.ts` — full propose→approve→execute flow for each of the 3 action types against a fixture PD client; asserts exactly-once send under a simulated duplicate-execute race (reusing the existing `canExecute()` guard's proven at-most-once behavior — this test proves the NEW adapter sits correctly behind it, not that the guard itself works)

### Implementation for User Story 1

- [ ] T007 [US1] Implement `PagerDutyWriteAdapter implements WriteAdapter` in `apps/core-api/src/remediation/pagerduty-write-adapter.ts`, mirroring `aws-remediation-adapter.ts`'s shape — `supports()` matches the 3 `pagerduty.incident.*` action types unconditionally; `execute()` calls the T003 methods, maps results to `AdapterResult`, and on a successful `create` appends `pagerduty.incident.linked{incidentId, pdIncidentId}` via the existing incident-timeline append path; for `acknowledge`/`resolve`, `execute()` re-reads the incident's currently-linked PD incident id from the timeline and fails closed (honest error) if `params.pdIncidentId` doesn't match it — defense in depth, contracts.md — depends on T003
- [ ] T007a [US1] In `RemediationService.propose()` (`apps/core-api/src/remediation/remediation.service.ts`), add propose-time validation for `pagerduty.incident.acknowledge`/`.resolve`: reject the propose call (no `remediation.proposed` event appended) when the incident has no `pagerduty.incident.linked` fact on its timeline yet — spec FR-006, so an impossible action is refused up front rather than accepted and failing confusingly at execute time — depends on T007
- [ ] T007b [P] [US1] Unit/integration test for T007a's propose-time rejection — proposing `acknowledge`/`resolve` on an incident with no linked PD incident is refused with an honest reason (spec Edge Cases); proposing `create` has no such precondition and always succeeds at propose time — depends on T007a
- [ ] T008 [US1] Register `PagerDutyWriteAdapter` in `RemediationService`'s `adapters` array in `apps/core-api/src/remediation/remediation.service.ts`, mirroring `AwsRemediationAdapter`'s existing registration — depends on T007
- [ ] T009 [US1] Add the 3 PD action types to the existing propose-action picker in `apps/web`'s remediation-proposal UI (wherever the existing feature-007/027 proposal UI component lives) — depends on T008

**Checkpoint**: User Story 1 is independently functional and testable — a member can propose/approve/see-sent all 3 PD action types end-to-end.

---

## Phase 4: User Story 2 - Write actions use a separately-scoped credential (Priority: P1)

**Goal**: A tenant with only the read-only PagerDuty token configured gets
an honest fail-closed outcome on every PD write attempt — never a silent
use of that token.

**Independent Test**: With only `apiToken` configured (no `writeApiToken`),
approve and execute a PD action proposal; confirm an honest
`not-configured` failure and zero PagerDuty write call attempted.

### Tests for User Story 2

- [ ] T010 [P] [US2] Integration test in `apps/core-api/test/integration/remediation-pagerduty.integration-spec.ts` (extends T006's file) — tenant with only `apiToken` configured → execute fails closed with the honest not-configured reason for each of the 3 action types; tenant with `writeApiToken` configured and later removed → the next execute fails closed the same way (spec Story 2 Scenario 3)

### Implementation for User Story 2

*(No new implementation — Phase 2's T002/T003 already establish the
separately-scoped-credential guarantee structurally. This phase is
verification-only, confirming the guarantee holds through the full
propose→approve→execute path, not just at the adapter's own unit-test
level.)*

- [ ] T011 [US2] Add a structural test (e.g. a static/source-scan assertion, mirroring this codebase's existing structural-guard test convention — e.g. feature 046's "no AWS/Datadog SDK in sandbox-worker" test) asserting `PagerDutyWriteAdapter`'s and the T003 write methods' source contains no reference to `apiToken` — a durable guardrail against a future edit accidentally reintroducing the read-credential fallback

**Checkpoint**: User Stories 1 AND 2 both verified — the separately-scoped-credential guarantee is proven, not just designed.

---

## Phase 5: User Story 3 - Every write lands on the timeline with approval provenance (Priority: P2)

**Goal**: Every PD action's full lifecycle is visible and attributable on
the incident timeline.

**Independent Test**: Perform one of each action type (approved and sent)
against a fixture client; read the timeline and confirm proposer, approver,
and PagerDuty's own outcome are all present and distinct.

### Tests for User Story 3

- [ ] T012 [P] [US3] Integration test in `apps/core-api/test/integration/remediation-pagerduty.integration-spec.ts` (extends T006/T010's file) — after a full create/ack/resolve cycle, reads the incident timeline and asserts `remediation.proposed`/`.approved`/`.executed` (or `.failed`) each carry correct attribution (proposer id, approver id + approved version, PagerDuty's own result/error) — this exercises the EXISTING `libs/remediation` event shape, proving this feature adds no gap in it

### Implementation for User Story 3

*(No new implementation — the existing `remediation.*` event builders
already carry full provenance for every action type, including these new
ones, since `actionType` is a free-form string. This phase is
verification-only, per spec's Assumptions.)*

**Checkpoint**: All three user stories independently verified.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T013 [P] Run quickstart.md's full end-to-end validation (steps 3–8) against a running local stack
- [ ] T014 [P] Confirm zero behavior change to the existing AWS remediation path and the existing PagerDuty read (on-call) path — run the full existing `libs/remediation` + `apps/core-api` remediation/oncall test suites unmodified and green

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories (the credential field + write methods are load-bearing for every later task).
- **User Stories (Phase 3–5)**: All depend on Foundational completion.
  - US1 must land first (it creates `PagerDutyWriteAdapter` itself); US2 and
    US3 are verification-only phases layered on US1's same adapter and the
    existing `libs/remediation` machinery, and can be done in either order
    once US1 lands.
- **Polish (Phase 6)**: Depends on all desired stories being complete.

### Parallel Opportunities

- T004 (Foundational test) can start as soon as T003 lands.
- T005, T006 (US1 tests) — different files, can run together.
- T013, T014 (Polish) — independent checks.

---

## Implementation Strategy

### MVP First (User Story 1)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational — the credential field
   and write methods, fully unblocked, no external dependency).
2. Complete Phase 3 (US1) — the adapter, its registration, and the UI
   picker addition.
3. **STOP and VALIDATE**: propose/approve/execute all 3 action types
   end-to-end against a fixture PD client.

### Incremental Delivery

1. Setup + Foundational → credential-gated write methods ready.
2. US1 → propose/approve/send works end-to-end → validate independently.
3. US2 → fail-closed guarantee verified under the full path (not just unit
   level) → validate independently.
4. US3 → provenance verified → validate independently.
5. Polish.
