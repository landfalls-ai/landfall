# Tasks: Context-Confidence Fabric (Admission-Gated Shared Context)

**Feature**: `034-context-confidence-fabric` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

## Format: `[ID] [P?] [Story] Description`

- **[P]** = parallelizable (different files, no dependency on an incomplete task)
- **[Story]** = US1 (stage & earn admission) / US2 (the boundary holds) / US3 (explainability) / US4 (per-kind policy) / US5 (staleness & close-out)
- **Tests are requested** (Principle VII, and the SC-001/SC-005/SC-008 evidence *is* the test suite): pure-lib gate tests plus a Testcontainers integration test covering per-viewer context assembly.

## Path Conventions

- Pure lib (**extended in place**, no new lib — research.md D1): `libs/vetting/src/*`, tests `libs/vetting/test/*`
- Backend: `apps/core-api/src/vetting/*`; enforcement composed in `apps/core-api/src/diagnosis/*`
- Close-out section: `libs/scribe/src/*`
- Schema (US4 only): `libs/persistence/prisma/*`
- Web: `apps/web/src/*`
- Integration test: `apps/core-api/test/integration/*`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Rollout switch and the regression baseline that protects shipped feature 029.

- [X] T001 Add `ADMISSION_GATE_ENABLED` (boolean, **default `false`**, FR-037) to the typed config in `libs/config/src/` and document it in `.env.example` and `README.md`.
- [X] T002 [P] Capture the feature-029 regression baseline: run `pnpm nx test vetting` and record the currently-passing suite list in the PR description. **These tests must stay green and textually unmodified** through T004 — they are the proof that the quorum extraction changed no quarantine behavior (data-model.md invariant 17).
  - **BASELINE (before T004)**: 4 suites / **33 tests** passing — `vetting.spec.ts` (15), `summary.spec.ts` (5), `confidence.spec.ts` (5), `policy.spec.ts` (8).
  - **AFTER T004**: the same 4 suites / **33 tests** passing; `git diff libs/vetting/test/` **empty**; sha256 of all four spec files unchanged (`298c7394…` vetting, `9b0dc80c…` policy, `f4ca433b…` summary, `e81c8672…` confidence). No 029 test was edited.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared vocabulary, the single extracted quorum primitive, and the policy table. **No user story work can begin until this phase is complete.**

- [X] T003 Extend `libs/vetting/src/types.ts` with the 034 vocabulary: `ClaimClass`, `AdmissionState`, `EvidenceLevel`, `AdmissionTrigger`, `DemotionTrigger`, `Position`, `EngagementKind`, `Claim`, `Corroboration`, `VerificationRecord`, `Contribution`, `Shortfall`, `ClassBar`, `AdmissionPolicy`, `AdmissionOutcome`, `AdmissionDecision`, `ClaimsProjection`, `ConsideredNotAdmittedSection`, plus the builder inputs. Reuse the existing `ActorRef`/`ProvenanceRef`. **Include the doc comment stating that `EvidenceLevel` is an ordered lattice and is NOT the shipped `PathConfidence.score`, and that no 0..1 admission score exists** (research.md D3).
- [X] T004 Extract `libs/vetting/src/quorum.ts` (`tallyPositions`, `hasHumanIn`, `hasMemberIn`, `ActorTally`) **out of** the existing `libs/vetting/src/policy.ts` and `libs/vetting/src/vetting.ts`, and rewire `decideQuarantine` and `computeTally` to call it. Behavior must be identical — verify by re-running T002's baseline suites **unmodified**. This is the highest-risk task in the feature: it edits shipped safety code.
- [X] T005 Create `libs/vetting/src/kinds.ts`: `KIND_POLICIES` (per-kind constants for `incident` speed-biased/short freshness, `feature` deliberation-biased/no decay, `security` detection-biased; `network-op` and `change` as table entries), `PRODUCT_FLOOR`, `clampToFloor()`, and `tightenOnly()` per contracts/admission.md §1.
- [X] T006 Extend `libs/vetting/src/events.ts` with `CLAIM_EVENT_TYPES` (`claim.staged`/`corroborated`/`contested`/`verified`/`admitted`/`demoted`/`withdrawn`, `admission.policy.tightened`), the payload builders, and `isClaimEvent()`. Reuse the existing actor-flattening helper so every payload renders a name, never a raw id.
- [X] T007 Extend the barrel `libs/vetting/src/index.ts` with the new public surface per contracts/admission.md §1.

**Checkpoint**: Shared vocabulary and one quorum primitive exist; feature 029 still behaves identically.

