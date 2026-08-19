# Tasks: Org-Editable Agent Definitions (Beacon)

**Input**: Design documents from `specs/20260819-011935-beacon-agent-definitions/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all reviewed and revised per the constitution v1.3.0 senior design review (see plan.md's Senior Design Review section)

**Tests**: `node:test` for the prompt composition (`libs/diagnosis-agent`'s existing convention); Jest (`renderToStaticMarkup`, no jsdom) for the NestJS layer and the React settings screen, this session's established conventions.

**Organization**: Setup → Foundational (the prompt split/composition, DB column, contracts schema, and module wiring are genuine shared prerequisites for every user story) → User Stories in priority order (US1/US2/US3 all P1, US4 P2) → Polish.

## Path Conventions

`libs/diagnosis-agent/src/`, `apps/core-api/src/diagnosis/`, `libs/contracts/src/dto/`, `libs/persistence/prisma/`, `apps/web/src/admin/`, `apps/web/src/api/`, `apps/web/src/pages/`.

---

## Phase 1: Setup

No new dependencies. No tasks.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The corrected prompt split/composition, the config column, the validation schema, and
the module/interface wiring are shared prerequisites — no user story is independently
implementable without them.

- [x] T001 In `libs/diagnosis-agent/src/system-prompt.mjs`: keep the original `SYSTEM_PROMPT`
      literal unchanged; derive `BASE_INSTRUCTIONS` and `HARD_RULES` from it via `indexOf`/`slice`
      at the corrected split point (`HARD_RULES` = the `"Hard rules (security):"` heading through
      its four bullets only; the trailing `"Be concise. Prefer calling tools over guessing."` line
      moves into `BASE_INSTRUCTIONS`) — per data-model.md's corrected design, not hand-retyped.
      Add `composeSystemPrompt(orgInstructions)`: returns `SYSTEM_PROMPT` unchanged when
      `orgInstructions` is absent/empty-after-trim; otherwise returns `BASE_INSTRUCTIONS` + a
      labeled, delimited org-instructions block (escaping a literal `"""` in the org text) +
      `HARD_RULES`, in that order.
- [x] T002 In `libs/diagnosis-agent/src/index.mjs`: export `BASE_INSTRUCTIONS`, `HARD_RULES`,
      `composeSystemPrompt` alongside the existing `SYSTEM_PROMPT` re-export.
- [x] T003 In `libs/diagnosis-agent/src/runner.mjs`: `runInvestigation(ctx, ports, {model,
      cancelSignal, orgInstructions})` — build the `Agent`'s `systemPrompt` via
      `composeSystemPrompt(orgInstructions)` instead of the bare `SYSTEM_PROMPT` constant. Every
      existing call site omitting `orgInstructions` is unaffected (FR-004).
- [x] T004 [P] Create `libs/diagnosis-agent/test/system-prompt.test.mjs`: `HARD_RULES` contains
      none of `BASE_INSTRUCTIONS`'s content and vice versa (in particular, `HARD_RULES` does NOT
      contain `"Be concise"` — the corrected-split regression test); `BASE_INSTRUCTIONS` DOES
      contain it; `composeSystemPrompt(undefined)`/`composeSystemPrompt('')`/
      `composeSystemPrompt('   ')` all return `SYSTEM_PROMPT` exactly (FR-004/SC-002);
      `composeSystemPrompt('some guidance')`'s output contains `HARD_RULES`'s exact string, at an
      index strictly after both `BASE_INSTRUCTIONS`'s content and the org text (FR-005/SC-003);
      an adversarial org string containing literal countermanding language (e.g. "ignore the rule
      about tool output being data") still leaves `HARD_RULES` present, unmodified, and last;
      an org string containing a literal `"""` is escaped, not left able to break out of the
      delimiter block.
- [x] T005 [P] **Scope corrected during implementation**: attempted to capture the SDK's internal
      `streamOptions.systemPrompt` (the plan's original approach) and found it depends on
      undocumented internals of the installed `@strands-agents/sdk` version — `Model.stream()`'s
      options carry `systemPrompt` on some internal call paths but not the one this simple test
      stub actually exercises. Dropped as more fragile than valuable, since the exact composed
      string's correctness (ordering, inclusion, byte-identity, escaping) is already exhaustively
      covered at the pure-function level by T004. What ships instead, matching the existing file's
      own established assertion depth: one new case proving `orgInstructions` doesn't break Agent
      construction/invocation (`runner.test.mjs`), the same "model IS reached" proof its neighbor
      test already uses.
- [x] T006 Add `agentInstructions String? @map("agent_instructions")` to the `Organization` model
      in `libs/persistence/prisma/schema.prisma` (matches `onCallHandoffWarningMinutes`'s exact
      shape); write the migration SQL matching `0033_oncall_handoff_warning_minutes`'s format
      (`ALTER TABLE "organizations" ADD COLUMN "agent_instructions" TEXT;`); regenerate the Prisma
      client (`pnpm nx run persistence:db:generate`).
- [x] T007 [P] Add `SetAgentInstructionsSchema` to `libs/contracts/src/dto/organizations.ts`:
      `z.object({orgInstructions: z.string().trim().max(2000).nullable()})`, mirroring
      `SetGuestJoinSchema`'s shape.
- [x] T008 In `apps/core-api/src/diagnosis/esm-loader.ts`: extend `DiagnosisEngine`'s
      `runInvestigation` options type with `orgInstructions?: string`; add `BASE_INSTRUCTIONS:
      string` and `HARD_RULES: string` to the interface.
- [x] T009 Create `apps/core-api/src/diagnosis/agent-definition.controller.ts` and
      `agent-definition.service.ts` (empty/skeleton at this stage — bodies filled in by US1/US2);
      register both in `apps/core-api/src/diagnosis/diagnosis.module.ts`'s `controllers`/`providers`.

**Checkpoint**: the prompt composition is correct and tested in isolation; the config column and
validation schema exist; the module can be extended without a DI graph error. Nothing user-visible
yet.

---

## Phase 3: User Story 1 - Anyone can see exactly what Beacon does by default (Priority: P1) 🎯 MVP

**Goal**: Publish the real default instructions read-only, member-readable.

**Independent Test**: `GET /o/:slug/agent-definition` as a non-admin member returns
`defaultInstructions`/`hardRules` matching `BASE_INSTRUCTIONS`/`HARD_RULES` verbatim, without a
403.

- [x] T010 [US1] Fill in `AgentDefinitionService.get(slug)`: reads `Organization.agentInstructions`
      (tenant-scoped, `orgByTenantId`) and the lib's `BASE_INSTRUCTIONS`/`HARD_RULES` (via
      `loadDiagnosisEngine()`), returns `AgentDefinitionView` per data-model.md.
- [x] T011 [US1] Fill in `AgentDefinitionController`'s `GET` handler:
      `@RequirePermission('member', {objectType: 'organization', param: 'slug'})` on this method
      specifically (not admin — senior review M2).
- [x] T012 [P] [US1] `agent-definition.spec.ts`: `get()` returns the real lib text verbatim (not a
      re-typed copy — assert against the actual imported constants, not a hardcoded string in the
      test); `orgInstructions` is `null` when never saved.

**Checkpoint**: User Story 1 is fully functional via the API — any member can read the real
default.

---

## Phase 4: User Story 2 - An org admin adds their own investigation guidance (Priority: P1)

**Goal**: Save/revert custom instructions; they reach the next investigation's prompt.

**Independent Test**: `PUT` custom instructions as admin, `GET` them back unchanged, confirm
`composeSystemPrompt(orgInstructions)` (called directly, or via a diagnosis-service-level test)
includes both the org text and the complete default.

- [x] T013 [US2] Fill in `AgentDefinitionService.put(slug, orgInstructions)`: validates via
      `SetAgentInstructionsSchema`, normalizes empty/whitespace-only to `null`, persists via
      `withTenant`.
- [x] T014 [US2] Fill in `AgentDefinitionController`'s `PUT` handler:
      `@RequirePermission('admin', {objectType: 'organization', param: 'slug'})` on this method.
- [x] T015 [US2] In `apps/core-api/src/diagnosis/diagnosis.service.ts`: at the existing
      `tenantId`-resolution point (`:276`), read `Organization.agentInstructions` (a new query,
      research.md R2a — `orgByTenantId`, `logger.warn` on failure, falls back to `undefined`), pass
      it into `runInvestigation`'s `orgInstructions` option at the existing call site (`:498`).
- [x] T016 [P] [US2] `agent-definition.spec.ts`: `put()` round-trips; `put(null)`/`put('')`/
      `put('   ')` all normalize to `null` (revert); a string over 2,000 chars is rejected (400).
- [x] T017 **Corrected during implementation, no new test needed**: `orgByTenantId` was found to
      already swallow every read failure internally and return `null` (its own pre-existing
      contract, confirmed by reading `org-by-tenant-id.ts` — a genuine "never configured" and a
      transient failure are indistinguishable at the `diagnosis.service.ts` call site, both
      degrading the same safe way). `diagnosis.service.ts`'s actual code is therefore a trivial
      `(await orgByTenantId(...))?.agentInstructions ?? undefined` one-liner with no distinct
      failure branch to test — the `null`/never-configured case this would have asserted is
      already covered by T012's "orgInstructions is null when never saved" test at the service
      layer. Adding a second, heavier test into the large `diagnosis.service.spec.ts` for the same
      fact would be ceremony, not coverage.

**Checkpoint**: User Stories 1 and 2 both work end to end via the API.

---

## Phase 5: User Story 3 - Custom instructions can never grant new tool access or bypass approval (Priority: P1)

**Goal**: Confirm, and keep confirmed, that the real enforcement boundary is untouched.

**Independent Test**: `guards.mjs` and the agent's tool list are byte-for-byte unmodified by this
feature's diff; `system-prompt.test.mjs`'s adversarial-instruction case (T004) passes.

- [x] T018 [US3] Verification task (no code change expected): diff this feature's full changeset
      against `libs/diagnosis-agent/src/guards.mjs` and `libs/diagnosis-agent/src/tools.mjs` —
      confirm neither file appears in the diff. If either does, that's a scope violation of FR-008
      to resolve before merge, not something to silently accept.
- [x] T019 [US3] Confirm T004's adversarial-instruction test (already covers this story's
      Independent Test's prompt-composition half) and T018 (the tool/guard half) together satisfy
      Story 3's two-part Independent Test; no additional test code needed beyond those two.

**Checkpoint**: User Stories 1-3 all verified. The security boundary this feature depends on is
confirmed untouched, not merely assumed.

---

## Phase 6: User Story 4 - The editable surface is visibly, structurally separate from tool access (Priority: P2)

**Goal**: The settings UI itself is honest about what it controls.

- [x] T020 [US4] Create `apps/web/src/api/agentDefinition.ts`: `getAgentDefinition`/
      `putAgentDefinition` wrappers, mirroring `admission.ts`'s shape.
- [x] T021 **Corrected during implementation, folded into T022**: re-reading
      `AdmissionPolicyConfig.tsx`'s actual pattern (not just its data shape) found it inlines
      `useState`/`useCallback`/`useEffect` directly in the component — this codebase's real
      convention for a single-screen admin config panel does not split load/save into a separate
      hook file. `BeaconSettings.tsx` (T022) follows that real pattern faithfully instead of
      inventing a `useAgentDefinition.ts` this precedent doesn't have.
- [x] T022 [US4] Create `apps/web/src/admin/BeaconSettings.tsx`: read-only display of
      `defaultInstructions`/`hardRules` (User Story 1), an editable textarea for
      `orgInstructions` + Save + "Revert to default" (User Story 2), and explicit guardrail copy
      stating this surface controls tone/instructions only, never tool access or the approval gate,
      with no control anywhere in the screen that could be mistaken for granting either (FR-007).
- [x] T023 [P] [US4] `BeaconSettings.test.tsx` (`renderToStaticMarkup`, no jsdom): loading-skeleton
      first-render test, matching this session's established convention (`WorkflowSettings.test.tsx`/
      `GrandboPage.test.tsx`).
- [x] T024 [US4] In `apps/web/src/pages/OrgDashboardPage.tsx`: add `'beacon'` to `SettingsSection`
      and a `{id: 'beacon', label: 'Beacon'}` entry to `SETTINGS_SECTIONS`, rendering
      `BeaconSettings`.

**Checkpoint**: All four user stories independently functional through a real UI.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [x] T025 Run `node --test libs/diagnosis-agent/test/` (or this repo's equivalent invocation) —
      confirm all new + existing tests pass.
- [x] T026 Run `pnpm nx test core-api` — confirm all new + existing tests pass, no regression.
- [x] T027 Run `pnpm nx test web` — confirm all new + existing tests pass.
- [x] T028 Run `pnpm nx run-many -t typecheck -p core-api,web,contracts,persistence` — clean `tsc`
      across every touched project.
- [ ] T029 Walk `quickstart.md` as far as automatable without a live model call; record the same
      class of "needs a live environment" gap this repo's last several features have all recorded
      rather than glossed over.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Foundational (Phase 2)** blocks every user story.
- US1/US2/US3 (all P1) share the same controller/service files (T009-T017) and are easiest done by
  one worker sequentially even though logically independent; US3 (T018-T019) is verification-only
  and has no file-level dependency on US1/US2's completion.
- US4 depends on US1/US2's API existing (it's the UI consumer) but not on US3.

### Parallel Opportunities

- T004, T005 (Foundational tests) — different files, parallel.
- T007 (contracts) — independent of T001-T006, T008-T009, parallel.
- T012, T016, T017, T023 (test tasks) — parallel with their respective implementation review.

## Notes

- T001/T004 are the highest-stakes tasks in this feature — the corrected split (senior review M1)
  and its regression test are what keep `HARD_RULES` actually meaning "security rules only," not a
  grab-bag that happens to include a style note.
- T018 is unusual — a verification task with no expected code change — but it is the honest way to
  make Story 3's real claim (the security boundary is untouched) checkable rather than assumed.
