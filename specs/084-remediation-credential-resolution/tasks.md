---

description: "Task list for feature 084: per-organization remediation write credentials"
---

# Tasks: Per-Organization Remediation Write Credentials

**Input**: Design documents from `/specs/084-remediation-credential-resolution/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/internal-interfaces.md, quickstart.md
**Source**: GitHub issue [#290](https://github.com/landfalls-ai/landfall/issues/290) (epic #289, story 1 of 4)

**Tests**: Included — the source issue's acceptance criteria are test-shaped (SC-001..SC-005),
and epic #289's own success criteria require structural, not just behavioral, proof.

**Organization**: Tasks are grouped by user story (spec.md P1/P2/P3) after one foundational task
both stories 1 and 2 share.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

---

## Phase 1: Setup

No project initialization needed — this feature is entirely inside the existing
`apps/core-api` + `libs/remediation` structure with no new package, migration, or dependency.
Proceed directly to Foundational.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The one shared primitive both US1 (happy path) and US2 (fail-closed refusals) call
into — must exist before either story's `RemediationService` wiring can be written.

**⚠️ CRITICAL**: T002 blocks T005–T009 and T011 (any task that calls `resolveAwsCredentials()`). T004 depends only on T001 + T006 (it constructs `AwsRemediationAdapter` directly with fake credentials and never calls the resolver).

- [ ] T001 [P] Add `sessionToken?: string` to `AwsAdapterConfig` in `apps/core-api/src/remediation/aws-remediation-adapter.ts` (research.md R1) — additive field only, no other change to the interface yet.
- [ ] T002 Add `resolveAwsCredentials(tenantId: string, connectionId?: string): Promise<AwsCredentialResolution>` to `TenantCredentialResolver` in `apps/core-api/src/signals/tenant-credential-resolver.ts` (research.md R1, data-model.md). Reuse the exact same private lookup path `resolve()`'s internal `build()` uses (`store.list` → `resolveConnection` → `store.get` → `readAwsConnection` → `this.aws.resolveCredentials(parsed.value)`), fixed to `integrationId = SOURCE_TO_INTEGRATION['cloudwatch']` (AWS). Cache the result under the resolver's existing `cache` map with key `TenantCredentialResolver.key(tenantId, integrationId, connectionId ?? '', '')` and the existing `CREDENTIAL_CACHE_TTL_MS`. Return `{status:'ok', connectionId, config:{region,endpoint}, credentials:{accessKeyId,secretAccessKey,sessionToken?}}` on success, or the same `RefusedSource` shape (`{status, source:'cloudwatch', reason}`) `resolve()` already returns on every non-ok path. Do **not** wrap the result in a `PluginRegistry` — this method returns raw credentials, unlike `resolve()`.
- [ ] T003 [P] Unit tests for `resolveAwsCredentials()` in `apps/core-api/src/signals/tenant-credential-resolver.spec.ts` (or the nearest existing spec file for this class): covers `ok` for a single configured connection, `ok` for a named connection among several, `not-configured` (zero connections), `ambiguous` (2+ unnamed), `unknown-connection` (named but absent), and that a `role`-mode connection's result carries `sessionToken` while a `keys`-mode connection's does not. Also assert cache reuse: two calls with the same `(tenantId, connectionId)` within the TTL window hit the cache (no second `store.list`/`store.get`/STS call).

**Checkpoint**: `resolveAwsCredentials()` exists, is tested, and shares the resolver's one cache — US1 and US2 can now proceed.

---

## Phase 3: User Story 1 - Approved rollback runs with the approving organization's own credentials (Priority: P1) 🎯 MVP

**Goal**: `AwsRemediationAdapter.execute()` runs using the organization that approved the action's
own AWS credentials, resolved fresh at execute time — never a shared, process-wide credential.

**Independent Test**: Two organizations, each with a distinct AWS connection; approve + execute
the same action type in each; each execution reaches only its own account, verified at the
outbound SDK request handler.

### Tests for User Story 1

- [ ] T004 [P] [US1] Unit test in `apps/core-api/src/remediation/aws-remediation-adapter.spec.ts`: construct two `AwsRemediationAdapter` instances with two different fake credential sets (including one with `sessionToken` set), assert each instance's `execute()` only ever uses its own constructor-supplied credentials when building its injected `ecs`/`cloudfront` fakes — i.e. no shared/module-level state links the two instances.
- [ ] T005 [P] [US1] Unit test in `apps/core-api/src/remediation/remediation.service.spec.ts`: `execute()` calls `TenantCredentialResolver.resolveAwsCredentials(tenantId, ...)` and, on `ok`, constructs `AwsRemediationAdapter` with exactly that result's `region`/`endpoint`/`credentials` — assert via a constructor spy/fake, not by inspecting private adapter state.

### Implementation for User Story 1

- [ ] T006 [US1] Change `AwsRemediationAdapter`'s constructor in `apps/core-api/src/remediation/aws-remediation-adapter.ts` to take the per-call resolved credential shape (`{region, endpoint?, accessKeyId, secretAccessKey, sessionToken?, allowProd}`) instead of the current `AwsAdapterConfig` built from `AppConfigService.aws`; pass `sessionToken` through to the `credentials` object handed to `ECSClient`/`CloudFrontClient` construction when present. `execute(action, ctx)`'s signature and body are UNCHANGED (contracts/internal-interfaces.md — this is a constructor-only change so the class keeps satisfying `WriteAdapter`). (Depends on T001, T002.)
- [ ] T007 [US1] In `apps/core-api/src/remediation/remediation.service.ts`: remove the constructor-time `this.adapters = [new AwsRemediationAdapter(...), new SimulationWriteAdapter()]` (lines 63-66) and the now-unused `AppConfigService.aws`/`remediationAllowProd` read at construction. In `execute()`, after `tenantId` is resolved (existing line ~125), call `this.credentials.resolveAwsCredentials(tenantId)` (inject `TenantCredentialResolver` — mirror `CommsService`'s constructor-injection pattern in `apps/core-api/src/comms/comms.service.ts`). On `status: 'ok'`, build the per-call adapter list `[new AwsRemediationAdapter(<resolved credentials>, {allowProd: this.config.remediationAllowProd}), new SimulationWriteAdapter()]` and proceed with `selectAdapter` exactly as today. (Depends on T002, T006.)
- [ ] T008 [US1] Wire `TenantCredentialResolver` into `RemediationModule` (`apps/core-api/src/remediation/remediation.module.ts`) as a constructor dependency of `RemediationService`, following the same DI shape `IntegrationsModule`/`SignalsModule` already use to export it. (Depends on T007.)
- [ ] T009 [US1] Integration test in `apps/core-api/test/integration/remediation.integration-spec.ts`: seed two organizations each with a distinct AWS connection (region/account distinguishable via the existing mock/LocalStack AWS request-recording harness used elsewhere in this spec file), propose + approve + execute the same action type in each, and assert — at the recorded outbound AWS SDK request, not at the resolver's return value — that each organization's request carries only its own account's credentials (SC-001, SC-002, SC-005). Also add a case proving a connection added *after* the service started is picked up on the very next execute (SC-005), demonstrating no leftover process-start-only caching. (Depends on T007, T008.)

**Checkpoint**: An organization with a configured AWS connection executes against its own account; two organizations never cross. MVP deliverable.

---

## Phase 4: User Story 2 - Unresolvable AWS connection fails closed (Priority: P2)

**Goal**: No AWS connection, an ambiguous (2+ unnamed) connection, or a named-but-absent
connection produces a distinguishable execution failure and zero AWS requests — never a fallback
to another credential and never a silent dry-run "executed" for an action AWS was supposed to
handle.

**Independent Test**: Attempt execute for an org with (a) no AWS connection, (b) two unnamed AWS
connections, (c) a named-nonexistent connection; confirm each fails with a distinguishing reason
and zero AWS requests.

### Tests for User Story 2

- [ ] T010 [P] [US2] Integration tests in `apps/core-api/test/integration/remediation.integration-spec.ts`: for an organization with (a) zero AWS connections, (b) two unnamed AWS connections, and (c) execution requesting a name no connection has, approve + execute an AWS-supported action type and assert the result is a failure carrying a reason that distinguishes `not-configured` vs `ambiguous` vs `unknown-connection`, with zero calls recorded on the AWS request-recording harness (SC-003, FR-008). (Depends on T002; independent of US1's implementation tasks but requires the Foundational phase.)

### Implementation for User Story 2

- [ ] T011 [US2] In `RemediationService.execute()` (`apps/core-api/src/remediation/remediation.service.ts`), when `resolveAwsCredentials()` returns a non-`ok` status AND the proposal's `actionType` is one `supportsAwsAction` would claim (import from `@landfall/remediation`), record the existing `failedEvent(...)` path with the resolution's `reason` and return `{status:'failed', reason}` — do NOT append a real `AwsRemediationAdapter` to the candidate list for this call, and do NOT let it silently fall through to `SimulationWriteAdapter` for this action type. For any other (non-AWS) action type, behavior is unchanged — `selectAdapter` still falls through to simulation exactly as today. (Depends on T007.)

**Checkpoint**: Every non-happy-path AWS connection state produces a distinguishable, fail-closed outcome with no AWS request made.

---

## Phase 5: User Story 3 - Code comments describe current behavior (Priority: P3)

**Goal**: The three comments that describe the remediation write path as dry-run-only are
corrected so a future reader is not misled (FR-009).

**Independent Test**: Read the three comments after the change; confirm each accurately describes
a real, per-organization-credentialed AWS adapter gated by human approval and the existing
production-endpoint brake.

### Implementation for User Story 3

- [ ] T012 [P] [US3] Update the stale header comment at `apps/core-api/src/remediation/remediation.service.ts:6` ("The only registered adapter is the dry-run SimulationWriteAdapter — no real production writes here") to describe the current behavior: a real `AwsRemediationAdapter` is resolved and constructed per organization per execute() call (gated by human approval and the existing `REMEDIATION_ALLOW_PROD`/`endpointGuard` brake), with `SimulationWriteAdapter` remaining the always-present fallback for unsupported action types.
- [ ] T013 [P] [US3] Update the stale comment at `apps/core-api/src/remediation/remediation.module.ts:3` (same false claim) to match T012's corrected description.
- [ ] T014 [P] [US3] Update the stale comment at `libs/remediation/src/adapter.ts:4-6` ("the only registered adapter is the dry-run simulation one; real adapters ... require explicit human-configured credentials (a later, creds-gated increment)") to state that the AWS adapter is registered and resolves its credentials per organization at execute time, gated by human approval (unchanged) and the production-endpoint brake (unchanged).

**Checkpoint**: All three comments this story's acceptance criteria named are corrected.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Confirm nothing outside this feature's stated scope moved.

- [ ] T015 Run `apps/core-api/test/integration/remediation.integration-spec.ts`'s existing (pre-this-feature) approval-gate cases unmodified and confirm they still pass — this is the structural proof for SC-004/FR-006/FR-010 that `canExecute` and when/whether approval is required were not touched. If any pre-existing case requires a source edit to keep passing, note the reason explicitly in the PR description (spec.md FR-010's escape hatch) rather than silently editing it.
- [ ] T016 [P] Run `specs/084-remediation-credential-resolution/quickstart.md` end to end (sections 1–6) and confirm every step passes as described.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Foundational (Phase 2)**: No dependencies on user stories; T002 blocks all of US1 and US2's implementation tasks (T006-T011). T001 (additive `sessionToken` field) can run in parallel with T002 but T006 needs both done.
- **US1 (Phase 3, P1)**: Depends on Foundational. This is the MVP — it alone fixes the epic's core defect.
- **US2 (Phase 4, P2)**: Depends on Foundational (T002) and on US1's T007 (the per-call adapter-list construction site T011 extends). Not independently deployable before US1's T007 lands, but independently *testable* once it has — its test (T010) targets behavior US1 does not otherwise guarantee.
- **US3 (Phase 5, P3)**: No code dependency on US1/US2 — the three comments can be corrected at any point after this feature's actual behavior (T006, T007, T011) is known, so sequence it last to avoid describing behavior that then changes under it.
- **Polish (Phase 6)**: Depends on US1 + US2 + US3 all complete.

### Parallel Opportunities

- T001 and T002 (Phase 2) can run in parallel (different files).
- T003 (Phase 2 test) can start once T002 is drafted, in parallel with T001.
- T004 and T005 (US1 tests) can run in parallel with each other, and can be written before T006/T007 (write first, confirm they fail, per standard TDD — though not a hard project requirement here).
- T012, T013, T014 (US3, three different files) are fully parallel with each other and with US1/US2 once those stories' actual behavior is settled.
- T016 (quickstart validation) can run in parallel with T015 (both read-only verification, different scope).

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 2 (Foundational): `resolveAwsCredentials()` exists and is tested.
2. Complete Phase 3 (US1): per-organization credential resolution wired into execute().
3. **STOP and VALIDATE**: run T009's two-org isolation integration test independently — this alone closes the epic's stated defect ("a write succeeds against the wrong account").

### Incremental Delivery

1. Foundational → US1 (MVP: the actual security fix) → validate independently.
2. Add US2 (fail-closed refusals) → validate independently — closes the edge cases the epic's own acceptance criteria call out by name.
3. Add US3 (comment correction) → validate by read-through — no behavior change, safe to land any time after US1/US2's shape is final.
4. Polish: confirm the approval gate and full quickstart are untouched.

### Notes

- No task in this list adds a migration, a new npm dependency, or a new HTTP route — consistent with plan.md's Constitution Check (no violations recorded).
- Epic #289's stories 3 ("no-connection gets an explicit outcome distinct from dry-run") and 4 ("record which connection executed") are explicitly OUT of scope for this task list — they are separate GitHub issues under the same epic, not follow-up tasks here.
