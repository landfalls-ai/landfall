---

description: "Task list for feature 089: Per-capability egress consent"
---

# Tasks: Per-Capability Egress Consent

**Input**: Design documents from `/specs/089-per-capability-egress-consent/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/egress-capability-endpoints.md, quickstart.md

**Tests**: Included — the originating issue (#302) states its acceptance criteria as tests, and
FR-006/SC-004 require the pre-existing `oncall-egress-mode.integration-spec.ts` to pass unmodified
as a hard regression gate.

**Organization**: Tasks are grouped by user story. US1 (comms armed ⇏ paging armed) carries the
bulk of the real production-code change (the shared consent model + the four call-site
migrations, since a partial migration would leave the separation unproven); US2 and US3 add their
own direct proof on top without further production-code changes of their own.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

Single NestJS monorepo app — paths rooted at `apps/core-api/src/{integrations,oncall,comms}/`
per plan.md's Project Structure.

---

## Phase 1: Setup

- [ ] T001 Read `apps/core-api/src/integrations/integrations.service.ts:40-461` (the full egress
  block: `EgressStatus`, `EGRESS_FLAG_ID`, `getEgressStatus`, `isRealEgress`, `setRealEgress`) and
  confirm current line numbers against research.md's citations; note any drift.
- [ ] T002 [P] Read `apps/core-api/src/oncall/oncall.service.ts` around `mapResponders` (~line 150)
  and `ensureChannel` (~line 333); confirm both still gate on `isRealEgress` as research.md R3
  describes, with no generic chat-provider abstraction on either path.
- [ ] T003 [P] Run the existing regression gate once, before any change, to record its baseline:
  `pnpm nx run core-api:test:integration --testPathPattern=oncall-egress-mode`.

**Checkpoint**: Baseline confirmed green; citations verified current.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared consent model every user story's proof depends on.

**⚠️ CRITICAL**: No user story task can begin until this phase is complete.

- [ ] T004 In `apps/core-api/src/integrations/integrations.service.ts`, add the `EgressCapability`
  type (`'comms' | 'paging' | 'channelMirror'`) and widen the `EgressStatus` interface with a
  `capabilities: Record<EgressCapability, boolean>` field (data-model.md), keeping
  `slackConfigured`/`pagerDutyConfigured`/`realEgressEnabled` unchanged in shape.
- [ ] T005 In the same file, implement the back-compat read rule (research.md R1) inside
  `getEgressStatus`: read the marker row's `nonSecrets`; if `capabilities` is present use it
  directly; else if legacy `realEgressEnabled === true`, treat all three as armed; else all
  false. Each capability's armed state is `eligible && consent[capability]`, where `eligible` is
  whatever signal that capability's call site already used before this story (today,
  `slackConfigured` for all three — research.md R3). Recompute `realEgressEnabled` as "any
  capability armed" for the legacy summary field.
- [ ] T006 In the same file, add `isRealEgressFor(slug: string, capability: EgressCapability):
  Promise<boolean>`, delegating to `getEgressStatus(slug)` (contracts/egress-capability-endpoints.md).
- [ ] T007 In the same file, add `setEgressCapability(slug: string, capability: EgressCapability,
  enabled: boolean): Promise<EgressStatus>` — a read-modify-write of only the named capability's
  key in the marker row's `nonSecrets.capabilities`, leaving the other two and the legacy
  `realEgressEnabled` field untouched (data-model.md "Per-capability set").
- [ ] T008 In the same file, update `setRealEgress(slug, enabled)` to write
  `capabilities = {comms: enabled, paging: enabled, channelMirror: enabled}` alongside the legacy
  `realEgressEnabled = enabled` in one `store.save()` call (data-model.md "Bulk set", research.md R4)
  — the only caller (`OnCallEgressController.set`) needs no change for this task.
- [ ] T009 [P] Unit tests in `apps/core-api/src/integrations/integrations.service.spec.ts` for the
  back-compat read rule (T005) in isolation: a row with `capabilities` present is read verbatim; a
  row with only legacy `realEgressEnabled: true` reads as all-three-armed; an empty/absent row
  reads as all-three-not-armed (FR-006, SC-004).

**Checkpoint**: Foundation ready — every user story's tests and the four call-site migrations can
now build on `isRealEgressFor`/`setEgressCapability`.

---

## Phase 3: User Story 1 - Arming comms does not silently arm paging (Priority: P1) 🎯 MVP

**Goal**: The four call sites each check their own capability; arming `comms` alone does not arm
`paging` or `channelMirror`.

**Independent Test**: Arm `comms` only for a tenant; assert `oncall.service.ts`'s paging path and
`ensureChannel`/`channel-mirror.service.ts`'s refresh path both still resolve to simulated.

### Tests for User Story 1 ⚠️

> Write first; must fail against the current shared-flag logic before T013–T016 land.

- [ ] T010 [P] [US1] Unit test: arm `comms` only (via `setEgressCapability`) → `isRealEgressFor(slug,
  'comms') === true` AND `isRealEgressFor(slug, 'paging') === false` AND
  `isRealEgressFor(slug, 'channelMirror') === false` (spec.md US1 Scenario 1, FR-002).
- [ ] T011 [P] [US1] Unit test: with `comms` armed and Slack configured, `comms.service.ts`'s
  `adaptersFor` (or an equivalent direct call) selects the real adapter — the converse half of
  Scenario 1, proving arming still works for the intended capability (spec.md US1 Scenario 2).
- [ ] T012 [P] [US1] Integration test in a new
  `apps/core-api/test/integration/oncall-egress-capabilities.integration-spec.ts`: `PUT
  /o/:slug/oncall/egress/comms {enabled:true}` with Slack configured, then `GET
  /o/:slug/oncall/egress` → `capabilities.comms === true`, `capabilities.paging === false`,
  `capabilities.channelMirror === false` (SC-001).

### Implementation for User Story 1

- [ ] T013 [US1] In `apps/core-api/src/comms/comms.service.ts`, migrate `adaptersFor` (`:61`) from
  `this.integrations.isRealEgress(slug)` to `this.integrations.isRealEgressFor(slug, 'comms')`.
- [ ] T014 [US1] In `apps/core-api/src/oncall/oncall.service.ts`, migrate `mapResponders` (`~:150`)
  to `isRealEgressFor(slug, 'paging')`.
- [ ] T015 [US1] In the same file, migrate `ensureChannel` (`~:333`) to `isRealEgressFor(slug,
  'channelMirror')`.
- [ ] T016 [US1] In `apps/core-api/src/oncall/channel-mirror.service.ts`, migrate the refresh call
  site (`:127`) to `isRealEgressFor(slug, 'channelMirror')`.
- [ ] T017 [US1] In `apps/core-api/src/oncall/oncall-egress.controller.ts`, add the new route `PUT
  /o/:slug/oncall/egress/:capability` (same guard chain as the existing route), mapping the
  kebab-case path param to `EgressCapability` (`channel-mirror` ↔ `channelMirror`), 400 on an
  unrecognized value, calling `setEgressCapability` (contracts/egress-capability-endpoints.md).
- [ ] T018 [US1] Run T010–T012 and confirm green; run the full `integrations.service.spec.ts` and
  `comms.service.spec.ts`/`oncall.service.spec.ts` suites to confirm nothing pre-existing broke.

**Checkpoint**: User Story 1 fully functional and independently testable — arming comms alone no
longer arms paging or the channel mirror.

---

## Phase 4: User Story 2 - Arming paging does not silently arm comms (Priority: P1)

**Goal**: Prove the converse direction — arming `paging` alone leaves `comms` simulated.

**Independent Test**: Arm `paging` only; assert a stakeholder-comms send stays simulated while a
paging scenario goes real.

### Tests for User Story 2 ⚠️

- [ ] T019 [P] [US2] Unit test: arm `paging` only → `isRealEgressFor(slug, 'paging') === true` AND
  `isRealEgressFor(slug, 'comms') === false` AND `isRealEgressFor(slug, 'channelMirror') === false`
  (spec.md US2 Scenario 1, SC-002).
- [ ] T020 [P] [US2] Integration test (same new spec file as T012): `PUT
  /o/:slug/oncall/egress/paging {enabled:true}` with Slack configured, then `GET
  /o/:slug/oncall/egress` → `capabilities.paging === true`, `capabilities.comms === false`,
  `capabilities.channelMirror === false`.

### Implementation for User Story 2

- [ ] T021 [US2] Run T019–T020 against the Phase 3 implementation with no further production-code
  change expected — this story is a proof story confirming the separation holds in the other
  direction. If either fails, fix the shared consent read/predicate from Phase 2/3 until both pass.

**Checkpoint**: User Stories 1 and 2 both hold — the separation is proven in both directions, not
assumed symmetric.

---

## Phase 5: User Story 3 - The channel mirror is armable independently of both (Priority: P2)

**Goal**: Prove the third leg — arming `channelMirror` alone leaves both `comms` and `paging`
simulated, and a real channel-mirror refresh actually goes out.

**Independent Test**: Arm `channelMirror` only; assert a channel-status refresh goes real while
comms and paging stay simulated.

### Tests for User Story 3 ⚠️

- [ ] T022 [P] [US3] Unit test: arm `channelMirror` only → `isRealEgressFor(slug, 'channelMirror')
  === true` AND `isRealEgressFor(slug, 'comms') === false` AND `isRealEgressFor(slug, 'paging')
  === false` (spec.md US3 Scenario 1/2, SC-003).
- [ ] T023 [P] [US3] Integration test (same new spec file): `PUT
  /o/:slug/oncall/egress/channel-mirror {enabled:true}` with Slack configured, then `GET
  /o/:slug/oncall/egress` → `capabilities.channelMirror === true`, the other two `false`.

### Implementation for User Story 3

- [ ] T024 [US3] Run T022–T023 against the Phase 3 implementation with no further production-code
  change expected, mirroring T021's proof-only role for this third axis.

**Checkpoint**: All three capabilities independently proven armable/unarmable, both directions
where applicable.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T025 Run the full existing regression gate unmodified and confirm zero assertion changes:
  `pnpm nx run core-api:test:integration --testPathPattern=oncall-egress-mode` — `git diff` on
  this file must be empty (FR-006, SC-004).
- [ ] T026 [P] Unit test in `integrations.service.spec.ts`: a tenant whose stored row has only the
  legacy `realEgressEnabled: true` (pre-change fixture, not freshly written) reads as
  `capabilities: {comms: true, paging: true, channelMirror: true}` when eligible — the literal
  back-compat proof (FR-006, SC-004).
- [ ] T027 [P] Unit test: a capability never explicitly armed reads `false` even when a sibling
  capability is armed (FR-005, spec.md Edge Cases).
- [ ] T028 [P] Unit test: `getEgressStatus` resolves every capability to `false` when
  `store.list()` throws — asserted directly, not only inferred from the four `.catch(() => false)`
  call sites (FR-009, SC-006).
- [ ] T029 [P] Unit test: with the secrets backend forced to throw, `getEgressStatus` still returns
  a full posture (FR-008, SC-006 — no new secret-manager dependency introduced).
- [ ] T030 Integration test (same new spec file): two sequential `PUT
  /o/:slug/oncall/egress/:capability` calls by two different admin sessions each produce a
  distinctly-targeted audit record (query the audit log/API) — one per capability, correctly
  attributed to its acting admin (FR-010, SC-005).
- [ ] T031 Run the full updated `integrations.service.spec.ts`,
  `oncall-egress-capabilities.integration-spec.ts`, and the unmodified
  `oncall-egress-mode.integration-spec.ts` together and confirm all pass.
- [ ] T032 Execute `quickstart.md`'s manual smoke test against a local `pnpm nx serve core-api`.
- [ ] T033 Confirm structurally that this feature introduced no new Prisma migration file (`git
  diff --stat` against `libs/persistence/prisma/migrations/` is empty) and no new Prisma model —
  the literal proof of FR-007.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Phase 1 — BLOCKS all user stories (T013–T017 need T004–T008).
- **User Story 1 (Phase 3)**: Depends on Phase 2. The MVP — the actual four-call-site fix.
- **User Story 2 (Phase 4)** and **User Story 3 (Phase 5)**: Both depend on Phase 3's
  implementation existing to test against; neither adds new production code of its own.
- **Polish (Phase 6)**: Depends on Phases 3–5.

### Parallel Opportunities

- T002/T003 can run in parallel with T001.
- T009 can be authored in parallel with T004–T008 landing (same file, but an independent test case).
- T010–T012 (US1 tests), T019–T020 (US2 tests), and T022–T023 (US3 tests) can all be authored in
  parallel with each other — independent test cases in the same growing spec files.
- T026–T029 (Phase 6) can run in parallel with each other.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Setup + Foundational (T001–T009).
2. User Story 1 (T010–T018) — the actual fix: four call sites migrated, new route added.
3. **STOP and VALIDATE**: T018; the reported defect (arming one thing arms all three) is fixed and
   provable for the comms↛paging/channelMirror direction.
4. This alone is a mergeable increment — US2/US3 add proof of the remaining directions, not new
   user-facing behavior.

### Incremental Delivery

1. Setup + Foundational → shared consent model ready.
2. US1 → the fix + its own direction proven, independently testable (MVP).
3. US2 → converse direction proven, no new production code.
4. US3 → third capability proven independently armable, no new production code.
5. Polish → the full regression gate, back-compat fixture proof, fail-closed proofs, and audit
   attribution proof each get a direct test.

## Notes

- T004–T008 (all in `integrations.service.ts`) and T013–T017 (across four files) are the only
  real production-code tasks; US2/US3 are deliberately proof-only, matching the shape of a
  three-way-separation story where the hard part is getting the shared model right once.
- Every task touching `integrations.service.ts` (T001, T004–T008) is not parallelizable against
  each other — same file, same section.
