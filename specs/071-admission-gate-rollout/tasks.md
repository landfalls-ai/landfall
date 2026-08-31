# Tasks: Enable the Admission Gate Safely — Shadow Mode, Then Per-Org

**Input**: Design documents from `/specs/071-admission-gate-rollout/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Superseded prior work**: story #205's two hand-authored stub tasks — **#253**
("Admission gate shadow mode: report-only would-be exclusions", CLOSED — it
delivered the shadow mechanism this spec's tasks verify and document, not
re-build) and **#254** ("Per-org gate enablement + friction measurement +
rollout runbook", OPEN — covers the same ground as this spec's US2/US3).
**Check #253/#254 before starting any task below** — the mechanism they cover
is done; only verification (US1) and documentation (US2/US3) remain. T015
closes #254 as superseded once this spec's equivalent tasks land.

**Tests**: This feature's own deliverable IS test coverage (US1) — the tasks
below are the tests, not a separate optional layer.

**Scope guardrail (FR-008)**: No task in this file may edit
`apps/core-api/src/vetting/*` (except the specific spike/helper called out in
T001–T002) or `libs/vetting/src/*`. If a task discovers the existing
mechanism has an actual defect, stop and file a separate issue — do not fix
it inside this spec's scope.

## Notes

**T001 deviation (recorded before continuing, per T001's own instruction).**
Assumption (a) held: the existing `mcp-connector.integration-spec.ts` fixture
was reused, unmodified in shape, with three new `describe`-sibling `it`
blocks appended at the end of the file's single outer `describe`. Assumption
(b) did **not** hold: `admission.integration-spec.ts` drives gate state
through the real HTTP `PATCH /o/:slug/admission-policy` endpoint end to end
(`request(server).patch(...).send({ enabled: true })`), not a direct
`withTenant` Prisma update — there is no `withTenant` call anywhere in that
file. The `withTenant`/`resolveTenantIdBySlug` pattern research.md described
is real, but its actual precedent is `AdmissionPolicyController.patch()`'s
own implementation (`admission-policy.controller.ts`) plus
`diagnosis-queue-mode.integration-spec.ts`'s identical test-side use of the
same two `@landfall/persistence` exports for a different table. T002's
helper follows that corrected precedent instead — full reasoning recorded at
its call site in `mcp-connector.integration-spec.ts`. Per T001's own
fallback instruction (research.md's documented alternative), this is a
deviation from Decision 2's rationale, not from its *mechanism*: the tests
still set gate mode via a direct Prisma update, never through the HTTP admin
endpoint (FR-008/SC-004 hold — verified, `git diff --stat` shows zero
changes to `apps/core-api/src` or `libs/vetting/src`).

**Live-verified while implementing (not read-only research)**: T012's
grandfathering behavior surfaced a real ordering bug in an early draft of
T004/T005 — staging a claim *before* calling `setGateMode('on')` let FR-038
grandfathering auto-admit it regardless of corroboration (caught by running
the test and reading its `trigger: "grandfathered"` output), which would
have made both tests pass for the wrong reason. Both tests were corrected to
enable the gate before staging; see their in-file comments. This is exactly
the kind of thing `admission-gate-runbook.md` §3 warns an operator about —
the runbook and this fix draw on the same discovery.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1/US2/US3)

## Phase 1: Setup

**Purpose**: Confirm the assumptions research.md made before building on them

- [x] T001 [P] Verify research.md Decision 1 & 2 hold: read
  `apps/core-api/test/integration/mcp-connector.integration-spec.ts` and
  `apps/core-api/test/integration/admission.integration-spec.ts` and confirm
  (a) the former's incident/claim fixture can be reused across `off`/`shadow`/`on`
  gate-mode blocks without a rewrite, and (b) the latter already seeds
  `Organization.admissionPolicy` via a direct `withTenant` Prisma update this
  spec's tests can copy. If either assumption is false, fall back to
  research.md's documented alternative (a new sibling spec file) and note the
  deviation in this file's Notes section before continuing.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one shared piece every US1 task needs

**⚠️ CRITICAL**: T002 must land before any Phase 3 task starts

- [x] T002 Add a small test-local helper for setting an organization's
  `admissionPolicy.mode` (`off`/`shadow`/`on`) directly via `withTenant`, in
  `apps/core-api/test/integration/mcp-connector.integration-spec.ts` (mirroring
  the pattern already used in `admission.integration-spec.ts` — copy, do not
  import across test files). This is the one test-fixture-helper addition
  plan.md's Technical Context and FR-008 anticipate; it touches no production
  code.

**Checkpoint**: Foundation ready — US1's test blocks can now be written

---

## Phase 3: User Story 1 - Operator verifies the brief tells the truth in every gate state (Priority: P1) 🎯 MVP

**Goal**: Prove, with automated tests, that `get_manager_brief` behaves
correctly across all three gate states — the one acceptance criterion from
story #205 with no existing proof anywhere in the codebase.

**Independent Test**: `pnpm nx run core-api:test:integration -- mcp-connector`
— the new `describe` blocks pass, and the pre-existing `off`-state assertions
(feature 042's SC-005) pass byte-for-byte unmodified.

### Implementation for User Story 1

- [x] T003 [P] [US1] Add a `describe('admission gate — shadow mode does not
  change the brief (FR-001)', ...)` block to
  `apps/core-api/test/integration/mcp-connector.integration-spec.ts`: seed the
  existing incident fixture with an unadmitted staged claim, set the org's
  gate mode to `shadow` (via T002's helper), call `get_manager_brief`, and
  assert its output is byte-identical (modulo `elapsed`) to the same
  fixture's `off`-mode brief — reusing the existing file's `stable()`
  normalization helper from the "byte-identical across repeated calls"
  test.
- [x] T004 [US1] Add a `describe('admission gate — on reflects admitted
  claims (FR-002)', ...)` block to the same file: set the org's gate mode to
  `on`, seed a claim that has crossed its class's admission bar (reuse
  `libs/vetting/src/kinds.ts`'s `incident` policy shape to construct a
  fixture that legitimately crosses it — e.g. enough distinct corroborators),
  call `get_manager_brief`, and assert the claim's content appears as
  established (or the class's equivalent confidence label) in the brief.
- [x] T005 [US1] Within the same `describe` block from T004, add a second
  case: with the gate `on`, a claim staged but **not** crossing its bar is
  asserted absent/unestablished in the brief — treated identically to a
  never-staged assertion (spec.md US1 acceptance scenario 3).
- [x] T006 [US1] Run `pnpm nx run core-api:test:integration -- mcp-connector`
  in full and confirm the pre-existing `off`-state test
  (`'with the corroboration gate OFF (the shipped default), asserts nothing
  on corroboration grounds (SC-005)'`) still passes unmodified — record the
  full test run output in this task's PR description as the SC-002 evidence.
- [x] T007 [US1] Structural scope check: run
  `git diff --stat dev...HEAD -- apps/core-api/src libs/vetting/src` and
  confirm it shows nothing beyond T002's test-file addition — paste the
  output into this task's PR description as FR-008/SC-004 evidence. Also grep
  the same diff for `@Controller(` / `@Get(` / `@Patch(` / `@Post(` additions
  and confirm there are none, as explicit evidence for FR-006 (the runbook
  must not require, and this spec must not add, any new admin API).

**Checkpoint**: User Story 1 is fully done and independently verifiable —
this alone closes the one real functional gap in story #205.

---

## Phase 4: User Story 2 - Operator has a written method to read shadow-mode friction (Priority: P2)

**Goal**: Turn `contracts/friction-measurement-method.md` from a contract
(what it must contain) into the actual usable document.

**Independent Test**: Two people independently follow the finished document
against the same fixture data and arrive at the same friction numbers
(spec.md SC-003).

### Implementation for User Story 2

- [x] T008 [P] [US2] In
  `specs/071-admission-gate-rollout/contracts/friction-measurement-method.md`,
  replace the "where the data lives" bullet with a literal, runnable query
  (a CloudWatch Logs Insights query filtering `event =
  "admission.shadow.would-exclude"` and the target org's `slug`, per feature
  039's existing log collection — or the equivalent `docker compose logs`
  grep for local/dev verification) and the aggregation steps from FR-003
  (total count, `byClass` breakdown, `missing.*` breakdown) as literal
  copy-pasteable steps, not prose description. Include the zero-log-lines
  cross-check from spec.md's Edge Cases: a step that checks the org's
  incident volume for the same window, so "shadow ran and found nothing" is
  distinguishable in the document from "shadow never ran for this org."
- [x] T009 [US2] Add the required worked example to the same file: seed 3-5
  synthetic `ShadowReportRecord` lines (reusing
  `libs/vetting/src/shadow-mode.spec.ts`'s fixture actors/claims as the
  source, or a small new fixture if those don't fit), show the query/filter
  applied to them, and show the resulting friction sentence (e.g. "N would-be
  exclusions across M incidents, X% attributable to
  `missing.corroborators`") — this is the fixture SC-003's two-operator
  reproducibility check runs against.
- [x] T010 [US2] Add the FR-004 remediation section to the same file: verify
  by hand against a scratch org that
  `PATCH /o/:slug/admission-policy` with a `kinds.incident` payload that
  crosses `PRODUCT_FLOOR` actually returns `422` with a named violation (per
  `admission-policy.controller.ts`), then document the exact request shape
  and the tighten-only ceiling in the file, citing that verified behavior
  rather than describing it from reading the code alone.

**Checkpoint**: User Stories 1 and 2 both independently done.

---

## Phase 5: User Story 3 - Operator has a runbook for enabling and reversing the gate per org (Priority: P2)

**Goal**: Turn `contracts/admission-gate-runbook.md` from a contract into the
actual usable runbook, depending on US2's finished friction document (linked,
not restated).

**Independent Test**: Someone unfamiliar with this feature follows the
finished runbook against a scratch org through `off → shadow → on → shadow`
in under 15 minutes (spec.md SC-001).

### Implementation for User Story 3

- [x] T011 [US3] In
  `specs/071-admission-gate-rollout/contracts/admission-gate-runbook.md`,
  replace the precondition and "enable shadow" bullets with literal
  request/response examples against `AdmissionPolicyController`
  (`GET`/`PATCH /o/:slug/admission-policy`), verified by hand against a
  scratch org, including the exact `productEnabled` field name that reports
  the platform-level kill switch state in the `GET` response.
- [x] T012 [US3] Add the "move to `on`" and "roll back" sections with the
  same literal request/response treatment, and an explicit, correctly-worded
  statement of the admission-is-sticky guarantee — cite
  `libs/vetting/src/claims.ts`'s own "ADMISSION IS STICKY" comment verbatim
  rather than paraphrasing it, since spec.md US3 acceptance scenario 2 calls
  out this exact fact as the one most likely to be gotten wrong.
- [x] T013 [US3] Add the per-kind tuning section: link to (do not duplicate)
  `friction-measurement-method.md`'s T010 remediation section, and restate
  only the ceiling (tighten-only, floor-enforced, `422` on violation) as a
  one-paragraph summary with a cross-reference.
- [x] T014 [US3] Walk the finished runbook end-to-end against a scratch
  organization (dev environment or local docker-compose stack) per
  `quickstart.md` Section 3, timing the full `off → shadow → on → shadow`
  cycle. If it exceeds SC-001's 15-minute target or any step is wrong,
  correct T011–T013's file directly — this task is not done until a clean,
  timed run succeeds using only the document.

**Checkpoint**: All three user stories independently done — story #205's
full acceptance criteria are now satisfied.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T015 [P] Close GitHub issue #254 ("Per-org gate enablement + friction
  measurement + rollout runbook") as superseded per FR-007, commenting with a
  link to `specs/071-admission-gate-rollout/` and this tasks.md — #253 stays
  closed as-is (it already reflects completed, still-valid work; this spec
  does not touch it).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001)**: No dependencies.
- **Foundational (T002)**: Depends on T001's confirmation.
- **User Story 1 (T003-T007)**: Depends on T002. No dependency on US2/US3.
- **User Story 2 (T008-T010)**: Depends on Foundational only (T002) — does
  NOT depend on US1, since it only reads existing `ShadowReportRecord`
  fixtures/log format, not the brief. Can run in parallel with US1.
- **User Story 3 (T011-T014)**: Depends on US2 (T008-T010) being complete,
  since T013 links to and cites US2's finished remediation section — the one
  real cross-story dependency in this spec, called out explicitly rather
  than left implicit.
- **Polish (T015)**: Depends on US2 and US3 both being complete (closing #254
  as superseded should not happen until the documents that supersede it
  actually exist).

### Parallel Opportunities

- T001 has no parallel siblings (it's the sole Setup task).
- US1 (T003-T007) and US2 (T008-T010) can be worked in parallel once T002
  lands, by different implementers, since they touch entirely disjoint files.
- Within US1: T003 and T004 touch the same file but different `describe`
  blocks — sequence them to avoid merge conflicts in one PR, or split into
  two PRs if truly parallelized.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

US1 alone (T001-T007) closes story #205's one real functional gap — a
manager brief proven correct in all three gate states. This is independently
mergeable and valuable even before the runbook/friction documents exist,
since an operator can still read the code directly in the meantime (as this
spec's own research did).

### Incremental Delivery

1. T001-T002 (Setup + Foundational) → test harness ready.
2. T003-T007 (US1) → brief correctness proven, mergeable alone.
3. T008-T010 (US2) → friction method documented, mergeable alone (parallel
   with US1 if staffed separately).
4. T011-T014 (US3) → runbook documented, depends on US2.
5. T015 (Polish) → close the superseded stub issue once US2/US3 land.
