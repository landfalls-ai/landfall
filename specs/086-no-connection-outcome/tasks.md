# Tasks: Explicit no-connection outcome for remediation execution

**Input**: Design documents from `/specs/086-no-connection-outcome/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included, following this codebase's own established test-architecture split (verified,
not assumed, per research.md R1/R5): the pure functions in `libs/remediation` get direct unit
tests (the existing pattern in `libs/remediation/test/remediation.spec.ts`); `RemediationService`
itself has **no existing unit-test file** — its only coverage today is the Testcontainers
integration spec — so this feature's service-level coverage is added there, not by inventing a new
unit-test harness for a NestJS service that has never had one.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US4)

## Phase 1: Setup

- [ ] T001 Confirm `resolveConnection` and `describeResolution` are exported from `libs/integrations/src/index.ts` for consumption by `apps/core-api/src/remediation` (structural check; no new npm dependency is introduced by this feature — FR-008/SC-008 proof point, recorded not assumed)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The type/event/reducer core every user story's outcome depends on. No user story task can be verified before this phase is done.

- [ ] T002 In `libs/remediation/src/types.ts`: add `ConnectionRefusalReason = 'not-configured' | 'ambiguous' | 'unknown-connection'`; extend `RemediationStatus` with `'no-connection'`; add `connectionReason?: ConnectionRefusalReason` and `connectionId?: string` to `RemediationState`; add `connectionId?: string` to `ProposalInput` (data-model.md "RemediationStatus", "ConnectionRefusalReason", "RemediationState", "ProposalInput")
- [ ] T003 [P] In `libs/remediation/src/events.ts`: add `connectionRefusedEvent(remediationId, version, connectionReason, reason, connectionId, executor, at)` returning `{type: REMEDIATION_EVENT_TYPES.failed, payload: {remediationId, version, reason, connectionReason, ...(connectionId && {connectionId}), executor, at}}`; thread `input.connectionId` into `proposedEvent()`'s payload when present (contracts/internal-interfaces.md "connectionRefusedEvent()") — depends on T002
- [ ] T004 [P] In `libs/remediation/src/state-machine.ts`: (a) extend the existing `REMEDIATION_EVENT_TYPES.proposed` case in `reduceRemediation()` to set `state.connectionId = p.connectionId as string | undefined` — the only place `state.connectionId` is ever populated, since `execute()`'s gating check reads `state.connectionId`, not the raw event payload (data-model.md "remediation.proposed event payload" — a gap caught during `/speckit-analyze`: T003 threads `connectionId` into the proposed event's payload, but nothing read it back into state without this); (b) extend the `REMEDIATION_EVENT_TYPES.failed` case so that when `p.connectionReason` is present, `state.status = 'no-connection'` and `state.connectionReason` are set from the payload, instead of `state.status = 'failed'`; absent `connectionReason` keeps today's exact behavior (contracts/internal-interfaces.md "reduceRemediation()") — depends on T002
- [ ] T005 In `libs/remediation/src/index.ts`: confirm `ConnectionRefusalReason` and `connectionRefusedEvent` are re-exported (they already are, via the existing `export * from './types'` / `export * from './events'` — verify, do not duplicate the export statements) — depends on T002, T003
- [ ] T006 [P] In `libs/remediation/test/remediation.spec.ts`: add a structural test asserting `ConnectionRefusalReason`'s three values are exactly the non-`'ok'` members of `@landfall/integrations`' `ConnectionResolution['status']` (research.md R2 — the drift guard for the deliberately-duplicated vocabulary) — depends on T002
- [ ] T007 [P] In `libs/remediation/test/remediation.spec.ts`: unit tests for `connectionRefusedEvent()`'s payload shape (all three `connectionReason` values, with and without `connectionId`) — depends on T003
- [ ] T008 [P] In `libs/remediation/test/remediation.spec.ts`: unit tests for `reduceRemediation()`'s no-connection projection — an approved remediation followed by a `connectionRefusedEvent()`-shaped `failed` event projects `status: 'no-connection'`; a `failed` event with no `connectionReason` (including a fixture representing a pre-feature event) still projects `status: 'failed'` (replay-safety, spec.md Edge Cases) — depends on T004

**Checkpoint**: The pure core (`@landfall/remediation`) fully supports the no-connection outcome and is independently tested. User story work can begin.

---

## Phase 3: User Story 1 - A responder can tell "we couldn't do this" apart from "we previewed this on purpose" (Priority: P1) 🎯 MVP

**Goal**: An approved, AWS-shaped remediation action for an organization with no usable AWS connection reports a status distinguishable from `executed` — visible all the way to the responder in the war room.

**Independent Test**: Approve and execute a supported AWS-shaped action for a no-AWS-connection organization; confirm `status: 'no-connection'` (not `executed`), and confirm the war-room chat feed shows a distinct note, not the "executed" or generic "failed" note.

### Implementation for User Story 1

- [ ] T009 [US1] In `apps/core-api/src/remediation/remediation.module.ts`: add `IntegrationsModule` to `imports` (mirrors `TenantSignalsModule`'s existing pattern, `apps/core-api/src/signals/tenant-signals.module.ts:22`); inject `CONFIG_STORE` (`ConfigStore`) into `RemediationService`'s constructor
- [ ] T010 [US1] In `apps/core-api/src/remediation/remediation.service.ts`: in `execute()`, immediately after `canExecute` passes and before `selectAdapter`, add: if `supportsAwsAction(state.actionType)`, call `resolveConnection('aws', await this.configStore.list(tenantId), state.connectionId)`; if not `{status: 'ok'}`, build `connectionRefusedEvent()` via `describeResolution()` for the `reason` text, append it, and `return {remediationId, status: 'no-connection', reason, connectionReason}` — do not reach `selectAdapter`/adapter construction on this path (data-model.md "Remediation execution gating") — depends on T002–T004, T009
- [ ] T011 [US1] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — organization with zero AWS connections approves and executes a supported AWS-shaped action → `status: 'no-connection'`, `connectionReason: 'not-configured'`, and assert zero outbound AWS requests were made (against the existing LocalStack/mock request-recording harness this spec already uses for its AWS cases, not merely the response body) — depends on T010
- [ ] T012 [US1] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — an AWS-shaped action for an organization WITH exactly one usable AWS connection still proceeds through normal adapter selection, unaffected by the new check (non-regression for the `'ok'` branch) — depends on T010
- [ ] T012a [US1] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add/confirm the case — an organization WITH a working AWS connection whose real adapter reports a genuine execution failure still returns `status: 'failed'` (never `'no-connection'`, and `connectionReason` is absent from that event) — SC-005's explicit non-conflation guarantee, caught as an uncovered success criterion during `/speckit-analyze` rather than left implicit — depends on T010
- [ ] T013 [P] [US1] In `apps/web/src/features/warroom/remediationStatus.ts` and `remediationStatus.test.ts`: extend `RemediationStage` with `'no-connection'`; in the `'remediation.failed'` case of `deriveRemediationStatus()`, check `p.connectionReason` and set `stage: 'no-connection'` when present, `stage: 'failed'` otherwise (research.md R5 point 1) — depends on T002
- [ ] T014 [US1] In `apps/web/src/features/warroom/messageRenderers.tsx`: add a third inline note branch `mine === 'no-connection'` (alongside the existing `'executed'`/`'failed'` branches at line 332-333) reading e.g. "Approved, but couldn't run — no cloud connection configured. See below." (research.md R5 point 1, the most directly responder-facing surface Story 1 describes) — depends on T013

**Checkpoint**: User Story 1 is independently functional — the no-connection outcome exists, is returned by the API, and is visible in the war room. This is the MVP slice.

---

## Phase 4: User Story 2 - The specific reason a connection couldn't be used survives to the responder (Priority: P1)

**Goal**: `not-configured` / `ambiguous` / `unknown-connection` remain distinguishable all the way to the responder-visible outcome, never collapsed into one generic message.

**Independent Test**: Trigger the no-connection outcome for zero connections, two unnamed connections, and a named-but-missing connection; confirm each produces a distinct `connectionReason`.

### Implementation for User Story 2

- [ ] T015 [US2] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — organization with two unnamed AWS connections approves and executes a supported AWS-shaped action → `status: 'no-connection'`, `connectionReason: 'ambiguous'` — depends on T010
- [ ] T016 [US2] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — a proposal created with `connectionId` set to a value that does not exist among the organization's stored AWS connections → `status: 'no-connection'`, `connectionReason: 'unknown-connection'` (exercise this by calling `RemediationService.propose()` directly with `connectionId` set, since no UI sets it yet — spec.md Assumptions notes the mechanism exists without a picker in this increment) — depends on T003, T010
- [ ] T017 [P] [US2] In `libs/remediation/test/remediation.spec.ts`: unit test confirming `reason` (the human-readable string) differs across all three `connectionReason` values and matches `describeResolution()`'s output verbatim for each (FR-003) — depends on T007

**Checkpoint**: All three refusal kinds are independently distinguishable end-to-end.

---

## Phase 5: User Story 3 - A deliberate dry-run keeps working exactly as before (Priority: P2)

**Goal**: Non-regression — the existing simulation/dry-run path is untouched in behavior, reachability, and reported shape.

**Independent Test**: Run the pre-existing simulation-path test(s) unmodified; separately confirm an action type no real adapter supports still reports a deliberate dry-run for both connected and unconnected organizations.

### Implementation for User Story 3

- [ ] T018 [US3] In `apps/core-api/test/integration/remediation.integration-spec.ts`: add the case — an action type no real adapter supports, executed for an organization with NO AWS connection, still reports `status: 'executed', simulated: true` (not `'no-connection'`) — proves the two "falls through to simulation" causes stay distinct (spec.md Edge Cases) — depends on T010
- [ ] T019 [US3] Structural check: `git diff` against `origin/dev` for `apps/core-api/test/integration/remediation.integration-spec.ts` and `libs/remediation/test/remediation.spec.ts` confirms every PRE-EXISTING assertion is byte-identical (only new cases were added) — the proof for SC-003's "pass unmodified," mirroring story #070's own "no production code path" `git diff`-scope verification pattern — depends on T011, T012, T012a, T015, T016, T018

**Checkpoint**: The dry-run path is proven unregressed, not merely assumed unregressed.

---

## Phase 6: User Story 4 - The postmortem and manager brief show what actually happened (Priority: P3)

**Goal**: Every remediation outcome — real execution, deliberate dry-run, or no-connection — renders distinctly in both the postmortem and the manager brief.

**Independent Test**: Produce an incident with all three outcome kinds; confirm the postmortem and manager brief each label the no-connection one distinctly, not as "executed" and not silently dropped.

### Implementation for User Story 4

- [ ] T020 [US4] In `libs/scribe/src/postmortem.ts`: extend `RemediationLedgerEntry`'s `status` field to accept `'no-connection'`; in the `'remediation.failed'` case-handler (around line 161-166), check `p.connectionReason` and set `cur.status = 'no-connection'` (storing `connectionReason` on the entry) instead of `'failed'` when present; extend `buildSummary()` (line 343-352) to tally no-connection outcomes separately from `failed` — depends on T002
- [ ] T021 [P] [US4] In `libs/scribe/test/postmortem.spec.ts`: unit test — a fixture timeline containing a no-connection `remediation.failed` event renders `status: 'no-connection'` in the ledger and is tallied separately from `failed`/`executed` in the summary text — depends on T020
- [ ] T022 [US4] In `libs/mcp-gateway/src/brief.ts`: add `noConnectionCount: number` to `BriefInput['remediation']`; extend `deriveContainment()` (line ~363-388) with a branch — when `noConnectionCount > 0` and `proposedCount === 0 && approvedCount === 0 && executedCount === 0` — reporting containment as e.g. "A mitigation was approved but could not run — no cloud connection is configured" rather than falling through to `state: 'unknown'` — depends on T002
- [ ] T023 [US4] In `apps/core-api/src/mcp-gateway/incident-reader.ts`: compute `noConnectionCount: proposals.filter((p) => p.status === 'no-connection').length` alongside the existing three counts (line ~431-433) and pass it into `buildManagerBrief()`'s `remediation` field — depends on T022
- [ ] T024 [P] [US4] In `libs/mcp-gateway/test/brief.spec.ts`: unit test — `buildManagerBrief()` given `remediation.noConnectionCount > 0` and the other three counts at `0` reports the distinct containment branch, not `state: 'unknown'` and not `'mitigating'` from a false-positive `executedCount` — depends on T022
- [ ] T025 Confirm (by reading `libs/dual-track/src/types.ts`/`tracks.ts`) that `TrackProposal.status: RemediationStatus | 'superseded'` requires zero code change to propagate `'no-connection'` — run the existing `libs/dual-track` test suite unmodified and confirm it stays green (research.md R5 point 3's "zero code change" claim, verified not assumed) — depends on T002

**Checkpoint**: All four user stories are independently functional. Feature complete.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [ ] T026 [P] Grep `apps/core-api/src/remediation/`, `libs/remediation/src/`, and `libs/scribe/src/postmortem.ts` for any comment describing remediation outcomes as strictly binary ("executed or failed") and correct it to mention the no-connection outcome, mirroring story #290's FR-009 doc-accuracy discipline
- [ ] T027 [P] Run `quickstart.md`'s manual smoke-test checklist against a local `pnpm nx serve core-api` + `pnpm nx serve web` — confirm the chat-feed note, postmortem page, and (if `MCP_GATEWAY_ENABLED`) manager brief all show the no-connection outcome distinctly
- [ ] T028 Structural check: `git diff --stat` against `origin/dev` confirms no `prisma/migrations/` entry and no `package.json`/`pnpm-lock.yaml` change anywhere in the diff (FR-008/SC-008 proof)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS every user story — every story reads the `RemediationStatus`/`ConnectionRefusalReason` types and/or the reducer's projection.
- **User Story 1 (Phase 3)**: Depends on Foundational only. This is the MVP.
- **User Story 2 (Phase 4)**: Depends on Foundational + T010 (US1's gating check) — it adds test coverage for reason-kinds the same gating check already produces; no new production code beyond what US1 built, except T003's `connectionId` proposal-threading (already in Foundational).
- **User Story 3 (Phase 5)**: Depends on Foundational + T010 (needs the gating check to exist so its non-regression assertions have something to run against) and on T011/T012/T012a/T015/T016 (T019's diff check reads their presence).
- **User Story 4 (Phase 6)**: Depends on Foundational (T002) only for the type; independent of US1–US3's service-level work, so it CAN be built in parallel with them by a different implementer, verified independently.
- **Polish (Phase 7)**: Depends on all four user stories.

### Parallel Opportunities

- T003 and T004 (Phase 2) touch different files and both depend only on T002 — parallelizable.
- T006, T007, T008 (Phase 2 tests) are parallelizable once their respective implementation tasks land.
- T013 (Phase 3, `apps/web`) has no dependency on T009/T010 (`apps/core-api`) beyond the shared type in T002 — parallelizable with the backend implementation tasks.
- Phase 6 (US4) as a whole can proceed in parallel with Phases 3-5 (US1-US3) — its only dependency is T002.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (User Story 1) — the distinguishable outcome exists end-to-end, visible in the war room.
3. **STOP and VALIDATE**: run T011/T012 and the quickstart manual smoke test for the not-configured case.
4. This is deployable on its own — a responder no longer sees a false "executed" for the most common no-connection case, even before US2-US4 land.

### Incremental Delivery

1. Foundational → US1 (MVP: false-"executed" fixed, visible in chat).
2. → US2 (the three refusal kinds are each distinguishable, not just "no-connection" as one bucket).
3. → US3 (proves nothing else regressed).
4. → US4 (postmortem + manager brief catch up to what the timeline has carried since US1).
