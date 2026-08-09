# Tasks: GitHub deployments + workflow runs as a change source

**Input**: Design documents from `/specs/078-github-change-source/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/github-change-source.md, quickstart.md
**Depends on**: #285 / `specs/077-change-source-capability/` (the `change` capability and `ChangeSourceRead` port this story implements against)

**Tests**: Included — the spec's acceptance scenarios (deployment-preferred, workflow-run fallback,
unmapped-entity refusal, rate-limit degradation, read-only structural guarantee) are all directly
testable with an injected `fetch`, no live GitHub credential required.

**Organization**: Tasks are grouped by user story (spec.md) to enable independent implementation
and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)

---

## Phase 1: Setup

- [ ] T001 Confirm #285's `Capability` union already includes `'change'` and its `ChangeSourceRead`
      port (`libs/integrations/src/change-source.ts`) exists on the branch this work lands on — if
      #285 has not yet merged, coordinate base branch/rebase before continuing (this story cannot
      compile without it).

**Checkpoint**: Dependency confirmed — proceed to Foundational.

---

## Phase 2: Foundational (Blocking Prerequisites)

- [ ] T002 Add a `github: 'github'` entry to the source→integration vocabulary
      (`apps/core-api/src/signals/tenant-credential-resolver.ts`'s `SOURCE_TO_INTEGRATION`, as
      extended by #285) so GitHub change-source resolution reuses the same per-tenant resolver,
      cache, and fail-closed outcomes as every other provider — FR-010. No new resolution
      mechanism.

**Checkpoint**: GitHub is a resolvable source id. User story implementation can now begin.

---

## Phase 3: User Story 1 - A responder sees whether their GitHub deploys are visible (Priority: P1)

**Goal**: An organization can configure and verify a GitHub connection, and it appears under the
`change` capability listing once connected.

**Independent Test**: Configure a connection with a valid vs. invalid token; confirm `verify()`
and the capability listing behave correctly in both cases.

### Implementation for User Story 1

- [ ] T003 [US1] Create `libs/integrations/src/github-adapter.ts`: `GitHubIntegrationAdapter`
      implementing `IntegrationAdapter`, `id: 'github'`, `capabilities: ['change']`, `configSchema`
      with `token` (secret, required) and `entityRepoMap` (text, optional — JSON-encoded
      `{entityId: "owner/repo"}`) — FR-001, FR-002, FR-005.
- [ ] T004 [US1] Implement `verify()` on `GitHubIntegrationAdapter`: call `GET
      https://api.github.com/rate_limit` with `Authorization: Bearer <token>` via the injected
      `ctx.fetchImpl ?? globalThis.fetch` pattern (matching `CoralogixIntegrationAdapter`); return
      `status: 'connected'` only on a real 2xx response, `status: 'failed'` with GitHub's own
      message otherwise — FR-003, FR-004.
- [ ] T005 [US1] Export `GitHubIntegrationAdapter` from `libs/integrations/src/index.ts`.

### Tests for User Story 1

- [ ] T006 [P] [US1] Unit test in `libs/integrations/test/github-adapter.spec.ts`: `verify()`
      returns connected for a valid token (injected fetch returns 200) and failed with GitHub's
      message for an invalid one (injected fetch returns 401) — spec Acceptance Scenarios 1-2.
- [ ] T007 [P] [US1] Unit test: `IntegrationRegistry.describe('change')` includes the `github`
      descriptor once `GitHubIntegrationAdapter` is registered and configured — spec Acceptance
      Scenario 3 (builds on #285's T007-equivalent pattern).

**Checkpoint**: User Story 1 is independently testable — connection + verification work end to end.

---

## Phase 4: User Story 2 - A responder gets the real deploy timeline (Priority: P1)

**Goal**: For a mapped entity, change correlation reads GitHub's real deployment (preferred) or
workflow-run (fallback) record for the incident window, with raw environment/timestamp data and an
explicit marker of which answered.

**Independent Test**: For a mapped entity with a deployment in-window, confirm the deployment (not
a workflow run) answers; for one with only a workflow run in-window, confirm the fallback and its
marker; for an unmapped entity, confirm not-connected.

### Implementation for User Story 2

- [ ] T008 [US2] Create `libs/integrations/src/github-change-source.ts`: `GitHubChangeSource`
      implementing #285's `ChangeSourceRead` (`getChanges(entity, window, ctx)`), accepting an
      already-resolved `{ owner, repo }` per research.md Decision 4 (the caller — #285's per-entity
      `ChangeSourceQuery` resolution — supplies these, not `GitHubChangeSource` itself).
- [ ] T009 [US2] Implement the deployments read: `GET /repos/{owner}/{repo}/deployments`
      (most-recent-first), filtered client-side to `window`, returning the first in-window match
      with `answeredBy: 'deployment'` — FR-007, FR-009.
- [ ] T010 [US2] Implement the workflow-runs fallback: when no deployment matches `window`, `GET
      /repos/{owner}/{repo}/actions/runs?created={window-start}..{window-end}`, returning the most
      relevant run with `answeredBy: 'workflow-run'` — FR-008.
- [ ] T011 [US2] Wire the entity→repository resolution point per research.md Decision 4: extend
      whatever mechanism #285 introduces for resolving a `ChangeSourceQuery` per entity so that,
      for the `github` provider, it reads the connection's `entityRepoMap` config value and looks
      up the entity id — an entity absent from the map yields the seam story's `not-connected`
      outcome, never a correlation against a default/guessed repo — FR-005, FR-006.

### Tests for User Story 2

- [ ] T012 [P] [US2] Unit test: given both a deployment and a workflow run exist in `window`, the
      deployment is returned, `answeredBy === 'deployment'`, and the deployment's `environment` and
      `created_at` fields in the returned `RawResult.raw` match the injected fixture byte-for-byte
      (no reshaping) — spec Acceptance Scenario 1, FR-009, SC-002.
- [ ] T013 [P] [US2] Unit test: given only a workflow run exists in `window`, it is returned with
      `answeredBy === 'workflow-run'` — spec Acceptance Scenario 2.
- [ ] T014 [P] [US2] Unit test: an entity with no `entityRepoMap` entry yields the not-connected
      outcome with zero HTTP calls made to GitHub for a repository — spec Acceptance Scenario 3,
      SC-003.

**Checkpoint**: User Stories 1 AND 2 both work independently — the epic's actual defect (GitHub
deploys invisible to correlation) is fixed for the primary path.

