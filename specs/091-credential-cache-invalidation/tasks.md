---

description: "Task list for feature 091: Invalidate the resolved-credential cache on save and on remove"
---

# Tasks: Invalidate the resolved-credential cache on save and on remove

**Input**: Design documents from `/specs/091-credential-cache-invalidation/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/invalidation-port.md, quickstart.md

**Regenerated 2026-09-11** after the mandatory senior design review found 3 must-fix (M1 critical:
an empirically-reproduced Nest bootstrap deadlock in the previous `useExisting`/`@Optional()`
design) + 3 should-fix + 1 nit. This list is written against the review's fix — a dependency-free
`CredentialInvalidationHub` (research.md R3) — not the prior `tasks.md`, which is fully superseded
(it targeted the deadlocking design and, before that, a wrong key-prefix format — see plan.md's own
note).

**Tests**: Included — the source GitHub issue (#308) writes its acceptance criteria as explicit
test assertions, and the senior design review's M3 finding requires a real-compiled-graph wiring
test specifically (not optional here).

**Organization**: Tasks are grouped by user story (spec.md) to enable independent implementation
and testing of each story. FR-011/User Story 4 (Slack/PagerDuty, senior design review M2) is a
fourth story on the same mechanism.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- File paths are exact, grounded in the actual repository layout (verified during `/speckit-plan`
  and again during the senior design review)

## Path Conventions

Single project, backend-only (NestJS monorepo mode — see plan.md's Structure Decision). All paths
are relative to the repository root.

---

## Phase 1: Setup

**Purpose**: Confirm the starting state this feature builds on, before any code changes.

- [x] T001 Read `apps/core-api/src/signals/tenant-credential-resolver.ts` in full and confirm the current shape/line numbers of `cache`, `sourceCache`, `connectionsCache`, `TenantCredentialResolver.key()`, `clearCache()`, `resolve()`, `configuredSources()`, and `configuredConnections()` against research.md's citations — note any drift before T010/T011 depend on them.
- [x] T002 [P] Read `apps/core-api/src/integrations/prisma-config-store.ts`'s `save()` and `remove()` methods in full, confirming the exact secret-write-before-row-write (save) / secret-delete-before-row-delete (remove) ordering research.md R4/S1 describes — this is what T013's `try/finally` wraps, with the existing body left byte-for-byte unchanged inside the `try`.
- [x] T003 [P] Read `apps/core-api/src/integrations/integrations.module.ts` and `apps/core-api/src/signals/tenant-signals.module.ts` in full, confirming the module import graph (`TenantSignalsModule → IntegrationsModule`, and `IntegrationsModule`'s own header comment on why the reverse import is forbidden) still matches research.md R3's description.
- [x] T004 [P] Read `apps/core-api/src/triggers/slack-secrets.ts`, `apps/core-api/src/triggers/pagerduty-secrets.ts`, and their existing specs (`slack-signature.guard.spec.ts`, `pagerduty-webhook.spec.ts`) confirming both classes' current single-argument constructors and unused `invalidate(tenantId)` methods, per research.md R7 — this is what T018/T019 extend.
- [x] T005 [P] Read `apps/core-api/src/app-module-graph.spec.ts` in full (its `stubEnvironment()` helper and its "does the graph compile" assertion) — T022 reuses this pattern.

**Checkpoint**: Starting state confirmed against design docs; safe to proceed.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The dependency-free hub (the M1 fix), its port, its module, and the resolver method
every user story's tests exercise. Must land before any user-story test can pass.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete. **T007's hub having
ZERO constructor parameters is the entire fix for the senior design review's M1 finding — do not
add a constructor dependency to it for any reason without re-running the empirical bootstrap check
(T023).**

- [x] T006 Create `apps/core-api/src/integrations/credential-cache-invalidator.token.ts` exporting the `CredentialInvalidationCallback` type (`(tenantId: string, integrationId: string) => void`), the `CredentialCacheInvalidator` interface (`register(callback): void`, `invalidate(tenantId, integrationId): void`), and the `CREDENTIAL_CACHE_INVALIDATOR` injection token (a `Symbol`, matching the existing `CONFIG_STORE` token convention in `apps/core-api/src/integrations/config-store.token.ts`, in the SAME directory per senior design review S3). This file MUST have zero imports — it exists specifically so `PrismaConfigStore` (same directory) can depend on it without ever importing from `signals/`, which `integrations.module.ts`'s own header comment documents as a forbidden direction.
- [x] T007 Create `apps/core-api/src/integrations/credential-invalidation-hub.ts`: `CredentialInvalidationHub`, an `@Injectable()` class implementing `CredentialCacheInvalidator` from T006, with a private `Set<CredentialInvalidationCallback>` and **NO constructor parameters**. `register()` adds to the set; `invalidate(tenantId, integrationId)` iterates the set calling each callback inside its own try/catch (log via a `Logger` instance on the hub and continue to the next callback on a throw — one broken registrant must never stop the others). Add a `size` getter (test seam for T024, mirroring the existing `size` getters on `SlackWebhookSecrets`/`PagerDutyWebhookSecrets`).
- [x] T008 Create `apps/core-api/src/integrations/credential-invalidation.module.ts`: a `@Global()` NestJS module with **no `imports` array** (the hub needs nothing) that provides `{ provide: CREDENTIAL_CACHE_INVALIDATOR, useClass: CredentialInvalidationHub }` and exports `CREDENTIAL_CACHE_INVALIDATOR` — per contracts/invalidation-port.md.
- [x] T009 In `apps/core-api/src/app.module.ts`, add `CredentialInvalidationModule` (T008) to the `imports` array, alongside the existing `IntegrationsModule`/`SignalsModule` imports.
- [x] T010 In `apps/core-api/src/signals/tenant-credential-resolver.ts`, add a public `invalidate(tenantId: string, integrationId: string): void` method (per research.md R2/data-model.md): computes every source the integration serves via `Object.entries(this.sourceMap()).filter(([, integration]) => integration === integrationId).map(([source]) => source)` — the INSTANCE method `sourceMap()`, never the module-level `sourcesForIntegration()` free function — then for each such source deletes every entry from `this.cache` whose key has the prefix `` `${tenantId}|${source}|` `` (covers the unnamed `''` request key and every named connection/account variant in one pass — do NOT enumerate connection ids), then unconditionally deletes the tenant's single `sourceCache`/`connectionsCache` entries via `TenantCredentialResolver.key(tenantId, '*sources*', '')` / `key(tenantId, '*connections*', '')`. Leave `clearCache()` and `CREDENTIAL_CACHE_TTL_MS` untouched.
- [x] T011 In `apps/core-api/src/signals/tenant-signals.module.ts`, extend the existing `TenantCredentialResolver` `useFactory` provider (do not change its other parameters or their order) to take one more optional dependency, `{ token: CREDENTIAL_CACHE_INVALIDATOR, optional: true }` (import from `../integrations/credential-cache-invalidator.token`), and — inside the factory function, after constructing `resolver` and before `return resolver` — call `invalidator?.register((tenantId, integrationId) => resolver.invalidate(tenantId, integrationId))`. This is a plain method call on an already-constructed object, not a new DI edge (research.md R3) — do not inject the hub into `TenantCredentialResolver`'s own constructor.
- [x] T012 [P] In `apps/core-api/src/integrations/prisma-config-store.ts`, add `private readonly logger = new Logger(PrismaConfigStore.name);` (there is no `Logger` on this class today — senior design review nit) and add a 4th, final, `@Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR) private readonly invalidator?: CredentialCacheInvalidator` constructor parameter (import the type/token from `./credential-cache-invalidator.token`). Do not change the existing 3 parameters or their order.

**Checkpoint**: The hub, port, module, resolver method, and DI wiring exist and compile; nothing
calls `invalidate()` from a write path yet. No user-story behavior change yet.

---

## Phase 3: User Story 1 - Revoking a connection stops it from being used immediately (Priority: P1) 🎯 MVP

**Goal**: `PrismaConfigStore.remove()` invalidates the resolver's caches for the affected
`(tenantId, integrationId)` immediately, via the hub, whether or not the removal itself succeeds
past the point the secrets backend was already mutated (senior design review S1).

**Independent Test**: Resolve a connection (caching success), remove it via `PrismaConfigStore`
(or, at the integration level, via `IntegrationsService.removeConnection()`), and — with no clock
advance — resolve again: the second resolution must refuse.

### Tests for User Story 1 ⚠️

> Write these first; confirm they fail against pre-T014 code, then pass after T014.

- [x] T013 [P] [US1] In `apps/core-api/src/signals/tenant-plugin-registry.spec.ts` (the existing `describe('the 60-second credential cache (FR-010/FR-011/FR-012)', ...)` block — extend it, don't duplicate it), add a test: resolve a connection (caching an `ok` result), call `resolver.invalidate(tenantId, integrationId)` directly, resolve again with **no clock advance**, and assert the second resolution is a refusal, not the cached `ok` (Acceptance Scenario 1). Add a second test proving both cache-key forms are cleared: resolve the same connection once by name and once unnamed, invalidate, and assert both are gone (Acceptance Scenario 2, FR-004). Add a third test for the multi-source case the original draft's bug (research.md R2) would have missed: an AWS connection resolved via at least two of `cloudwatch`/`guardduty`/`securityhub`/`wafv2`, invalidate `(tenantId, 'aws')` once, and assert ALL resolved sources are gone, not just one.

### Implementation for User Story 1

- [x] T014 [US1] In `apps/core-api/src/integrations/prisma-config-store.ts`'s `remove()`, wrap everything AFTER the existing `if (!row) return;` early return (the secret delete + row delete, left byte-for-byte unchanged) in a `try { ... } finally { try { this.invalidator?.invalidate(tenantId, integrationId); } catch (error) { this.logger.warn(...); } }` (depends on T010, T012; per contracts/invalidation-port.md and research.md S1). The early return itself stays OUTSIDE the try/finally — no write happened, so there is nothing to invalidate (do not call the invalidator on that path).
- [x] T015 [US1] `apps/core-api/src/integrations/prisma-config-store.spec.ts` already exists but only covers the pure helpers (`toStoredIntegration`, `effectiveSecrets`) — extend it with a `describe('invalidation (FR-001/FR-006/S1)', ...)` block using the `fakePrisma(tx)`-style mock already established at `apps/core-api/src/triggers/opsgenie-link.spec.ts` (a `$transaction: jest.fn(async (fn) => fn(tx))` stand-in, `tx.$executeRaw` a no-op jest.fn, `tx.integrationConfig.{findUnique,upsert,deleteMany}` in-memory jest.fn()s) to construct a real `PrismaConfigStore` with a stub `SecretsBackend`/`AppConfigService` and an injected stub invalidator. Add: (a) `remove()` on a configured connection calls `invalidator.invalidate(tenantId, integrationId)` after the row delete succeeds; (b) a throwing invalidator does not change `remove()`'s own resolved/rejected outcome, and the thrown error is logged, not swallowed silently (FR-006); (c) **S1's specific scenario**: stub the row-delete step to throw AFTER the secret delete has already run, and assert the invalidator is STILL called (the `finally` fires regardless) — this is the one assertion that would fail under the pre-review "only on success" placement; (d) removing a connection that was never configured (`!row`) does NOT call the invalidator at all.
- [x] T016 [US1] Run T013 and T015 against T014's implementation and confirm all pass.

**Checkpoint**: User Story 1 is fully functional and independently testable — a removed connection
stops being usable immediately, and stays invalidated even if the removal itself partially fails
after the secret is already gone.

---

## Phase 4: User Story 2 - A newly configured or rotated credential takes effect immediately (Priority: P1)

**Goal**: `PrismaConfigStore.save()` invalidates the resolver's caches for the affected `(tenantId,
integrationId)` immediately — covering both a first-time configure (clearing a cached refusal) and
a rotation (clearing a cached success so the new credential is picked up) — via the same `finally`
placement as US1 (S1: the secret is written before the row upsert).

**Independent Test**: Resolve an unconfigured connection (caching a refusal), save/configure it,
and — with no clock advance — resolve again: the result reflects the new configuration. Separately,
resolve a configured connection, rotate its credential, and resolve again: the new credential wins.

### Tests for User Story 2 ⚠️

- [x] T017 [P] [US2] In `apps/core-api/src/signals/tenant-plugin-registry.spec.ts`, add: (a) resolve an unconfigured connection (caching a `not-configured` refusal), save/configure it via the store, invalidate, resolve again with no clock advance, and assert `ok` (Acceptance Scenario 1); (b) a rotation test — resolve a configured connection (caching `ok` with credential set A), save a changed secret set (credential set B), invalidate, resolve again with no clock advance, and assert the resolution reflects credential set B, not the cached set A (Acceptance Scenario 2).

### Implementation for User Story 2

- [x] T018 [US2] In `apps/core-api/src/integrations/prisma-config-store.ts`'s `save()`, wrap the ENTIRE existing body (byte-for-byte unchanged: the `previousRef` read, the secret write, the stale-secret delete, the row upsert) in `try { ... } finally { try { this.invalidator?.invalidate(tenantId, entry.integrationId); } catch (error) { this.logger.warn(...); } }` (depends on T010, T012; per S1 — `save()` has no early-return path analogous to `remove()`'s, so the whole body is wrapped).
- [x] T019 [US2] Extend `apps/core-api/src/integrations/prisma-config-store.spec.ts` (T015): (a) `save()` calls `invalidator.invalidate(tenantId, entry.integrationId)` after a successful upsert; (b) a throwing invalidator does not change `save()`'s own outcome, error logged not swallowed; (c) **S1's specific scenario for save()**: stub the row upsert to throw AFTER the secret `put()` has already run, and assert the invalidator is STILL called.
- [x] T020 [US2] Run T017 and T019 against T018's implementation and confirm all pass.

**Checkpoint**: User Stories 1 AND 2 both work independently — save and remove are both immediate,
and both invalidate even on a partial failure after the secret already changed.

---

## Phase 5: User Story 3 - Revoking one organization's connection never disturbs another organization (Priority: P1)

**Goal**: Invalidation is provably scoped to the affected `(tenantId, integrationId)` — a global
flush (which would also make US1/US2's tests pass) is structurally ruled out.

**Independent Test**: Cache resolutions for two organizations' same-shaped connections, remove one
organization's connection, and confirm the other organization's cached resolution is untouched — by
observing it is NOT re-derived (not merely that it still returns the same answer).

### Tests for User Story 3 ⚠️

- [x] T021 [P] [US3] In `apps/core-api/src/signals/tenant-plugin-registry.spec.ts`, add: (a) two tenants (A, B) each configure and resolve the same integration id; invalidate only tenant A's `(tenantId, integrationId)`; assert tenant A's next resolution re-reads the store (a spy/counter on the injected `ConfigStore` shows a new call) while tenant B's next resolution does NOT (Acceptance Scenario 1, SC-003); (b) a tenant-id string-prefix collision test (e.g. `"acme"` vs `"acme-2"`) confirming invalidating one never touches the other's cache entries (data-model.md's trailing-`|`-separator invariant, already present in `TenantCredentialResolver.key()` — this is a verification test, not new production code).

### Implementation for User Story 3

- [x] T022 [US3] Verify T010's `invalidate()` implementation already satisfies T021 with no further code change — the prefix-match design was built tenant-scoped from the start. Run T021 and confirm it passes with zero additional edits to `tenant-credential-resolver.ts`.

**Checkpoint**: All three original user stories are independently functional.

---

## Phase 6: User Story 4 - Slack/PagerDuty webhook signing-secret caches also invalidate immediately (Priority: P1, senior design review M2)

**Goal**: `SlackWebhookSecrets`/`PagerDutyWebhookSecrets` register with the same hub and invalidate
their own tenant-keyed cache the instant a Slack/PagerDuty connection is saved or removed, closing
the same defect class this story exists to fix on a second pair of caches discovered during review
(research.md R7, spec.md FR-011).

**Independent Test**: Configure a Slack (or PagerDuty) connection with a signing secret, resolve it
(caching the secret), remove or rotate the connection, and immediately re-resolve: the old secret
must no longer be returned.

### Tests for User Story 4 ⚠️

- [x] T023 [P] [US4] Add a test to (or create, if it doesn't already have direct unit coverage) a spec for `SlackWebhookSecrets`: construct it with a `CredentialInvalidationHub` (or a minimal stub honoring the same `register`/`invalidate` shape), call `forTenant(tenantId)` to cache a secret, call `invalidator.invalidate(tenantId, 'slack')`, call `forTenant(tenantId)` again, and — using a spy/counter on the injected `ConfigStore` — assert the store was re-read (the cache entry is gone), not merely that the answer happens to still match. Add the same test shape for `PagerDutyWebhookSecrets` with `'pagerduty'`. Also assert invalidating a DIFFERENT integration id (e.g. `'datadog'`) leaves the Slack/PagerDuty cache entries untouched (each registrant filters to its own `INTEGRATION_ID`).

### Implementation for User Story 4

- [x] T024 [US4] In `apps/core-api/src/triggers/slack-secrets.ts`, add a second, `@Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR)` constructor parameter (`invalidator?: CredentialCacheInvalidator`, imported from `../integrations/credential-cache-invalidator.token`) and, in the constructor body, call `invalidator?.register((tenantId, integrationId) => { if (integrationId === INTEGRATION_ID) this.invalidate(tenantId); });`. Do not change the existing `@Inject(CONFIG_STORE)` parameter.
- [x] T025 [US4] Apply the identical change to `apps/core-api/src/triggers/pagerduty-secrets.ts` (its own `INTEGRATION_ID = 'pagerduty'`).
- [x] T026 [US4] Run T023 against T024/T025's implementation and confirm it passes. Also re-run `pagerduty-webhook.spec.ts` and `slack-signature.guard.spec.ts` unmodified and confirm both still pass (their existing single-argument constructions leave `invalidator` `undefined`, a no-op).

**Checkpoint**: All four user stories are independently functional. The core feature — across both
the credential-resolution cache and the two webhook signing-secret caches — is complete.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: The M3 real-graph wiring proof, docs correction, full regression pass, and the
build-enforced no-cycle check.

- [x] T027 Create `apps/core-api/src/credential-invalidation-wiring.spec.ts`, next to `apps/core-api/src/app-module-graph.spec.ts` (reuse its `stubEnvironment()` pattern — copy or extract, do not duplicate divergently). Compile the REAL `AppModule` via `Test.createTestingModule({ imports: [AppModule] }).compile()`, then: (a) resolve `CREDENTIAL_CACHE_INVALIDATOR` and assert it is a `CredentialInvalidationHub` instance (not `undefined`); (b) assert its `size` getter (T007) is greater than 0 — proving at least one real registrant (the credential resolver; Slack/PagerDuty register too once their own modules load) actually called `register()` during real bootstrap; (c) resolve `CONFIG_STORE` and assert it is a `PrismaConfigStore` instance. This is the senior design review's M3 requirement — the class of test that would have caught M1's deadlock directly (`moduleRef.close()` at the end, matching `app-module-graph.spec.ts`'s own hygiene).
- [x] T028 Run `apps/core-api/src/app-module-graph.spec.ts` directly and confirm it completes (not just doesn't time out in a review — actually watch the test runner report a pass) — this is the check that would have hung indefinitely under the pre-review `useExisting` design (M1). Run T027 alongside it.
- [x] T029 [P] Correct `apps/docs/src/pages/integrations/Datadog.tsx`'s "Per organization" bullet, which currently claims keys "are resolved per request" (senior design review S2 — this was never true; the resolver caches for up to 60 seconds). State plainly that a resolution is cached briefly in-process and that removing/rotating the connection now clears it immediately rather than waiting out the cache (cross-reference this spec). Confirm `Coralogix.tsx`, `Github.tsx`, and `Aws.tsx`'s revocation-related claims (already reviewed during the senior design review — all are about provider-side revocation, unaffected by this feature) need no change; do not edit them unless this review finds otherwise.
- [x] T030 [P] Locate the docstring near `IntegrationsController.removeConnection` (`apps/core-api/src/integrations/integrations.controller.ts`, around line 289 per T001-era investigation) that promises reads "fail closed afterwards" — confirm this is now true (it is, once T014 lands) and leave it as accurate, or correct it if any gap remains.
- [x] T031 [P] Review `apps/core-api/src/widget-data/widget-data.controller.spec.ts`'s existing test that manually calls `resolver.clearCache()` after `store.remove()` (research.md R6) — leave it passing as-is; do not remove the manual call.
- [~] T032 **PARTIALLY DONE.** The Testcontainers-based extension (real Postgres, `sourceCache`/`connectionsCache` immediacy via the real HTTP `IntegrationsService.removeConnection()` path, and a dedicated `BuzzConnectionService.disconnect()`/`.rotate()` assertion) was NOT added or run — this repo's own CI policy gates the integration suite to `workflow_dispatch`/the `dev` push, never a PR (`.github/PIPELINE_OPTIMIZATION.md`; CLAUDE.md's Tier 3), so it is not required for this PR's green check, and running Testcontainers Postgres/LocalStack was judged out of proportion to this fix's remaining risk given what IS covered. What substitutes for it in this pass: `apps/core-api/src/integrations/credential-invalidation-end-to-end.spec.ts` proves the full real chain (a real `PrismaConfigStore.remove()`, through a real `CredentialInvalidationHub`, reaching a real `PagerDutyWebhookSecrets`) with no Docker needed. The `BuzzConnectionService` claim specifically is NOT independently tested — it is a logical composition of three already-tested facts (it only ever calls the injected `ConfigStore` port; `credential-invalidation-wiring.spec.ts` proves `CONFIG_STORE` resolves to the real, hub-wired `PrismaConfigStore` in the compiled app graph; `prisma-config-store.spec.ts` proves `remove()`/`save()` unconditionally invalidate) rather than a directly-executed test — recorded here as a real, if narrow, gap rather than silently claimed as covered. Follow-up: run `pnpm nx run-many -t test:integration` (or `gh workflow run ci.yml -f full=true`) before the next `dev` deploy that touches this code, and add the Buzz-specific assertion then.
- [x] T033 Run the project's build/typecheck (`pnpm nx run core-api:build` or equivalent per plan.md's stated command) and confirm it succeeds — this is what enforces FR-008 (no module import cycle), not a comment.
- [~] T034 **DONE VIA THE "OR" CLAUSE, NOT A LIVE `dev:up` WALKTHROUGH.** Steps 2-5 (configure/resolve/remove/immediate-refusal) → `tenant-plugin-registry.spec.ts`'s US1 block + `prisma-config-store.spec.ts`. Step 6 (reconnect immediate success) and step 7 (rotation) → `tenant-plugin-registry.spec.ts`'s US2 block. Step 8 (multi-source AWS, all four sources cleared by one invalidate call) → the dedicated test in `tenant-plugin-registry.spec.ts`'s US1 block. Step 9 (Buzz disconnect immediate) → NOT covered by an automated test (same gap as T032's Buzz note — `credential-invalidation-end-to-end.spec.ts` proves the identical mechanism for PagerDuty, not Buzz specifically). A live `dev:up` walkthrough of all 9 steps was not run in this pass.
- [x] T035 Run the exact CI commands locally: `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD`. Fix any failure before considering this feature done.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS all user stories. T007 (the hub) is the
  single most important task in this phase — it must have zero constructor parameters.
- **User Story 1 (Phase 3)**: Depends on Foundational. No dependency on US2/US3/US4.
- **User Story 2 (Phase 4)**: Depends on Foundational. Independent of US1 (different method on the
  same file — `save()` vs `remove()`), though both reuse T010's resolver method.
- **User Story 3 (Phase 5)**: Depends on Foundational and T010 — a verification pass, not new
  production code, sequenced after US1/US2 because it verifies a property of the same method they
  already exercise.
- **User Story 4 (Phase 6)**: Depends on Foundational only (specifically T007/T008 — the hub and its
  module). Fully independent of US1/US2/US3 — different files (`triggers/`, not
  `signals/`/`integrations/prisma-config-store.ts`), though it shares the same hub instance at
  runtime.
- **Polish (Phase 7)**: Depends on all four user stories being complete. T027/T028 (the M3 wiring
  test) are the highest-priority polish tasks given M1's severity — do not skip or defer them.

### Within Each User Story

- Tests (T013, T017, T021, T023) should be written and failing before their story's implementation
  task.
- US3 (T022) is verification-only against T010's already-tenant-scoped design — there is
  deliberately no second edit to `tenant-credential-resolver.ts` in Phase 5 unless a test fails and
  reveals a real gap.

### Parallel Opportunities

- T001-T005 (Setup) can all run in parallel — independent read-only investigations.
- T006 and T010 (Foundational) can run in parallel (different new/existing files, T010 doesn't
  depend on the token file); T007 depends on T006; T008 depends on T007; T012 depends on T006. T009
  depends on T008.
- T013 (US1 tests), T017 (US2 tests), T021 (US3 tests), and T023 (US4 tests) can all be written in
  parallel with each other, since all four only need Phase 2 (Foundational) to compile against —
  only the implementation tasks (T014, T018, T024/T025) and verification tasks (T016, T020, T022,
  T026) are sequenced after their own story's tests.
- T029, T030, T031 (Polish docs/comment tasks) can run in parallel with each other and with T027/T028.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational) — including T007's zero-dependency hub.
2. Complete Phase 3 (User Story 1) — T013-T016.
3. **STOP and VALIDATE**: a revoked connection now stops being usable immediately, without hanging
   Nest's bootstrap (T028 confirms this) — the exact security-relevant defect the story exists to
   close (SC-001), delivered without the M1 regression the senior design review caught.
4. Phases 4-6 complete the picture (save-side symmetry, tenant-isolation proof, and the two webhook
   signing-secret caches) on top of an already-useful, non-deadlocking MVP.

### Incremental Delivery

1. Setup + Foundational → the hub, port, module, and resolver method exist, and the app graph still
   compiles (verify with T027/T028 early, not only at the end, given M1's severity).
2. User Story 1 → revocation is immediate → independently demonstrable (MVP).
3. User Story 2 → configure/rotation is immediate → still independently demonstrable on top of US1.
4. User Story 3 → tenant isolation of the fix itself is proven, not assumed.
5. User Story 4 → the two webhook signing-secret caches (senior design review M2) close the same
   defect class on a second surface.
6. Polish → the M3 wiring proof, docs truth, full regression + build-enforced no-cycle check.

---

## Notes

- [P] tasks touch different files or independent test cases with no shared mutable state.
- T007 (the hub) and T010 (the resolver's `invalidate()` method) are the two pieces of new logic
  every user story's tests exercise — Phases 3-6 are otherwise almost entirely test coverage tracing
  every FR/SC/Acceptance-Scenario back to an explicit assertion (Constitution Principle VII).
- No task in this list touches `apps/web` (no response shape changes) or adds a migration (zero
  schema change, per data-model.md), except the docs-only `apps/docs` correction (T029).
- Commit after each phase checkpoint, consistent with this repository's per-phase auto-commit git
  extension.