---

## Phase 3: User Story 1 - Stage a claim and earn its admission (Priority: P1) 🎯 MVP

**Goal**: Claims are staged by default and admitted only by an explainable, replayable decision whose bar scales with claim class and which no agent quorum can satisfy alone.

**Independent Test**: Post a `causal` claim as an agent with only agent corroboration → stays `staged` with an actionable shortfall; add a platform verification plus one member corroboration → `admitted`, with a recorded evidence level and named contributions, reconstructable from the timeline alone.

### Tests for User Story 1 ⚠️ (write first, must fail)

- [X] T008 [P] [US1] `libs/vetting/test/quorum.spec.ts`: distinct-actor counting keyed by `voterKey`, author exclusion, `member`/`guest`/`agent` splits, net after contests — and that `decideQuarantine` fed the same inputs returns what it returned before the extraction.
- [X] T009 [P] [US1] `libs/vetting/test/admission.spec.ts`: **invariant 1** (no agent-only chain admits above `observation`, at any corroborator count; an agent-supplied "verified" flag never substitutes for a platform verification); **invariant 2** (human override both directions); invariant 8 (author's own corroboration counts for nothing); invariant 9 (one active position per actor — a flooder cannot admit); invariant 10 (contest subtracts and is named in the shortfall); invariant 11 (contradiction raises the bar by one and forces the member requirement); the tiered bars per class; every lattice rung; and that `shortfall` is always present with both `text` and a machine-checkable `missing` when `admit === false`.
- [X] T010 [P] [US1] `libs/vetting/test/kinds.spec.ts`: **invariant 12** — `clampToFloor` neutralizes `requireHumanInChain: false`, zero `causal`/`directive` corroborators, agent-only admission, and a disabled staging boundary, **including when a floor-violating policy is passed directly to `decideAdmission`** (defense in depth, FR-029); **invariant 13** — `tightenOnly` ignores loosening fields; and that adding a new kind requires only a `KIND_POLICIES` entry (FR-027/SC-010).
- [X] T011 [P] [US1] `libs/vetting/test/claims.spec.ts`: **invariant 5** (pure/total; identical replay; never throws on unknown or legacy events; decay reads the injected clock, never `Date.now()`); invariant 7 (empty timeline); invariant 15 (gate disabled → pass-through; enabling mid-engagement grandfathers with `trigger: 'grandfathered'`); invariant 16 (full attribution, no raw ids); and **invariant 6** (a `claim.admitted` on a `directive` produces no approval/dry-run/execution state).

### Implementation for User Story 1

- [X] T012 [US1] Implement `libs/vetting/src/admission.ts` — `decideAdmission(claim, evidence, policy, now)` per contracts/admission.md §1: floor-clamp first, then evaluate the class-tiered **conjunction of named conditions**, build `contributions[]` with a `why` for each signal, derive the lattice `level`, and always produce a `shortfall` when not admitting. Pure, total, no I/O.
- [X] T013 [US1] Implement `libs/vetting/src/claims.ts` — `projectClaims(events, opts)` → `{ claims, admittedSeqs, stagedSeqsByAuthorKey, staleSeqs, withdrawnCount, engagementOpen, gateEnabled }`, plus `isAdmitted()`. Fold mirrors the shipped `projectVetting`; never mutates or deletes a claim's originating event.
- [X] T014 [US1] Create `apps/core-api/src/vetting/admission.service.ts` — `stage()` / `position()` / `withdraw()` / `override()`: validate the target, resolve the `ActorRef` **server-side** (never trusting a client-supplied name or kind), enforce one-active-position-per-actor and `@nestjs/throttler` rate limits (FR-021), append the event, then recompute `projectClaims(timeline)` and append the derived `claim.admitted` when the bar crosses — so admission is itself an auditable event, mirroring how the shipped `vetting.service.ts` appends `context.quarantined`. Apply the conservative class inference when `claimClass` is absent (research.md D11).
- [X] T015 [US1] Create `apps/core-api/src/vetting/admission.controller.ts` — `POST …/claims`, `POST …/claims/:seq/position`, `POST …/claims/:seq/withdraw` (author only), `POST …/claims/:seq/override` (human only), `GET …/claims`. Engagement-scoped, tenant-isolated, authorization-checked, **default-deny**, throttled.
- [X] T016 [US1] Create `apps/core-api/src/vetting/verification.service.ts` + `POST …/claims/:seq/verify` — re-resolve the claim's data descriptor through the existing credential-proxied `DataProxy`/`SignalsDataProxy` path and append `claim.verified { outcome, descriptorRef, detail }` attributed to the **verification service**, never to the asserting agent (research.md D6). A `failed` outcome must record a negative contribution.
- [X] T017 [US1] Register the new service/controller in `apps/core-api/src/vetting/vetting.module.ts` and thread `ADMISSION_GATE_ENABLED` plus the effective per-kind policy through from `AppConfigService`.

**Checkpoint**: A claim stages, accrues evidence, and is admitted only by a floor-clamped, explainable, replayable decision that no agent quorum can satisfy alone.

---

## Phase 4: User Story 2 - The staging boundary actually holds (Priority: P1)

**Goal**: Staged claims reach 0% of the main feed and 0% of every agent context except the author's own agent's — and admitted claims still arrive as untrusted data.

**Independent Test**: Stage a claim as participant A, then inspect the exact context assembled for (a) participant B's agent, (b) the shared investigator agent, (c) A's own agent. Assert absent, absent, present-and-tagged. Then admit and assert present for all three on the next turn.

### Tests for User Story 2 ⚠️

- [X] T018 [P] [US2] Extend `apps/core-api/src/vetting/context-filter.spec.ts`: `admittedOnly` drops staged claims for a non-owner viewer and for the ownerless shared investigator, retains and tags the owner's own staged claims, keeps every admitted claim, and is a pass-through when the gate is disabled; and that `admittedOnly(excludeQuarantined(tl), viewer)` leaves a quarantined claim excluded **regardless of admission state** (FR-019).
- [X] T019 [P] [US2] Create `apps/core-api/test/integration/admission.integration-spec.ts` (Testcontainers): stage → assemble context for **three viewer classes** → corroborate → verify → admit → next-turn inclusion → quarantine an admitted claim (029 path still works) → close. This is the SC-001 gate.

### Implementation for User Story 2

- [X] T020 [US2] Extend `apps/core-api/src/vetting/context-filter.ts` with `admittedOnly(timeline, viewer, opts)` and the `ViewerRef` type per contracts/admission.md §2 — **in the same file** as the shipped `excludeQuarantined`, so the safety property keeps exactly one chokepoint. Resolve viewer ownership from the `humanActorId`/`agentInstanceId` actor model (an ownerless viewer is the shared investigator and gets admitted context only); tag retained staged rows `staged: true`; and honor the effective `gateEnabled` (product `ADMISSION_GATE_ENABLED` AND the per-tenant flag) as a pass-through.
- [X] T021 [US2] In `apps/core-api/src/diagnosis/diagnosis.service.ts` `ports.room.updates`, compose `admittedOnly(...)` with the existing `excludeQuarantined(...)` (quarantine first) and pass the turn's viewer. The compact row shape must carry `staged` only as a neutral marker.
- [X] T022 [P] [US2] In `apps/core-api/src/diagnosis/chat-reaction.service.ts` `react()`, apply the same composition with the same viewer resolution.
- [X] T023 [US2] Enforce FR-018 at the agent tool boundary: an agent that wants a chat assertion, an artifact, or another participant's staged claim in the shared context must **stage its own claim** carrying that lower-confidence provenance. Update the `read_room_activity` tool description and validate on the stage path that an agent cannot assert admission by citation. `apps/core-api/src/diagnosis/diagnosis.service.ts`.
- [X] T024 [US2] Audit the assembled row shape for FR-017/invariant 3: assert (in T018) that no field renders `level`, `contributions`, or corroborator identity as authority, endorsement, or instruction — an admitted claim is framed for the agent exactly as any other context row. `apps/core-api/src/vetting/context-filter.ts`.
- [X] T025 [P] [US2] Web: exclude staged claims from the main feed, add the opt-in, clearly-labeled **staging area** with its pending-claim count, and re-project the `incident.event` stream so `claim.admitted` moves an item into the feed and `claim.demoted` returns it to staging, both within ~5s. `apps/web/src/…`

**Checkpoint**: The boundary is enforced at one chokepoint, composes with 029's quarantine, and admitted context is still untrusted data.

---

## Phase 5: User Story 3 - Explainable admission and an actionable shortfall (Priority: P2)

**Goal**: Every admitted claim answers "why is this here?"; every staged claim tells its author exactly what would get it in.

**Independent Test**: Open any admitted claim → evidence level, every contribution with its reason, named corroborators, class and required bar. Open any staged claim → one concrete shortfall sentence plus machine-checkable `missing`.

### Tests for User Story 3 ⚠️

- [X] T026 [P] [US3] `libs/vetting/test/explanation.spec.ts`: every admitted claim yields at least one contribution with a non-empty `why` and either a named corroborator or a recorded platform verification (SC-003); every non-admitted claim yields an actionable shortfall (SC-004); no element of an outcome is an unexplained aggregate (FR-026); every named participant is a `displayName`/`kind`, never a raw id (SC-012).

### Implementation for User Story 3

- [X] T027 [US3] Add `GET …/claims/:seq/explanation` returning the `AdmissionOutcome` (level, contributions, shortfall, requiredBar, trigger) to `apps/core-api/src/vetting/admission.controller.ts` — read-only, guarded, tenant-isolated.
- [X] T028 [P] [US3] Web: a "why is this here?" explanation panel on any admitted claim (level, contributions with reasons, named corroborators, class, required bar), the author-facing shortfall on staged claims rendered from `missing` as affordances rather than parsed prose, and the pending-count treatment that reads as a gate rather than lag (FR-025). `apps/web/src/…`

**Checkpoint**: No claim steers the room without being interrogable, and no rejection is silent.

---

## Phase 6: User Story 4 - Per-kind admission policy with an unbreakable floor (Priority: P2)

**Goal**: Bars are tunable per engagement kind and per tenant, and no configuration can cross the product floor.

**Independent Test**: Switch from incident defaults to feature-work defaults and confirm the same claim + evidence yields a different, correctly-explained outcome with no code change; then submit a floor-violating policy and confirm a rejection plus an audit entry.

### Tests for User Story 4 ⚠️

- [X] T029 [P] [US4] Extend `apps/core-api/test/integration/admission.integration-spec.ts`: `PATCH /orgs/:slug/admission-policy` with a floor-violating payload → **422**, an audit entry is written, and the effective decision is unchanged (SC-011); a valid override changes subsequent decisions; a non-admin caller is denied.

### Implementation for User Story 4

- [X] T030 [US4] Add the single additive nullable column `Organization.admissionPolicy Json?` to `libs/persistence/prisma/schema.prisma` and generate the migration, mirroring 031's `incidentCounter`. The per-tenant enablement flag lives **inside** that JSON (`{ enabled, kinds }`) so the feature adds exactly one column. This is the only schema change in the feature.
- [X] T031 [US4] Add `GET`/`PATCH /orgs/:slug/admission-policy` in a new `apps/core-api/src/vetting/admission-policy.controller.ts` — admin-gated via the existing RBAC guards, audited via the existing global audit interceptor, returning **422** on a `PRODUCT_FLOOR` violation with the rejection audited.
- [X] T032 [US4] Support the per-engagement `admission.policy.tightened` event in `libs/vetting/src/claims.ts` via `tightenOnly()` — stricter-only, loosening fields ignored (FR-030) — and expose the write on the admission controller.
- [X] T033 [P] [US4] Web: an org-settings surface for the gate toggle and per-kind bars that shows the floor as a hard limit rather than allowing a value the server will reject. `apps/web/src/…`

**Checkpoint**: Policy is data, tunable per kind and per tenant, and floor-bounded at both the write path and the decision.

---

## Phase 7: User Story 5 - Staleness and an honest close-out record (Priority: P3)

**Goal**: Admitted claims about a live system go stale visibly; non-admitted claims land in a segregated close-out appendix rather than vanishing.

**Independent Test**: Admit under a short freshness window, advance the clock, confirm the stale marker everywhere (and an explicit demotion event when the policy enables it). Close an engagement with staged, withdrawn, and admitted claims and confirm the appendix segregates all three correctly.

### Tests for User Story 5 ⚠️

- [X] T034 [P] [US5] `libs/vetting/test/decay-appendix.spec.ts`: **invariant 14** — decay marks `stale` by default and emits an explicit `claim.demoted { trigger: 'decay' }` only when `demoteOnStale` is set, never a silent removal; a stale claim is re-admittable on fresh evidence; **invariant 4** — `buildConsideredNotAdmitted` lists 100% of non-admitted claims with author/class/final level/final shortfall (SC-009), withdrawn claims as a **count only** (FR-034), and an explicit note when empty (FR-035).
- [X] T035 [P] [US5] Extend `libs/scribe/test/postmortem.spec.ts`: `buildPostmortem` includes `consideredNotAdmitted?` when claim events exist and carries the explicit empty note otherwise, mirroring the existing `wrongContext?` section test.

### Implementation for User Story 5

- [X] T036 [US5] Add decay to `libs/vetting/src/claims.ts`: compute `staleSeqs` from the injected clock and `policy.freshnessMs`, and project the explicit `claim.demoted { trigger: 'decay' }` transition when `policy.demoteOnStale` is set. Never derive state from `Date.now()` internally (invariant 5).
- [X] T037 [US5] Implement `libs/vetting/src/appendix.ts` — `buildConsideredNotAdmitted(projection)` per contracts/admission.md §1.
- [X] T038 [US5] Extend `libs/scribe/src/types.ts` with `ConsideredNotAdmittedSection` + the optional `consideredNotAdmitted?` field on `PostmortemDraft` (mirroring `wrongContext?`), and fold the claim event types inside `buildPostmortem`'s existing switch in `libs/scribe/src/postmortem.ts`. No signature change. Ensure the section is **never** included in any agent-context assembly (FR-036).
- [X] T039 [P] [US5] Web: render the stale marker with the evidence age on admitted claims, and the segregated "considered, not admitted" appendix in the Postmortem panel — visually distinct from findings so it can never be read as an accepted claim. `apps/web/src/…`

**Checkpoint**: Admitted ≠ admitted forever, and nothing staged is silently lost.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T040 [P] Verify the rollout property (SC-014): with `ADMISSION_GATE_ENABLED=false`, diff observable behavior against the pre-feature baseline (expect none); enable mid-incident and confirm zero already-shared claims disappear and each shows `trigger: 'grandfathered'`.
- [X] T041 [P] Docs: describe the admission gate, the staging boundary, the two enforcement boundaries, and the composition with feature 029 in `EDGE_AGENT_INTEGRATION.md` and the README; state explicitly that persona lenses and the `Engagement` root aggregate are deferred to a follow-on feature.
- [X] T042 Run the full gate: `pnpm nx test vetting` (**including feature 029's unmodified suites**), `pnpm nx test scribe`, `pnpm nx run core-api:test:integration -t admission`, `pnpm lint`, `pnpm typecheck`; then walk `quickstart.md` end-to-end including the adversarial test.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001–T002)** → **Foundational (T003–T007)** → **US1 (T008–T017)** → **US2 (T018–T025)** → **US3 (T026–T028)** / **US4 (T029–T033)** / **US5 (T034–T039)** → **Polish (T040–T042)**.
- Foundational blocks everything: T004's quorum extraction and T005's policy table are inputs to every decision path.

### User Story Dependencies

- **US1 (P1)** is the MVP and independently testable — the decision, its explanation, and the event trail exist without any enforcement.
- **US2 (P1)** depends on US1's `projectClaims`/`admittedSeqs` and is where the feature earns its keep. **US1 + US2 together deliver the stated goal** and are shippable alone.
- **US3 (P2)** depends on US1's `AdmissionOutcome` but not on US2.
- **US4 (P2)** depends on US1's `kinds.ts`; independent of US2/US3/US5.
- **US5 (P3)** depends on US1's projection; independent of US2/US3/US4.

### Within Each User Story

- Tests are written first and must fail before implementation.
- Pure lib before core-api service; service before controller; backend before the web surface.

### Parallel Opportunities

- T002 ∥ T001. All four US1 test files (T008–T011) are `[P]` among themselves; likewise T018 ∥ T019, and T026/T029/T034/T035.
- T022 ∥ T021 (different files, both depend on T020).
- Every web task (T025, T028, T033, T039) runs in parallel with its backend siblings once the corresponding read surface exists.
- US3, US4, and US5 can proceed in parallel by different developers once US1 is complete.

### Risk Notes

- **T004 is the highest-risk task in the feature** — it refactors shipped safety code (feature 029's quarantine quorum). Its acceptance criterion is that T002's baseline suites pass **unmodified**. If they cannot, stop and reconsider the extraction rather than editing the tests.
- **T020/T021/T022 carry the SC-001 safety property.** Any future context-assembly boundary added elsewhere in the codebase must call the same composition; T041's documentation task exists partly to make that discoverable.
- **T030 is the feature's only schema change.** It is additive and nullable; it lands with US4 and is not required for the US1 + US2 MVP.

## MVP Scope

**US1 + US2 (T001–T025)** deliver the brief's stated goal: a claim is staged by default, must earn admission through an explainable, replayable, floor-bounded decision that no agent quorum can satisfy alone, and cannot reach any other participant's agent context or the room feed until it does. US3 makes the gate usable, US4 makes it general, US5 makes it honest over time and at close.