---

## Phase 5: User Story 3 - The read stays honest under failure and never becomes a write (Priority: P2)

**Goal**: Rate limits, outages, and any other GitHub-side failure surface as the degraded outcome,
never as a false "no changes," and the adapter is provably read-only.

**Independent Test**: Simulate a 429 and a network failure; confirm both degrade correctly.
Structurally scan both new files for write-capable HTTP verbs.

### Implementation for User Story 3

- [ ] T015 [US3] Wrap every GitHub HTTP call in both `github-adapter.ts` (read-time calls, not
      `verify()`, which already has its own error handling from T004) and `github-change-source.ts`
      so a non-2xx response or thrown/network error produces `{ partial: true, error }` on the
      returned `RawResult`, reusing #285's `degraded` `ChangeReadOutcome` — FR-011.

### Tests for User Story 3

- [ ] T016 [P] [US3] Unit test: injected fetch returns 429 (rate-limited) → degraded outcome,
      distinguishable from "no changes found," no `change.detected` event appended — spec
      Acceptance Scenario 1, SC-004.
- [ ] T017 [P] [US3] Unit test: injected fetch throws (simulated network/outage failure) → the
      same degraded outcome — spec Acceptance Scenario 2.
- [ ] T018 [P] [US3] Structural test asserting neither `github-adapter.ts` nor
      `github-change-source.ts` contains the string literal `'POST'`, `'PUT'`, `'PATCH'`, or
      `'DELETE'` passed to a fetch call — spec Acceptance Scenario 3, SC-005.

**Checkpoint**: All three user stories are independently functional and tested.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T019 [P] Update `libs/integrations/src/index.ts`'s header comment to mention the new
      `github-adapter`/`github-change-source` modules, matching the existing per-module
      documentation convention.
- [ ] T020 Run the full `quickstart.md` validation sequence (`pnpm nx test integrations` + the
      structural grep check) and confirm no regression in existing `libs/integrations/test/*.spec.ts`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: Confirms the #285 dependency is available — BLOCKS everything.
- **Foundational (Phase 2)**: T002 (source vocabulary entry) — BLOCKS all user stories that resolve
  credentials (US1's verify path reads config directly and does not strictly need T002, but US2's
  read path does).
- **User Story 1 (Phase 3)**: Depends on Setup only. Independent of US2/US3's read logic.
- **User Story 2 (Phase 4)**: Depends on Foundational (T002) and on `GitHubIntegrationAdapter`
  existing (T003) to have a connection to resolve credentials from, but its own read logic (T008-T011)
  is otherwise independent of US1's verify() implementation.
- **User Story 3 (Phase 5)**: Depends on T008/T009/T010 existing (it wraps their HTTP calls) —
  sequenced after US2 for that reason, though its own tests are otherwise independent.
- **Polish (Phase 6)**: Depends on all three user stories.

### Parallel Opportunities

- T006 and T007 (US1 tests) touch different concerns and can run in parallel once T003/T004 land.
- T012, T013, T014 (US2 tests) can run in parallel once T008-T011 land.
- T016, T017, T018 (US3 tests) can run in parallel once T015 lands.

---

## Implementation Strategy

### MVP First

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (US1) — connect + verify is visible value even before correlation reads exist.
3. **STOP and VALIDATE**: `verify()` and capability listing behave correctly for both good and bad
   credentials.

### Incremental Delivery

1. Foundational → US1 (connection honesty) → US2 (the actual correlation value) → US3 (failure
   safety hardening) → Polish.
2. US2 is the story SC-002/SC-003 gate on — do not consider this feature done without T012-T014
   green.
