# Tasks: Classification-aware on-call routing

**Input**: Design documents from `/specs/640-classification-routing/` (spec.md, plan.md,
research.md — incl. R0, the post-senior-design-review corrections — data-model.md, contracts/,
quickstart.md)
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: Included. This codebase's own convention is test-backed delivery (constitution
Principle VII), and the M1 finding from the mandatory senior design review specifically requires a
real regression test proving the fix.

**Organization**: Phase 2 (Foundational) fixes the M1 defect in the shared `libs/oncall`
resolution primitives — a correctness fix to existing code, needed before User Story 2's routing
can be trusted, independent of either story's new surface area. Phase 3 is User Story 1 (#644,
config surface). Phase 4 is User Story 2 (#645, escalation routing) — it reads the mapping User
Story 1 writes, so while its own code touches disjoint files (parallel-safe), its *independent
test* per spec.md assumes a mapping already exists.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Record the pre-implementation baseline: run `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` from repo root and confirm it is green before any change in this feature (no code changes in this task)

---

## Phase 2: Foundational — M1 fix (blocks User Story 2's correctness)

**Purpose**: Fix the senior design review's critical M1 finding in the shared, pre-existing
escalation-resolution primitives (`libs/oncall`) — a mid-round chain switch (e.g. a category
confirmation) must restart level-numbering at the newly-selected chain's own level 1, never
inherit a different chain's attempted-level count. This is a correctness fix to code that predates
this feature; User Story 2 depends on it being correct, User Story 1 does not touch it.

**⚠️ CRITICAL**: Must be complete, and its regression test passing, before User Story 2 implementation.

- [X] T002 [P] Add `chainIdentity(chain: Pick<EscalationChain, 'source'|'providerId'|'policyRef'>): string` export, and an optional 3rd `chainId?: string` parameter to `attemptedEscalationLevels`, and an optional 4th `chainId?: string` parameter to `resolveNextEscalation` (forwarded to `attemptedEscalationLevels`, never derived automatically from `chain`) in `libs/oncall/src/escalation.ts` — omitted `chainId` MUST be byte-identical to today's behavior (research.md R0/M1)
- [X] T003 [P] Add an optional 5th `chainId?: string` parameter to `escalationIdempotencyKey` in `libs/oncall/src/paging.ts` — appends `:C{chainId}` only when supplied; omitted MUST produce the exact existing key format (research.md R0/M1)
- [X] T004 [P] Unit tests for `chainIdentity` + chain-scoped `attemptedEscalationLevels`/`resolveNextEscalation` in `libs/oncall/test/escalation.spec.ts`: two chains with the same level numbers but different `chainIdentity` never share an attempted-level count; omitted `chainId` reproduces every existing test unchanged; **the M1 regression scenario** — level 1 attempted on chain A (`provider-policy`/`orgDefault`/`PDEFAULT`), then `resolveNextEscalation` called with chain B (`provider-policy`/`orgDefault`/`PSEC001`) and `chainIdentity(chainB)` returns `next-level`/level 1 (not level 2, not `chain-exhausted`)
- [X] T005 [P] Unit tests for chain-scoped `escalationIdempotencyKey` in `libs/oncall/test/paging.spec.ts`: two different `chainId`s for the same (incident, responder, round, level) produce different keys; omitted `chainId` reproduces every existing assertion in this describe block unchanged

**Checkpoint**: `libs/oncall`'s pure resolution logic is fixed and proven; `buildEscalationChain`
itself is untouched (verify via `git diff libs/oncall/src/escalation.ts` showing no edit inside
that function).

---

## Phase 3: User Story 1 - An org configures a distinct escalation policy for a category of incident (Priority: P1)

**Goal**: An admin can add a `category → escalation policy` mapping from the existing PagerDuty
integration config surface, additive to the existing default policy, validated against a real
PagerDuty policy at save time (M3-fixed: from BOTH `configure` and `patchConfig`), with a
genuine-not-found-only rejection (S3).

**Independent Test**: As an org admin with PagerDuty connected, add a category-specific mapping
through both the `configure` and `patchConfig` routes, save, and confirm (a) the default policy is
unaffected, (b) an unresolvable policy id is rejected with a clear reason from EITHER route, (c) a
resolvable one is persisted and read back.

### Tests for User Story 1

- [X] T006 [P] [US1] Unit tests for `parseCategoryEscalationPolicies` in `libs/integrations/test/pagerduty-category-escalation.contract-spec.ts` (new file, matching this codebase's existing `pagerduty-*.contract-spec.ts` naming convention): valid multi-entry parse, malformed-entry skip (defensive/lenient), empty/absent input → `{}`, duplicate-category-in-one-string handling
- [X] T007 [P] [US1] Unit tests for `PagerDutyIntegrationAdapter.validateReferences` in the same file: rejects when a named policy id resolves 404 (genuine not-found); passes through (no rejection) on a transient/5xx/network failure (S3); passes through when `apiToken` is absent; passes with no entries at all; rejects listing every bad id when several are named
- [X] T008 [US1] Unit tests in `apps/core-api/src/integrations/integrations.service.spec.ts` (existing file) proving: `configureForTenant` calls `validateReferences` AFTER `checkUrlFields` (S4) and rejects the save on a `validateReferences` failure; `patchConfig` ALSO calls it (M3), against `{...existing.secrets, ...existing.nonSecrets, ...partial}` (proving a patch that adds only `categoryEscalationPolicies`, with no secret in `partial`, still gets checked using the stored token); an adapter with no `validateReferences` member is unaffected by either call site; **Acceptance Scenario 1.4 (spec.md)** — `patchConfig` with `categoryEscalationPolicies: ''` clears a previously-configured mapping and a subsequent read-back shows it absent, with the default policy field untouched

### Implementation for User Story 1

- [X] T009 [US1] Add optional `validateReferences?(config: IntegrationConfigValues, ctx: VerifyContext): Promise<string | undefined>` member to `IntegrationAdapter` in `libs/integrations/src/types.ts`
- [X] T010 [US1] In `libs/integrations/src/pagerduty-adapter.ts`: add the `categoryEscalationPolicies` field to `configSchema.fields` (text, optional, per contracts/category-escalation-routing-contract.md §1); export `parseCategoryEscalationPolicies(raw: unknown): Record<string,string>` (defensive/lenient parse — malformed entries skipped, never throws); attach a `status?: number` property to the `Error` thrown by `readEscalationPolicy` on a non-ok response (needed by T011, no change to the thrown message); implement `validateReferences` calling `this.readEscalationPolicy` once per named policy id, rejecting only on a caught error whose `status === 404`, passing through any other error, rejecting when a resolved policy has zero levels
- [X] T011 [US1] In `apps/core-api/src/integrations/integrations.service.ts`: call `adapter.validateReferences?.(config, {tenantId})` in `configureForTenant`, immediately after the existing `checkUrlFields` call (S4), throwing `BadRequestException` on a returned reason
- [X] T012 [US1] In the same file: call the same hook from `patchConfig`, immediately after its existing `checkUrlFields` call (S4), against `{ ...existing.secrets, ...existing.nonSecrets, ...partial }` (M3) — never just `merged`

**Checkpoint**: User Story 1 is independently functional — an admin can configure, validate, and
read back a category mapping; every other provider/field is unaffected (verify by running the
full existing `integrations.service.spec.ts` suite unchanged).

---

## Phase 4: User Story 2 - A security-classified incident's escalation pages the security team (Priority: P1)

**Goal**: A human-confirmed, category-mapped incident's next unanswered escalation level resolves
against that category's policy — including correctly on a mid-round category confirmation
(the M1 scenario) — and the resulting page states which policy/team it targeted and why.

**Independent Test**: With a category mapping configured (US1) and a valid standing escalation
approval granted, force a paging round to go unanswered on an incident confirmed as that category,
and confirm the resulting escalation page targets the mapped policy's responders (not the default
chain's), states the category/policy, and — the M1 case — that a category CONFIRMED MID-ROUND
(after one default-chain escalation already happened) still reaches the mapped policy's own level 1
on the next escalation, never skipping to level 2 or reporting `chain-exhausted`.

### Tests for User Story 2

- [X] T013 [P] [US2] Unit tests for `categoryEscalationPolicyId`: a focused `describe` block added to `apps/core-api/src/oncall/oncall-provider.conformance.spec.ts`'s existing NON-generic `describe('InMemoryOnCallProvider beyond the battery', ...)` section (this is custom coverage, not the shared conformance battery — `categoryEscalationPolicyId` is intentionally NOT added to the generic battery since not every provider need support it meaningfully) for `InMemoryOnCallProvider`; a new focused block for `PagerDutyOnCallProvider` (constructed directly with a fake `OnCallCapableAdapter` + resolver, same pattern `pagerduty-oncall-provider.ts`'s own header describes) in a new `apps/core-api/src/oncall/pagerduty-oncall-provider.spec.ts`. Both cover: no config/unseeded tenant → `undefined`; config/seed with no entry for the category → `undefined`; a mapped category → the policy id
- [X] T014 [P] [US2] Add a `categoryEscalationPolicyId` default (`jest.fn().mockResolvedValue(undefined)`) to `portWith()` in `apps/core-api/src/oncall/oncall-schedule.spec.ts` so every existing test in that file keeps compiling and passing unchanged
- [X] T015 [P] [US2] Unit tests for `OnCallService.resolveCategoryEscalationPolicy` in `apps/core-api/src/oncall/oncall-schedule.spec.ts` (or a new sibling spec if that file's fixture shape doesn't fit): returns `undefined` when the port has no mapping for the category; resolves `{policyRef, providerId, levels}` from a mapped policy via `readEscalationPolicy`, widened through `mapResponders`; returns `undefined` (never throws to caller) when the resolved policy has zero usable levels; propagates a genuine port failure as a throw (caller's job to catch)
- [X] T016 [P] [US2] Unit tests for `buildPagingNotification`'s `routedPolicy` rendering in `libs/oncall/test/paging.spec.ts`: renders the "Routed to..." line only when `routedPolicy.category` is present; omitted `routedPolicy` is byte-identical to today's body (FR-002/SC-006); gate is on `routedPolicy.category`, not `chainSource` alone (nit)
- [X] T017 [US2] New `apps/core-api/src/oncall/escalation-sweep.service.spec.ts`: unit-test `EscalationSweepService` with fully mocked `PrismaService`/`IncidentsService`/`OnCallService`/`EscalationConfigService`/`EscalationApprovalService` (same mocking style as `oncall-handoff-sweep.service.spec.ts`), covering: (a) an org with no category mapping behaves byte-identically to before this feature; (b) `resolveCategoryEscalationPolicy` is called only AFTER the outstanding-timeout gate passes, never before it (S1 — assert the mock's call count is 0 when `outstanding` is false); (c) category/categoryConfirmed are read from the parameters `sweepIncident`/`sweepTenant` thread in, not a separate `getState()` call (S2); (d) **the M1 regression test**, spelled out below
- [X] T018 [US2] **The M1 regression test** (in the same new spec file, T017): simulate a timeline where the default chain's level 1 has already been paged (one `oncall.escalation.paged` event, `chainSource:'org-fallback'` or a default `provider-policy`, `resolutionSeq` matching the active round) on an incident whose category becomes confirmed as `security` with a configured mapping resolving to a DIFFERENT chain (a distinct `policyRef`); run `sweepTenant`/`sweepIncident` again; assert the NEXT `oncall.escalation.paged` event this call produces targets the security chain's LEVEL 1 responder — not level 2, and no `oncall.escalation.exhausted` event is written
- [X] T019 [US2] Extend `apps/core-api/test/integration/oncall-escalation.integration-spec.ts` (Testcontainers) with the same end-to-end M1 scenario against a real Postgres timeline, per quickstart.md §7 — run manually via `pnpm nx run-many -t test:integration` (not part of the PR-gating `verify` pipeline; documented as such, not silently skipped)

### Implementation for User Story 2

- [X] T020 [P] [US2] Add `categoryEscalationPolicyId(category: string, ctx: OnCallProviderContext): Promise<string | undefined>` to the `OnCallProvider` interface in `libs/integrations/src/oncall-provider.ts`
- [X] T021 [P] [US2] Add `categoryEscalationPolicyId(category: string): Promise<string | undefined>` to `OnCallReadPort` and wire it in `bindOnCallReadPort` in `libs/integrations/src/capability-ports.ts`
- [X] T022 [P] [US2] Implement `categoryEscalationPolicyId` in `PagerDutyOnCallProvider` (`apps/core-api/src/oncall/pagerduty-oncall-provider.ts`) — resolve tenant config the same way `defaultEscalationPolicyIds` does, import `parseCategoryEscalationPolicies` from `@landfall/integrations` (do NOT redefine it), look up `category`
- [X] T023 [P] [US2] Add `categoryEscalationPolicies?: Record<string,string>` to `InMemoryOnCallSeed` and implement `categoryEscalationPolicyId` in `InMemoryOnCallProvider` (`apps/core-api/src/oncall/in-memory-oncall-provider.ts`), mirroring `defaultEscalationPolicyIds`'s own "never throw for unseeded" posture
- [X] T024 [US2] Add `PagingInput.routedPolicy?: { chainSource: EscalationChainSource; policyRef: string; category: string }` to `libs/oncall/src/types.ts`
- [X] T025 [US2] In `libs/oncall/src/paging.ts`'s `buildPagingNotification`: render the "Routed to..." line immediately after the incident-notice line, gated on `input.routedPolicy?.category` being present; `category` goes through `escapeUntrusted`
- [X] T026 [US2] Add `resolveCategoryEscalationPolicy(slug: string, category: string): Promise<{policyRef: string; providerId: string; levels: EscalationLevel[]} | undefined>` to `OnCallService` (`apps/core-api/src/oncall/oncall.service.ts`) per contracts/category-escalation-routing-contract.md §2 (never a `'pagerduty'` literal type)
- [X] T027 [US2] In `OnCallService.sendEscalationPage`: populate `routedPolicy` on the `buildPagingNotification` call when the page was resolved via a category-mapped policy (category threaded in from the caller), and compute the idempotency key via `escalationIdempotencyKey(..., chainId)` where `chainId` is `chainIdentity({source: args.chainSource, policyRef: args.policyRef, providerId: args.providerId})` **only when `args.chainSource === 'provider-policy'`** (never for `org-fallback` — research.md R0/M1 deploy-safety note)
- [X] T028 [US2] In `EscalationSweepService.sweepTenant`: extend the `tx.incident.findMany` `select` to `{ id: true, category: true, categoryConfirmed: true }` and pass both fields into `sweepIncident` (S2 — no new query)
- [X] T029 [US2] In `EscalationSweepService.sweepIncident`: accept `category`/`categoryConfirmed` as parameters; keep the existing outstanding-timeout computation using the org-fallback-only chain exactly as today (unchanged ordering/timing — research.md R0); AFTER the `if (!outstanding) return` gate (S1), when `categoryConfirmed && category`, call `this.oncall.resolveCategoryEscalationPolicy(slug, category).catch(() => undefined)` and — if resolved — rebuild the chain via `buildEscalationChain` with the category policy's `policyLevels`/`policyRef`/`providerId`; compute `chainId = chainIdentity(routedChain)` and pass it into `resolveNextEscalation(routedChain, roundEvents, resolution.lookupSeq, chainId)` (M1); also compare `chainSource`/`policyRef` (not just `resolutionSeq`) in the `chain-exhausted` dedupe check
- [X] T030 [US2] Update the calls to `this.oncall.sendEscalationPage(...)` in `sweepIncident` to pass through the incident's `category` so T027's `routedPolicy` population has it

**Checkpoint**: User Story 2 is independently functional and the M1 defect is proven fixed by
T018's unit regression test (and T019's integration extension).

---

## Phase 5: Polish & Cross-Cutting Concerns

- [X] T031 [P] Add a "Category-specific escalation policies" section to the existing PagerDuty docs-site setup guide (`apps/docs/src/pages/integrations/PagerDuty.tsx`) documenting the `categoryEscalationPolicies` field's format and fallback behavior (FR-013/S5)
- [X] T032 Run `quickstart.md`'s full validation sequence end to end
- [X] T033 Reproduce the exact CI gate locally: `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` from repo root and confirm it is green (this is the PR-gating command per `.github/workflows/ci.yml` — Testcontainers `integration` tests, including T019, are deliberately NOT part of this gate per the three-tier pipeline, and are run/reported separately)

---

## Dependencies & Execution Order

- **Setup (Phase 1)**: No dependencies.
- **Foundational (Phase 2)**: Depends on Setup. BLOCKS User Story 2 (the M1 fix must land and be
  proven before any category-routing behavior is trusted). Does NOT block User Story 1 (disjoint
  files: `libs/oncall/src/escalation.ts`/`paging.ts` vs. `libs/integrations`).
- **User Story 1 (Phase 3)**: Can start immediately after Setup — independent of Phase 2.
- **User Story 2 (Phase 4)**: Requires Phase 2 complete (T002-T005). Its own *independent test*
  (per spec.md) additionally assumes User Story 1's config surface exists (there is nothing to
  route to otherwise) — implementation-wise the two stories touch disjoint files and CAN be
  developed in parallel, but end-to-end verification of US2 needs US1 done.
- **Polish (Phase 5)**: Depends on Phases 3 and 4 both being complete.

### Parallel Opportunities

- T002/T003/T004/T005 (Phase 2) touch disjoint files/concerns and can run in parallel.
- T006/T007 (US1 tests) and T013/T014/T015/T016 (US2 tests) are parallel-safe within their phases.
- T020/T021/T022/T023 (US2 port + provider implementations) are parallel-safe (four different files).
- User Story 1 (Phase 3) and User Story 2 (Phase 4) can be staffed in parallel once Phase 2 is done,
  though US2's independent test wants US1's config surface present.

---

## Implementation Strategy

### MVP First

1. Phase 1 (Setup) → Phase 2 (Foundational M1 fix, proven by its own regression test) → Phase 3
   (User Story 1) — **stop here for a demonstrable, safe increment**: an org can configure a
   mapping with zero behavior change elsewhere.
2. Phase 4 (User Story 2) delivers the actual payoff — category-routed escalation pages.
3. Phase 5 (Polish) — docs + final CI verification.

### Critical path note

Because M1 is a correctness defect in code this epic's User Story 2 directly exercises (a
mid-round chain switch), Phase 2 is treated as a hard prerequisite to Phase 4, not merely a nice-to-
have ordering — implementing User Story 2 against the unfixed primitives would reproduce the exact
review-flagged bug.
