# Tasks: Record which organization connection executed an approved action

**Input**: Design documents from `/specs/087-record-executing-connection/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included, following the same test-architecture split sibling story #292 established:
pure functions in `libs/remediation` get direct unit tests; `RemediationService` has no existing
unit-test file, so its coverage is added via the Testcontainers integration spec.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US3)

## Phase 1: Setup

- [ ] T001 Confirm `accountIdFromArn` and `ConfigStore` (`CONFIG_STORE` token) are reachable from `apps/core-api/src/remediation` via `@landfall/integrations` (structural check; no new npm dependency — FR-007 proof point)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The type/event/reducer core every user story's provenance data depends on.

- [ ] T002 In `libs/remediation/src/types.ts`: add `export interface ExecutionConnectionProvenance { connectionId: string; label?: string; accountId?: string }`; add `connection?: ExecutionConnectionProvenance` to `RemediationState` (data-model.md "ExecutionConnectionProvenance", "RemediationState")
- [ ] T003 [P] In `libs/remediation/src/events.ts`: add an optional final `connection?: ExecutionConnectionProvenance` parameter to both `executingEvent()` and `executedEvent()`; include `payload.connection` only when provided (contracts/internal-interfaces.md "executingEvent()/executedEvent()") — depends on T002
- [ ] T004 [P] In `libs/remediation/src/state-machine.ts`: extend the `executing` and `executed` cases in `reduceRemediation()` to set `state.connection = p.connection as ExecutionConnectionProvenance | undefined` when present, with NO change to how `status` is decided (contracts/internal-interfaces.md "reduceRemediation()") — depends on T002
- [ ] T005 [P] In `libs/remediation/test/remediation.spec.ts`: unit tests — `executingEvent()`/`executedEvent()` include `connection` only when passed, byte-identical payload otherwise; `reduceRemediation()` carries `connection` from an `executing`/`executed` event onto state without altering `status`; a pre-feature fixture event (no `connection` field) leaves `state.connection` unset — depends on T003, T004

**Checkpoint**: The pure core (`@landfall/remediation`) fully supports capturing and carrying connection provenance, independently tested.

---

## Phase 3: User Story 1 - Reconstructing an incident answers "whose account did this run in?" without external access (Priority: P1) 🎯 MVP

**Goal**: A real (non-simulated) AWS execution's timeline events carry the executing connection's id and label, readable without any external lookup.

**Independent Test**: Execute an approved AWS-shaped action for an organization with one configured AWS connection; read the resulting `remediation.executing`/`remediation.executed` events directly and confirm they identify the connection.

### Implementation for User Story 1

- [ ] T006 [US1] In `apps/core-api/src/remediation/remediation.service.ts`: in `execute()`, for an AWS-shaped action whose connection resolution is `{status: 'ok', connectionId}`, look up that connection's `label` from the same `ConfigStore.list(tenantId)` result already fetched (reuse sibling story #292's `stored`/`resolution` locals if present on the branch; otherwise this task adds the `ConfigStore.list()` read at the same point — after the guard, before adapter selection); build `{connectionId, label}` and pass it to `executingEvent()` and, on success, `executedEvent()` (data-model.md "Remediation execution provenance capture") — depends on T002–T004
- [ ] T007 [US1] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — an organization with one named AWS connection approves and executes a supported action → both `remediation.executing` and `remediation.executed` carry `connection.connectionId` and `connection.label` matching the configured connection — depends on T006
- [ ] T008 [US1] In `libs/scribe/src/postmortem.ts`: in the `'remediation.executed'` case-handler, read `p.connection` and store it on the `RemediationLedgerEntry`; extend the existing timeline text line to name the connection when present and the execution was not simulated (research.md R4 point 1) — depends on T002
- [ ] T009 [P] [US1] In `libs/scribe/test/postmortem.spec.ts`: unit test — a fixture `remediation.executed` event carrying `connection` renders it in the ledger entry and the timeline text; a fixture without it renders exactly as today — depends on T008
- [ ] T010 [US1] In `libs/mcp-gateway/src/brief.ts` (`deriveContainment`'s `executedCount > 0` branch): extend the detail sentence to optionally name the connection/account when the underlying execution's `RemediationState.connection` is known (research.md R4 point 2) — depends on T002
- [ ] T011 [US1] In `apps/core-api/src/mcp-gateway/incident-reader.ts`: thread the relevant `RemediationState.connection` through to wherever `deriveContainment`'s input is assembled so T010's branch has data to read — depends on T010
- [ ] T012 [P] [US1] In `libs/mcp-gateway/test/brief.spec.ts`: unit test — `buildManagerBrief()`'s containment detail names the connection/account when the underlying state carries one, and reads exactly as today when it does not — depends on T010, T011

**Checkpoint**: User Story 1 is independently functional — provenance is captured, recorded, and visible in the postmortem and manager brief. This is the MVP slice.

---

## Phase 4: User Story 2 - The account identifier appears when it is genuinely known, never fabricated when it is not (Priority: P2)

**Goal**: A role-mode connection's account id is derived correctly from its stored role ARN; a keys-mode connection's account id is explicitly absent, never guessed.

**Independent Test**: Execute an approved action for one role-mode and one keys-mode connection; confirm the role-mode account id matches the ARN's embedded account and the keys-mode case has no account id.

### Implementation for User Story 2

- [ ] T013 [US2] In `apps/core-api/src/remediation/remediation.service.ts`: extend T006's provenance-building step — when the resolved connection's `nonSecrets.roleArn` is present, compute `accountId: accountIdFromArn(nonSecrets.roleArn)`; when absent (`authMode: 'keys'`), omit `accountId` entirely from the built object (never `accountId: undefined` as a literal payload key, never a default/fabricated value) (research.md R2) — depends on T006
- [ ] T014 [US2] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — a role-mode AWS connection executes an approved action → `connection.accountId` matches the account embedded in that connection's configured role ARN — depends on T013
- [ ] T015 [US2] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — a keys-mode AWS connection executes an approved action → `connection.accountId` is absent from the event payload (assert the key is not present, not merely falsy) — depends on T013
- [ ] T016 [P] [US2] In `libs/remediation/test/remediation.spec.ts`: unit test — `ExecutionConnectionProvenance` with `accountId` omitted serializes to a payload with no `accountId` key at all (JSON round-trip assertion, guarding against an accidental `{accountId: undefined}` leaking through) — depends on T003

**Checkpoint**: Account-id precision is correct and honest for both connection auth modes.

---

## Phase 5: User Story 3 - Provenance is captured at execution time, not reconstructed later from configuration (Priority: P1)

**Goal**: A connection's later rename or deletion does not change what an already-recorded timeline event reports.

**Independent Test**: Execute an approved action, then rename or delete the executing connection; confirm the original event is unchanged on re-read.

### Implementation for User Story 3

- [ ] T017 [US3] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — execute an approved action against a named connection, then rename that connection via the integrations admin surface, then re-read the incident's timeline → the original `remediation.executed` event's `connection.label` is unchanged (still the OLD label) — proves capture-at-execution-time, not read-time reconstruction — depends on T006
- [ ] T018 [US3] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — execute an approved action against a named connection, then delete that connection, then re-read the incident's timeline → the original event's `connection` fields are unchanged and the read succeeds with no error (no attempted re-lookup against now-missing configuration) — depends on T006
- [ ] T019 [US3] In `libs/remediation/test/remediation.spec.ts`: unit test — replaying a fixture timeline recorded before this feature (no `connection` field on any `executing`/`executed` event) reduces with zero errors and `state.connection` is unset on every resulting state (FR-005/SC-005) — depends on T004

**Checkpoint**: Provenance is proven capture-at-execution-time, not a live reconstruction, and pre-feature replay is proven safe.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T020 [P] Structural test: assert no `remediation.executing`/`remediation.executed` event payload, and no application log line produced by `RemediationService.execute()`, ever contains a value from `nonSecrets.credentials`, `accessKeyId`, `secretAccessKey`, or `sessionToken` (FR-004/SC-004 — "verified by a dedicated test, not by inspection alone")
- [ ] T021 [P] Run `quickstart.md`'s manual smoke-test checklist against a local `pnpm nx serve core-api` + `pnpm nx serve web`
- [ ] T022 Structural check: `git diff --stat` against `origin/dev` confirms no `prisma/migrations/` entry and no `package.json`/`pnpm-lock.yaml` change anywhere in the diff (FR-007/SC-006 proof)
- [ ] T023 Structural check: `git diff` against `origin/dev` for `libs/remediation/src/guard.ts`, `libs/remediation/test/remediation.spec.ts`'s existing `canExecute` cases, and `apps/core-api/test/integration/remediation.integration-spec.ts`'s existing approval-gate cases confirms zero lines changed (only new cases added elsewhere) — caught during this feature's own `/speckit-analyze` pass as the missing proof for FR-010 ("this change MUST NOT alter when or whether approval is required"), mirroring sibling story #292's T019 diff-scope verification pattern

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS every user story.
- **User Story 1 (Phase 3)**: Depends on Foundational only. This is the MVP.
- **User Story 2 (Phase 4)**: Depends on Foundational + T006 (US1's provenance-building step, which US2 extends in place with T013).
- **User Story 3 (Phase 5)**: Depends on Foundational + T004 (reducer) and T006 (capture point) — its integration tests exercise the already-built capture path against a mutated-then-reverted configuration scenario.
- **Polish (Phase 6)**: Depends on all three user stories.

### Parallel Opportunities

- T003 and T004 (Phase 2) touch different files and both depend only on T002 — parallelizable.
- T008 (`libs/scribe`) and T010/T011 (`libs/mcp-gateway`) have no dependency on each other — parallelizable once T002 lands.
- T016 (Phase 4 unit test) and T013 (Phase 4 implementation) can proceed in parallel since T016 only needs T003's type shape, not T013's specific call site.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (User Story 1) — connection id + label are recorded and visible end-to-end.
3. **STOP and VALIDATE**: run T007 and the quickstart manual smoke test.
4. This is deployable on its own — the postmortem/audit question "whose account did this run in"
   already has an answer (by connection label) even before US2's account-id precision layer lands.

### Incremental Delivery

1. Foundational → US1 (MVP: connection id + label recorded and visible).
2. → US2 (account id precision, honest absence for keys-mode).
3. → US3 (proves capture-at-execution-time and pre-feature replay safety).
