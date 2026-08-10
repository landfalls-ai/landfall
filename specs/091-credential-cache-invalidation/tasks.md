---

description: "Task list for feature 091: Invalidate the resolved-credential cache on save and on remove"
---

# Tasks: Invalidate the resolved-credential cache on save and on remove

**Input**: Design documents from `/specs/091-credential-cache-invalidation/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/invalidation-port.md, quickstart.md

**Tests**: Included — the source GitHub issue (#308) writes its acceptance criteria as explicit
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

- [ ] T001 Read `apps/core-api/src/signals/tenant-credential-resolver.ts` in full and confirm the current shape/line numbers of `cache`, `sourceCache`, `connectionsCache`, `TenantCredentialResolver.key()`, `clearCache()`, `resolve()`, `configuredSources()`, and `configuredConnections()` against research.md's citations — note any drift before T005-T006 depend on them.
- [ ] T002 [P] Read `apps/core-api/src/integrations/prisma-config-store.ts`'s `save()` and `remove()` methods and `apps/core-api/src/integrations/integrations.service.ts`'s `configure()` and `removeConnection()` methods, confirming the exact point after which the underlying write has durably succeeded — this is where T008/T009's invalidation call must be inserted, no earlier.
- [ ] T003 [P] Read `apps/core-api/src/integrations/integrations.module.ts`, `apps/core-api/src/signals/tenant-signals.module.ts`, and `apps/core-api/src/app.module.ts` to confirm the module import graph described in research.md R3 (`TenantSignalsModule → IntegrationsModule`, both imported directly by `AppModule`) still matches reality.
- [ ] T004 [P] Locate the docstring near `IntegrationsController`'s `removeConnection` route (`apps/core-api/src/integrations/integrations.controller.ts`) that promises reads fail closed after removal, and confirm its current exact line numbers (the issue cites `:78-80`; verify whether that has drifted) — this is what T017 corrects.

**Checkpoint**: Starting state confirmed against design docs; safe to proceed.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The port, the resolver method, and the module wiring every user story's tests exercise.
Must land before any user-story test can pass.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T005 Create `apps/core-api/src/signals/credential-cache-invalidator.port.ts` exporting the `CredentialCacheInvalidator` interface (`invalidate(tenantId: string, integrationId: string): void`) and the `CREDENTIAL_CACHE_INVALIDATOR` injection token (a `Symbol`, matching the existing `CONFIG_STORE` token convention in `apps/core-api/src/integrations/config-store.token.ts`), per contracts/invalidation-port.md.
- [ ] T006 In `apps/core-api/src/signals/tenant-credential-resolver.ts`, add a public `invalidate(tenantId: string, integrationId: string): void` method (per research.md R2/data-model.md): deletes every entry from `this.cache` whose key has the prefix `` `${tenantId}|${integrationId}|` `` (covers the unnamed `''` request key and every named connection/account variant in one pass — do NOT enumerate connection ids), plus unconditionally deletes the tenant's single `sourceCache` and `connectionsCache` entries (keyed via the existing `TenantCredentialResolver.key(tenantId, '*sources*', '')` / `key(tenantId, '*connections*', '')` pattern). Leave `clearCache()` and `CREDENTIAL_CACHE_TTL_MS` untouched.
- [ ] T007 Create `apps/core-api/src/signals/credential-invalidation.module.ts`: a `@Global()` NestJS module that imports the existing `TenantSignalsModule`, provides `{ provide: CREDENTIAL_CACHE_INVALIDATOR, useExisting: TenantCredentialResolver }`, and exports `CREDENTIAL_CACHE_INVALIDATOR` — per contracts/invalidation-port.md and research.md R3. Do not modify `tenant-signals.module.ts` or `integrations.module.ts`'s own `imports` arrays.
- [ ] T008 In `apps/core-api/src/app.module.ts`, add `CredentialInvalidationModule` to the `imports` array, alongside the existing `IntegrationsModule`/`SignalsModule` imports (depends on T007).
- [ ] T009 In `apps/core-api/src/integrations/integrations.service.ts`, add `@Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR) private readonly invalidator?: CredentialCacheInvalidator` to the constructor (depends on T005). Do not change the constructor's other parameters or their order.

**Checkpoint**: The port, resolver method, and DI wiring exist and compile; `IntegrationsService`
has an (as-yet-uncalled) optional invalidator. No user-story behavior change yet.

---

## Phase 3: User Story 1 - Revoking a connection stops it from being used immediately (Priority: P1) 🎯 MVP

**Goal**: `removeConnection()` invalidates the resolver's caches for the affected `(tenantId,
integrationId)` immediately after the underlying removal succeeds.

**Independent Test**: Resolve a connection (caching success), remove it via `IntegrationsService`,
and — with no clock advance — resolve again: the second resolution must refuse.

### Tests for User Story 1 ⚠️

> Write these first; confirm they fail against pre-T012 code, then pass after T012.

- [ ] T010 [P] [US1] In `apps/core-api/src/signals/tenant-plugin-registry.spec.ts` (the existing `describe('the 60-second credential cache (FR-010/FR-011/FR-012)', ...)` block — extend it, don't duplicate it), add a test: resolve a connection (caching an `ok` result), remove it via the store, call `resolver.invalidate(tenantId, integrationId)` directly, resolve again with **no clock advance**, and assert the second resolution is a refusal, not the cached `ok` (Acceptance Scenario 1).
- [ ] T011 [P] [US1] In the same file, add a test proving both cache-key forms are cleared: resolve the same connection once by name and once unnamed (caching both under `''` and the named connection id), invalidate, and assert both are gone — resolving either form afterward re-reads the store rather than hitting a surviving cache entry (Acceptance Scenario 2, FR-004).
- [ ] T012 [P] [US1] In `apps/core-api/test/integration/signals-multi-connection.integration-spec.ts` (or the closest existing Testcontainers suite covering `configuredSources`/capability listing — confirm exact file via T001's findings), add a test: an organization has exactly one connection for a capability, it resolves as available, the connection is removed through `IntegrationsService.removeConnection()` (the real HTTP path, not a direct resolver call), and — immediately, no wait — the capability is no longer listed as available (Acceptance Scenario 3, covers `sourceCache`).
- [ ] T012a [P] [US1] In the same file, add the `connectionsCache` counterpart to T012 (FR-005's third cache map — research.md R1): an organization has one or more connections, `configuredConnections(tenantId)` lists them; one is removed through `IntegrationsService.removeConnection()`, and — immediately, no wait — that connection no longer appears in the listing. Without this test, FR-005's claim that all three cache kinds are covered has design coverage but no assertion proving it.

### Implementation for User Story 1

- [ ] T013 [US1] In `apps/core-api/src/integrations/integrations.service.ts`'s `removeConnection()`, after `await this.store.remove(tenantId, id, connectionId)` succeeds, call the invalidator: `try { this.invalidator?.invalidate(tenantId, id); } catch (e) { this.logger.warn(...); }` (per contracts/invalidation-port.md; depends on T006, T009). Do not reorder or wrap the preceding `store.remove()` call itself.
- [ ] T014 [US1] Run T010-T012 against T013's implementation and confirm all pass.

**Checkpoint**: User Story 1 is fully functional and independently testable — a removed connection
stops being usable immediately.

---

## Phase 4: User Story 2 - A newly configured or rotated credential takes effect immediately (Priority: P1)

**Goal**: `configure()` invalidates the resolver's caches for the affected `(tenantId,
integrationId)` immediately after the underlying save succeeds — covering both a first-time
configure (clearing a cached refusal) and a rotation (clearing a cached success so the new
credential is picked up).

**Independent Test**: Resolve an unconfigured connection (caching a refusal), configure it, and —
with no clock advance — resolve again: the result reflects the new configuration. Separately,
resolve a configured connection, rotate its credential, and resolve again: the new credential wins.

### Tests for User Story 2 ⚠️

- [ ] T015 [P] [US2] In `apps/core-api/src/signals/tenant-plugin-registry.spec.ts`, add a test: resolve an unconfigured connection (caching a `not-configured` refusal per `tenant-credential-resolver.ts:171-175`), save/configure it via the store, invalidate, resolve again with no clock advance, and assert `ok` (Acceptance Scenario 1).
- [ ] T016 [P] [US2] In the same file, add a rotation test: resolve a configured connection (caching `ok` with credential set A), save a changed secret set (credential set B) via the store, invalidate, resolve again with no clock advance, and assert the resolution now reflects credential set B, not the cached set A (Acceptance Scenario 2).

### Implementation for User Story 2

- [ ] T017 [US2] In `apps/core-api/src/integrations/integrations.service.ts`'s `configure()`, after `await this.store.save(...)` succeeds, call the invalidator the same way as T013: `try { this.invalidator?.invalidate(tenantId, id); } catch (e) { this.logger.warn(...); }` (depends on T006, T009). Do not reorder or wrap the preceding `store.save()` call itself, and do not duplicate the try/catch logic — extract a small private helper if that keeps `configure()`/`removeConnection()` from repeating it verbatim.
- [ ] T018 [US2] Run T015-T016 against T017's implementation and confirm all pass.

**Checkpoint**: User Stories 1 AND 2 both work independently — save and remove are both immediate.

---

## Phase 5: User Story 3 - Revoking one organization's connection never disturbs another organization (Priority: P1)

**Goal**: Invalidation is provably scoped to the affected `(tenantId, integrationId)` — a global
flush (which would also make US1/US2's tests pass) is structurally ruled out.

**Independent Test**: Cache resolutions for two organizations' same-shaped connections, remove one
organization's connection, and confirm the other organization's cached resolution is untouched —
by observing it is NOT re-derived (not merely that it still returns the same answer).

### Tests for User Story 3 ⚠️

- [ ] T019 [P] [US3] In `apps/core-api/src/signals/tenant-plugin-registry.spec.ts`, add a test: two tenants (A, B) each configure and resolve the same integration id (caching two independent `ok` results). Invalidate only tenant A's `(tenantId, integrationId)`. Assert tenant A's next resolution re-reads the store (a spy/counter on the injected `ConfigStore.list`/`.get` shows a new call) while tenant B's next resolution does **not** re-read the store (the call counter for tenant B is unchanged) — proving the cache entry survived, not merely that the answer happened to match (Acceptance Scenario 1, SC-003).
- [ ] T020 [P] [US3] In the same file (or a small dedicated unit test if cleaner), assert `invalidate()`'s key-prefix match cannot cross a tenant boundary via string-prefix collision — e.g. tenant id `"acme"` and tenant id `"acme-2"` each have cached entries; invalidating `"acme"` must not affect `"acme-2"`'s entries (data-model.md's trailing-`|`-separator invariant).

### Implementation for User Story 3

- [ ] T021 [US3] Verify T006's `invalidate()` implementation already satisfies T019-T020 with no further code change — the prefix-match design was built tenant-scoped from the start (research.md R2), so this is a verification pass: run T019-T020 and confirm they pass with zero additional edits to `tenant-credential-resolver.ts`.

**Checkpoint**: All three user stories are independently functional. The core feature is complete.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Failure-isolation coverage, docstring correction, and full regression pass.

- [ ] T022 [P] Add a test (in `apps/core-api/src/integrations/integrations.service.spec.ts` — create if it does not already exist) that injects a stub `CredentialCacheInvalidator` whose `invalidate()` throws, calls `configure()` and separately `removeConnection()`, and asserts both still return their normal success response with the thrown error logged (not swallowed silently) — FR-006/SC-005.
- [ ] T023 [P] Correct the docstring near `IntegrationsController.removeConnection` (`apps/core-api/src/integrations/integrations.controller.ts`, location confirmed by T004) so its "fail closed afterwards" claim is now true, or — if any gap remains pending sibling story #309's multi-replica work — states that gap explicitly rather than continuing to overclaim (FR-010).
- [ ] T024 [P] Review `apps/core-api/src/widget-data/widget-data.controller.spec.ts`'s existing test that manually calls `resolver.clearCache()` after `store.remove()` (research.md R6) — leave it passing as-is (it becomes redundant-but-harmless regression coverage); do not delete the manual call unless doing so is trivial and clearly still demonstrates the same behavior.
- [ ] T025 Run `apps/core-api/test/integration/integrations.integration-spec.ts` and the Testcontainers suite(s) identified in T012 in full (not just the new assertions) and confirm 100% pass with zero modifications to any pre-existing assertion (SC-004) — if any pre-existing assertion needed to change, that signals a regression T013/T017 must not have introduced.
- [ ] T026 Confirm no module import cycle was introduced: run the project's build/typecheck (`pnpm nx run core-api:build` or equivalent) and confirm it succeeds — NestJS's own module resolution is what enforces FR-008, not a comment (per the spec's own explicit "the build enforces this rather than a comment" requirement).
- [ ] T027 Walk `quickstart.md`'s manual verification steps 2-7 against a local `dev:up` stack (or confirm each step's assertion is already covered by an automated test from T010-T022, and note which) to make sure the manual and automated coverage agree.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup (T001-T004 confirm the exact insertion points T005-T009 need). BLOCKS all user stories.
- **User Story 1 (Phase 3)**: Depends on Foundational. No dependency on US2/US3.
- **User Story 2 (Phase 4)**: Depends on Foundational. Independent of US1 (different call site — `configure()` vs `removeConnection()`), though both reuse the same T006 resolver method.
- **User Story 3 (Phase 5)**: Depends on Foundational and on T006's `invalidate()` existing (T021 is a verification pass, not new code) — sequenced last because it verifies a property of the SAME method US1/US2 already exercise, not because it needs either story's own call-site wiring.
- **Polish (Phase 6)**: Depends on all three user stories being complete.

### Within Each User Story

- Tests (T010-T012, T015-T016, T019-T020) should be written and failing before their story's implementation task.
- US3 is verification-only against T006's already-tenant-scoped design (research.md R2 built tenant scoping in from the start, not as an afterthought) — there is deliberately no second edit to `tenant-credential-resolver.ts` in Phase 5 unless a test fails and reveals a real gap.

### Parallel Opportunities

- T001-T004 (Setup) can all run in parallel — independent read-only investigations.
- T005 and T006 (Foundational) can run in parallel (different new files); T007 depends on both; T008 depends on T007; T009 depends on T005. T008/T009 can run in parallel with each other once their respective dependencies land.
- T010-T012 (US1 tests), T015-T016 (US2 tests), and T019-T020 (US3 tests) can all be written in parallel with each other, since all three only need Phase 2 (Foundational) to compile against — only the implementation tasks (T013, T017) and the verification tasks (T014, T018, T021) are sequenced after their own story's tests.
- T022-T024 (Polish) can run in parallel; T025-T027 are sequential regression/build/manual passes best run after T022-T024 land.

---

## Parallel Example: User Story 1

```bash
# Launch all three tests for User Story 1 together:
Task: "Immediate refusal after removal in tenant-plugin-registry.spec.ts"
Task: "Both named/unnamed cache-key forms cleared in tenant-plugin-registry.spec.ts"
Task: "Capability listing drops the removed connection immediately in signals-multi-connection.integration-spec.ts"
Task: "Connection listing drops the removed connection immediately in signals-multi-connection.integration-spec.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational).
2. Complete Phase 3 (User Story 1) — T010-T014.
3. **STOP and VALIDATE**: a revoked connection now stops being usable immediately — the exact
   security-relevant defect the story exists to close (SC-001).
4. Phases 4 and 5 complete the picture (the save-side symmetry, and the tenant-isolation proof) on
   top of an already-useful MVP.

### Incremental Delivery

1. Setup + Foundational → the port, the resolver method, and the DI wiring exist.
2. User Story 1 → revocation is immediate → independently demonstrable (MVP).
3. User Story 2 → configure/rotation is immediate → still independently demonstrable on top of US1.
4. User Story 3 → tenant isolation of the fix itself is proven, not assumed → completes the feature.
5. Polish → failure-isolation coverage, docstring truth, full regression + build-enforced cycle check.

---

## Notes

- [P] tasks touch different files or independent test cases with no shared mutable state.
- T006 (the resolver's `invalidate()` method) is the one piece of new logic every user story's
  tests exercise — Phases 3-5 are otherwise almost entirely test coverage tracing every FR/SC/
  Acceptance-Scenario back to an explicit assertion, per Constitution Principle VII.
- No task in this list touches `apps/web` (no response shape changes) or adds a migration (zero
  schema change, per data-model.md).
- Commit after each phase checkpoint, consistent with this repository's per-phase auto-commit git
  extension.
