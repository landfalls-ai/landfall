---

description: "Task list for feature 090: Report the egress posture of every registered provider"
---

# Tasks: Report the egress posture of every registered provider

**Input**: Design documents from `/specs/090-egress-posture-report/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/egress-status.md, quickstart.md

**Tests**: Included — the source GitHub issue (#303) writes its acceptance criteria as explicit
test assertions, so test tasks are in scope for this feature.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent implementation
and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- File paths are exact, grounded in the actual repository layout (verified during `/speckit-plan`)

## Path Conventions

Single project, backend-only (NestJS monorepo mode — see plan.md's Structure Decision). All paths
are relative to the repository root.

---

## Phase 1: Setup

**Purpose**: Confirm the starting state this feature builds on, before any code changes.

- [ ] T001 Read the current `EgressStatus` interface and `getEgressStatus()` method in `apps/core-api/src/integrations/integrations.service.ts` (currently ~lines 44-48 and ~431-438) and the current `listProviders()` method (~lines 158-182) to confirm the line numbers and shapes cited in `plan.md`/`research.md` still match — if either has drifted since planning, note the actual line numbers before proceeding so later tasks cite real locations.
- [ ] T002 [P] Confirm `apps/core-api/test/integration/oncall-egress-mode.integration-spec.ts` still asserts only on `slackConfigured`/`realEgressEnabled` (per research.md R6) — read the file and note every existing `expect(...)` on the response body, since T012 must not break any of them.

**Checkpoint**: Starting state confirmed against design docs; safe to proceed.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared type/derivation both user stories 1 and 2 read from. Must land before
either story's tests can compile or pass.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T003 In `apps/core-api/src/integrations/integrations.service.ts`, add the `ProviderEgressEntry` interface (per data-model.md: `id: string`, `name: string`, `capabilities: readonly Capability[]`, `configured: boolean`, `egressCapable: boolean`) directly above the existing `EgressStatus` interface, importing `Capability` from `@landfall/integrations` alongside the other existing named imports from that package.
- [ ] T004 In the same file, widen the existing `EgressStatus` interface with one additive field: `providers: ProviderEgressEntry[]`. Do not remove or retype `slackConfigured`, `pagerDutyConfigured`, or `realEgressEnabled` (FR-009/FR-010).
- [ ] T005 In the same file, add a module-level `const EGRESS_CAPABILITIES = new Set<Capability>(['chat', 'paging'])` near the existing `EGRESS_FLAG_ID`/`VERIFY_BEFORE_SAVE`/`SINGLE_CONNECTION_PROVIDERS` constants (per research.md R2), with a comment explaining why `'oncall-read'` is deliberately excluded (it is a read capability, not an outbound send).

**Checkpoint**: Types and the capability classification exist; `getEgressStatus()` can now be
extended by either story without redefining shared shapes.

---

## Phase 3: User Story 1 - See every connected provider's egress posture (Priority: P1) 🎯 MVP

**Goal**: `getEgressStatus()` reports one entry per registered adapter, derived from the registry,
so a Teams-only (or any non-Slack/PagerDuty) tenant is no longer invisible.

**Independent Test**: Configure a Teams-only tenant (no Slack/PagerDuty credentials anywhere),
read `GET /o/:slug/oncall/egress`, and confirm the response's `providers` array contains a
`teams` entry with `configured: true` — the case the old two-boolean shape could not express.

### Tests for User Story 1 ⚠️

> Write these first; confirm they fail against the pre-T006 code, then pass after T006-T007.

- [ ] T006 [P] [US1] In `apps/core-api/test/integration/oncall-egress-mode.integration-spec.ts`, add a test asserting that for an organization with nothing configured, `GET /o/:slug/oncall/egress`'s `providers` array has exactly one entry per adapter in the production registry (11 today: mock, slack, pagerduty, opsgenie, telegram, teams, datadog, coralogix, azure, gcp, aws) and every entry reads `configured: false` (Edge Case: never an empty or partial list). In the same test, additionally assert the `mock` entry is present and carries its own distinct `name` (`"Mock Provider"`) rather than being silently omitted or reusing a real provider's name — the FR-011/research.md-R3 "recognizably distinct, no hand-maintained exclusion list" property, made explicit rather than left to inspection.
- [ ] T007 [P] [US1] In the same file, add a test that configures only a Teams connection (no Slack, no PagerDuty) for an organization, reads the egress posture, and asserts: `slackConfigured: false`, `pagerDutyConfigured: false` (both correctly still false), and the `providers` array's `teams` entry reads `configured: true` (Acceptance Scenario 1, SC-001).
- [ ] T008 [P] [US1] In the same file, add a test with two organizations — org A configures Slack, org B configures Teams — and assert org A's `providers` array shows only Slack `configured: true` (Teams `configured: false`) and org B's shows the exact inverse, proving per-organization scoping extends to the new collection (FR-008, Edge Case "two organizations never influence one another").
- [ ] T009 [P] [US1] Add a unit test (create `apps/core-api/src/integrations/integrations.service.spec.ts` if it does not already exist, per T001's finding) that constructs an `IntegrationRegistry` with one extra test-only adapter registered, calls the code path that derives `providers`, and asserts the resulting array is longer by exactly one entry — with **no** edit anywhere to the `EgressStatus`/`ProviderEgressEntry` TypeScript definitions required to make the test pass (FR-002, SC-002 — proves "no shape edit" structurally, not by inspection alone).

### Implementation for User Story 1

- [ ] T010 [US1] In `apps/core-api/src/integrations/integrations.service.ts`, extend `getEgressStatus()` to compute `providers` by mapping `this.registry.describe()` (no capability filter — every registered adapter) to `ProviderEgressEntry` objects, per data-model.md: `id`/`name`/`capabilities` copied verbatim from the descriptor, `configured` derived via `list.filter((c) => c.integrationId === p.id).some((c) => c.configured)` (research.md R4 — not the existing last-row-wins `Map`, which stays untouched for the two legacy fields only), `egressCapable` derived via `p.capabilities.some((c) => EGRESS_CAPABILITIES.has(c))` (T005). Return `providers` alongside the three existing fields, whose own derivation is untouched (depends on T003, T004, T005).
- [ ] T011 [US1] Run `oncall-egress-mode.integration-spec.ts` (T006-T008) and confirm all pass, alongside the pre-existing assertions in that file (SC-005 — no regression to the two legacy fields).

**Checkpoint**: User Story 1 is fully functional and independently testable — every registered
provider now appears in the egress posture response.

---

## Phase 4: User Story 2 - Tell "not applicable" apart from "not configured" (Priority: P2)

**Goal**: A telemetry/cloud-only provider's entry is visibly distinct from an unconfigured
outbound-capable provider's entry, so an administrator never mistakes "can't send" for "hasn't
sent yet."

**Independent Test**: Configure a telemetry-only provider (e.g. Datadog) for an organization,
read the egress posture, and confirm its entry reads `configured: true, egressCapable: false` —
distinct from an unconfigured chat/paging provider's `configured: false, egressCapable: true`.

### Tests for User Story 2 ⚠️

- [ ] T012 [P] [US2] In `oncall-egress-mode.integration-spec.ts`, add a test that configures Datadog (telemetry-only) and leaves Slack unconfigured for an organization, reads the egress posture, and asserts the `datadog` entry reads `configured: true, egressCapable: false` while the `slack` entry reads `configured: false, egressCapable: true` — the two combinations are different and both observable in the same response (Acceptance Scenarios 1-2, SC-006).
- [ ] T013 [P] [US2] In the same file (or a colocated unit test on the derivation if isolating this from the DB layer is simpler), assert every provider whose registered `capabilities` includes only `'telemetry'` and/or `'cloud'` (Datadog, Coralogix, Azure, GCP — and AWS's non-outbound half) reports `egressCapable: false`, and every provider whose `capabilities` includes `'chat'` and/or `'paging'` (mock, Slack, PagerDuty, Opsgenie, Telegram, Teams) reports `egressCapable: true` — a table-driven assertion over the full registered set, not a single example (FR-004).

### Implementation for User Story 2

- [ ] T014 [US2] Verify T010's `egressCapable` derivation (T005's `EGRESS_CAPABILITIES` set) already satisfies T012/T013 with no further code change — per research.md R2, this classification was built into User Story 1's implementation from the start rather than deferred, so this task is a verification pass: run T012-T013 and confirm they pass with zero additional edits to `integrations.service.ts`.

**Checkpoint**: User Stories 1 AND 2 both work independently — the response is now both complete
(US1) and trustworthy (US2).

---

## Phase 5: User Story 3 - Trust that checking posture never exposes a credential (Priority: P3)

**Goal**: The expanded response carries the same "never a secret, never a secret-manager read"
guarantee the existing two-field response already has.

**Independent Test**: Configure a provider with a known, distinctive secret value; read the
egress posture; grep the raw serialized response body for that value and confirm zero matches.
Separately, force the secrets backend to throw and confirm the posture still returns in full.

### Tests for User Story 3 ⚠️

- [ ] T015 [P] [US3] In `oncall-egress-mode.integration-spec.ts`, add a test that configures a provider (e.g. Slack) with a distinctive, known secret value (e.g. a bot token containing a recognizable marker string), reads `GET /o/:slug/oncall/egress`, and asserts the marker string does not appear anywhere in the raw serialized JSON response body — not in `providers`, not in any existing field (FR-005, SC-003).
- [ ] T016 [P] [US3] In the same file, add a test that forces the injected secrets backend to throw on every call (mirroring the existing FR-017 test pattern already used elsewhere for `listProviders()`/`getEgressStatus()`, if one exists — otherwise construct the equivalent stub), then reads the egress posture and asserts a `200` response with the full `providers` array present and correct (FR-006, FR-007, SC-004).

### Implementation for User Story 3

- [ ] T017 [US3] Verify T010's implementation reads only `this.store.list(tenantId)` (Postgres, non-secret) for the new `providers` derivation and never calls `configWithSecrets` or any secrets-backend method — run T015-T016 to confirm, and if either fails, fix `getEgressStatus()` to remove any secret-backend read before returning `providers` (should require no change if T010 was implemented as specified, since research.md R1/R4 never reference `configWithSecrets`).

**Checkpoint**: All three user stories are independently functional. The feature is complete.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Final regression and documentation-completeness pass across all three stories.

- [ ] T018 [P] Run the full pre-existing `oncall-egress-mode.integration-spec.ts` suite (not just the new assertions) and confirm 100% pass with zero modifications to any pre-existing assertion (SC-005) — if any pre-existing assertion needed to change, that is a signal FR-009 was violated and T010 must be revisited.
- [ ] T019 [P] Walk `quickstart.md`'s manual verification steps 3-7 against a local `dev:up` stack (or confirm each step's assertion is already covered by an automated test from T006-T016, and note which) to make sure the manual and automated coverage agree.
- [ ] T020 Confirm no `apps/web` change is required: re-run the grep from research.md R6 (`egress`, `EgressStatus`, `oncall/egress`, `getEgressStatus` across `apps/web/src`) immediately before merge to confirm no new consumer was added to `apps/web` mid-implementation that this feature would need to account for.
- [ ] T021 Review the Constitution Check's "Integration documentation" gate one more time before closing this feature: confirm this change adds no new externally-facing integration (it only changes what an existing admin status endpoint reports about already-registered integrations), so no `apps/docs` update is required — record this confirmation in the PR description.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup (T001's line-number confirmation feeds T003-T005). BLOCKS all user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational. No dependency on US2/US3.
- **User Story 2 (Phase 4)**: Depends on Foundational and on T010 (US1's implementation) existing, since T014 is a verification pass over US1's derivation rather than new code — sequenced after US1 for that reason, though its own tests (T012-T013) could be written in parallel with US1's tests.
- **User Story 3 (Phase 5)**: Depends on Foundational and on T010 (verifies US1's implementation never reads secrets) — same relationship as US2.
- **Polish (Phase 6)**: Depends on all three user stories being complete.

### Within Each User Story

- Tests (T006-T009, T012-T013, T015-T016) should be written and failing before their story's implementation task.
- US2 and US3 are verification-only phases against US1's single implementation task (T010) — per research.md, the `egressCapable` derivation and the secret-free property are both built into T010 from the start (not deferred), so there is deliberately no second edit to `integrations.service.ts` in Phase 4 or Phase 5 unless a test fails and reveals a real gap.

### Parallel Opportunities

- T001 and T002 (Setup) can run in parallel.
- T003, T004, T005 (Foundational) touch the same file sequentially in the order listed (each depends on the previous existing) — not parallelizable within the file, but this is a small, fast phase.
- T006-T009 (US1 tests) can run in parallel — different test cases, no shared mutable state.
- T012-T013 (US2 tests) and T015-T016 (US3 tests) can each run in parallel internally, and Phase 4's and Phase 5's test-writing can happen in parallel with each other and with Phase 3's tests, since all three phases' tests only need Phase 2 (Foundational) to compile against — only the *implementation verification* tasks (T014, T017) are ordered after T010.

---

## Parallel Example: User Story 1

```bash
# Launch all four tests for User Story 1 together:
Task: "Full-registry presence test with nothing configured in oncall-egress-mode.integration-spec.ts"
Task: "Teams-only tenant test in oncall-egress-mode.integration-spec.ts"
Task: "Two-organization scoping test in oncall-egress-mode.integration-spec.ts"
Task: "Registry-extension unit test in integrations.service.spec.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational).
2. Complete Phase 3 (User Story 1) — T006-T011.
3. **STOP and VALIDATE**: an administrator can now see every connected provider's configured
   state, not just Slack/PagerDuty. This alone resolves the story's headline defect (SC-001).
4. Phases 4 and 5 add trust (not-applicable vs. not-configured; no secret leakage) on top of an
   already-useful MVP — both are cheap, mostly-verification passes over the same Phase 3 code.

### Incremental Delivery

1. Setup + Foundational → shared types exist.
2. User Story 1 → every provider visible → independently demonstrable (MVP).
3. User Story 2 → "not applicable" vs. "not configured" distinguishable → still independently
   demonstrable on top of US1.
4. User Story 3 → confirmed secret-free and outage-safe → completes the feature.
5. Polish → full regression pass, `apps/web`/docs-gate confirmation, PR-ready.

---

## Notes

- [P] tasks touch different files or independent test cases with no shared mutable state.
- This feature is small and single-file at its core (`integrations.service.ts`); most of the
  task list is test coverage tracing every FR/SC/Acceptance-Scenario back to an explicit
  assertion, per Constitution Principle VII (testable, measurable requirements).
- No task in this list touches `apps/web` (research.md R6: verified zero consumers exist) or adds
  a migration (data-model.md: zero schema change).
- Commit after each phase checkpoint, consistent with this repository's per-phase auto-commit
  git extension.
