# Tasks: Configurable Incident Lifecycle Workflows

**Input**: Design documents from `specs/20260818-235255-incident-lifecycle-workflows/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all reviewed and revised per the constitution v1.3.0 senior design review (see plan.md's Senior Design Review section)

**Tests**: Unit tests included per this codebase's own convention (Jest, `apps/core-api`; `renderToStaticMarkup`/no-jsdom for interactive web components, per the established convention this repo's last several features have all followed).

**Organization**: Setup → Foundational (blocking, unusually substantial for this feature — the event type, the config column, and the fire-and-forget call site are genuinely shared prerequisites, not story-specific) → User Stories in priority order (US1/US2 both P1, US3/US4 both P2, US5 P3) → Polish.

## Path Conventions

Existing monorepo apps/libs. `apps/core-api/src/incidents/`, `apps/core-api/src/remediation/`, `apps/core-api/src/workflows/` (new), `apps/core-api/src/signals/`, `libs/contracts/src/dto/`, `libs/remediation/src/`, `libs/persistence/prisma/`, `apps/web/src/features/workflows/` (new), `apps/web/src/features/warroom/`, `apps/web/src/pages/`.

---

## Phase 1: Setup

No new dependencies. No tasks.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The event type, the tenant-config column, the widened approval-origin/actor path, and
the fire-and-forget trigger wiring are genuine shared prerequisites every user story below builds
on — none of US1–US5 is independently implementable without these.

- [x] T001 Add `'stage.changed'` to `INCIDENT_EVENT_TYPES`, `stage: LifecycleStage | null` to
      `IncidentState`, the fold case (mirrors `severity.changed` exactly), and `LifecycleStage` type
      export in `apps/core-api/src/incidents/incident-events.ts`; add corresponding cases to
      `apps/core-api/src/incidents/incident-events.spec.ts`.
- [x] T002 Add `'stage.changed'` to `HUMAN_ONLY_EVENT_TYPES` in `libs/contracts/src/dto/incidents.ts`;
      update the exact 4→5-member assertion in `libs/contracts/test/human-only-events.spec.ts`.
- [x] T003 Add `workflowConfig Json?` to the `Organization` model in
      `libs/persistence/prisma/schema.prisma` (mirrors `ssoConfig`'s shape/precedent exactly, per
      research.md R6); generate the additive migration (`pnpm nx run persistence:db:generate` or
      this repo's equivalent), no data backfill needed.
- [x] T004 [P] Create `apps/core-api/src/workflows/workflow-config.types.ts`: `LifecycleStage`,
      `WorkflowConfig`, `StageConfig`, `QueryStepConfig` (with `operation`/`params`, per data-model.md's
      corrected shape), `ActionStepConfig`, `LandfallStageConfig` — exactly as data-model.md specifies.
- [x] T005 [P] Widen `RemediationOrigin` to `'war-room' | 'edge' | 'workflow'` in
      `libs/remediation/src/types.ts`; update `RemediationController`'s own inline
      `origin?: 'war-room' | 'edge'` type in `apps/core-api/src/remediation/remediation.controller.ts`
      to match (senior review S9 — the two copies must not diverge).
- [x] T006 Add `proposeAsSystem(slug, incidentId, systemActorId, input)` to
      `apps/core-api/src/remediation/remediation.service.ts` — mirrors the existing `propose()`
      exactly except it calls `IncidentsService.appendSystemEvent` (actorType: `'system'`) instead of
      `appendEvent` (actorType: `'human'`), per data-model.md's corrected M7 fix. Add a unit test
      asserting the resulting `remediation.proposed` event's `actorType` is `'system'` and
      `origin` is whatever the caller passed (e.g. `'workflow'`), not silently forced to `'war-room'`.
- [x] T007 Add the `'workflow.finding'` event type constant + payload shape (data-model.md) somewhere
      shared (e.g. `apps/core-api/src/workflows/workflow-config.types.ts` or a new
      `workflow-events.ts`); confirm in `apps/web/src/lib/findings.ts` that its existing
      `agent.finding`/non-note-`edge.finding` counters do NOT pick up `workflow.finding` implicitly
      (they filter by `type ===`, so a new type is naturally excluded — this task is to add a short
      comment recording that exclusion is deliberate, not to change `findings.ts`'s logic).
- [x] T008 Create `apps/core-api/src/workflows/workflow-step-runner.service.ts`: `runStage(slug,
      incidentId, stage)` — reads the org's `workflowConfig` (tenant-scoped resolver, senior review
      S6), appends an OCC-guarded `workflow.steps.started {stage}` idempotency marker (mirrors
      `OrgMemoryExtractionService`'s claim pattern, senior review S2; skip execution if one already
      exists for this incident+stage), filters `querySteps`/`actionSteps` by `enabled` and
      `triggerSourceScope` (absent or matching `IncidentState.alertSource`) — step *execution*
      bodies are stubbed here (filled in by T014/T020) so this task is purely the
      config-read/filter/idempotency skeleton, unit-tested against that skeleton behavior alone.
- [x] T009 Create `apps/core-api/src/workflows/workflows.module.ts` registering the new
      controller/services; import it from the root app module alongside the existing feature
      modules.
- [x] T010 **SUPERSEDED during implementation, goal still achieved by a better mechanism.** The
      literal task (a direct fire-and-forget call from `incidents.service.ts` into
      `WorkflowStepRunnerService`) would require `WorkflowsModule` to import `IncidentsModule`
      (for `IncidentsService`) while `IncidentsModule` would need to import `WorkflowsModule` (to
      inject the runner) — a circular module dependency, exactly the class of mistake
      `module-exports.spec.ts` and the Grandbo feature's own recorded `OnboardingModule` cycle both
      exist to catch. `OrgMemoryExtractionService` had already solved this identical problem —
      "react to an incident event without the incident module knowing this consumer exists" — by
      being event-bus-reactive (`NatsEventBus.subscribe('landfall.events.*.incident.*', ...)`,
      confirmed every appended event already reaches this subject via `OutboxService.enqueue`,
      called unconditionally inside `appendEventInTx`). `WorkflowStepRunnerService` now follows
      that exact precedent instead: it subscribes for itself in `onModuleInit`, `incidents.service.ts`
      is untouched, and there is no module cycle. See `workflow-step-runner.service.ts`'s own header
      comment for the full record of this correction.

**Checkpoint**: the event type exists and folds correctly, the config column exists, the approval
pipeline has a system-actor path, and a stage transition (however it happens) reaches a runner
that can read config and filter steps — even though the two step *kinds* aren't executed yet
(T014, T020). Nothing in this phase alone is user-visible.

---

## Phase 3: User Story 1 - An org admin defines what happens automatically at each stage (Priority: P1) 🎯 MVP

**Goal**: Config CRUD — save and read back a per-stage step configuration.

**Independent Test**: Save a config via `PUT`, read it back unchanged via `GET`, with no incident
involved at all.

- [x] T011 [US1] Create `apps/core-api/src/workflows/workflow-config.service.ts`:
      `get(slug)`/`put(slug, config)` against `Organization.workflowConfig`, tenant-scoped resolver
      (senior review S6); validation per data-model.md's corrected rules — `integrationId` must
      match a real adapter id (`IntegrationsService`/registry); a query step's `operation` must be
      in that integration's live `operations()` (via `INTEGRATION_TO_SOURCE` + the plugin registry);
      an action step's `actionType` is accepted as configured (no adapter can validate a real
      ticketing type yet, per FR-013/the corrected M5 finding) but flagged `unavailable` in the
      response shape rather than silently offered as working.
- [x] T012 [US1] Create `apps/core-api/src/workflows/workflow-config.controller.ts`: `GET`/`PUT
      /o/:slug/workflow-config`, `RequirePermission('admin', ...)` (same bar as
      `org-memory-admin.controller.ts`/SSO config).
- [x] T013 [US1] Add `GET /o/:slug/workflow-config/operations?integrationId=<id>` to the same
      controller — returns the target plugin's live `operations()` list (404 if not agent-readable
      today), per contracts.md's M6 fix; this is what the settings UI's operation picker (US5) reads
      from instead of a hardcoded list.
- [x] T014 [US1] Unit tests for `workflow-config.service.ts`'s validation rules (real vs unknown
      `integrationId`; real vs unknown `operation`; the disconnected-integration → `unavailable` flag
      case from spec.md's Edge Cases).

**Checkpoint**: User Story 1 is fully functional and independently testable via the API alone.

---

## Phase 4: User Story 2 - Reaching a stage automatically runs its configured read steps (Priority: P1)

**Goal**: A query step actually runs on stage transition and posts a finding.

**Independent Test**: With a Converge-stage step configured against an agent-readable integration,
moving a test incident into Converge produces a `workflow.finding` entry, attributed correctly,
without any human/agent action — and a step scoped to a non-matching trigger source does not fire.

### Implementation for User Story 2

- [x] T015 [US2] Fill in `WorkflowStepRunnerService`'s query-step execution (T008's stub): per
      matching enabled query step, `source = INTEGRATION_TO_SOURCE[integrationId] ?? integrationId`;
      if no plugin registered for `source`, post a `workflow.finding` recording unavailability and
      stop (FR-010); else `ctx = await signals.resolveContext(slug, incidentId,
      WORKFLOW_SYSTEM_ACTOR)`, `result = await signals.invoke(source, operation, params ?? {}, ctx,
      incidentId)`, post a `workflow.finding` with the result — each step in its own try/catch so
      one failure never stops the others or the stage from advancing (FR-007).
- [x] T016 [P] [US2] Unit tests for the query-step execution path (mocked `SignalsService`): success
      posts a finding with correct attribution; unregistered plugin posts the unavailability finding
      without attempting a call; a thrown error from `invoke` posts a failure finding and does not
      propagate out of `runStage`; a trigger-source-scoped step correctly no-ops on a non-matching
      incident.
- [x] T017 [US2] In `apps/web/src/features/warroom/ChatStream.tsx`: add `'stage.changed'` and
      `'workflow.finding'` to `filterChatEvents`'s allowlist (senior review M4 — both are silently
      dropped from the room feed otherwise).
- [x] T018 [US2] In `apps/web/src/features/warroom/messageRenderers.tsx`: add render cases for the
      same two event types (senior review M4 — the switch's fallthrough is `return null`).
- [x] T019 [US2] Create `apps/web/src/features/warroom/StageControl.tsx` + a paired
      `useAdvanceStage` hook — the human stage-advance control, mirroring `ResolveControl.tsx`'s real
      shape (props-driven, ~90 lines, confirmed by senior review as a fair precedent): posts
      `{type: 'stage.changed', payload: {stage}}` via the existing generic append endpoint.
- [x] T020 [P] [US2] `StageControl.test.tsx` (`renderToStaticMarkup`, this codebase's established
      no-jsdom convention for this class of component).

**Checkpoint**: User Stories 1 and 2 both work independently — configured query steps actually run.

---

## Phase 5: User Story 3 - A configured action step proposes, never executes unattended (Priority: P2)

**Goal**: The action-step contract is complete and correctly gated, with an honest unavailable
state given zero real ticketing adapters exist today (spec.md's revised Honest scope note).

**Independent Test**: A direct call into the action-step path creates a pending,
workflow-attributed proposal; nothing executes without approval; approval routes through the
existing (simulation-adapter-backed) execution path unchanged.

### Implementation for User Story 3

- [x] T021 [US3] Fill in `WorkflowStepRunnerService`'s action-step execution (T008's stub): per
      matching enabled action step, build a `ProposalInput` (`actionType`, `params`, a templated
      `description`/`dryRunPreview`) and call the new `RemediationService.proposeAsSystem(slug,
      incidentId, WORKFLOW_SYSTEM_ACTOR, {...input, origin: 'workflow'})` (T006) — never the existing
      human-stamping `propose()`.
- [x] T022 [P] [US3] Unit tests: a configured action step produces a `remediation.proposed` event
      with `origin: 'workflow'` and `actorType: 'system'`; approving it routes through the existing,
      unmodified approval→execute path; with no real ticketing `WriteAdapter` registered, execution
      resolves via `SimulationWriteAdapter` and the result is labeled `simulated: true` (asserting
      the ACTUAL mechanism, per the corrected M1 finding — not asserting a fabricated "no adapter"
      failure the first draft wrongly claimed).

**Checkpoint**: User Stories 1–3 all work independently. Action steps are real, tested, and
correctly gated — with nothing yet to point them at beyond simulation, honestly.

---

## Phase 6: User Story 4 - Reaching Landfall runs the org's closing steps (Priority: P2)

**Goal**: Surface (not generate) the postmortem draft when Landfall is reached; org-memory
extraction needs no new code (research.md R3 — it already runs on incident close today).

### Implementation for User Story 4

- [x] T023 [US4] Web: when an incident's projected `stage` is `'landfall'` (or the incident is
      resolved/closed, per data-model.md's OR rule) AND `LandfallStageConfig.postmortemPrompt` is
      enabled, surface a prompt/link to the existing `GET /o/:slug/incidents/:id/postmortem` draft
      in the war room — no new backend endpoint, this is a UI-only "when to show the existing link
      prominently" decision (research.md R3, plan.md's Senior Design Review S7).
- [x] T024 [P] [US4] A small test confirming the prompt only renders when both conditions hold (not
      a full component suite — this is presentational logic over already-tested data).

**Checkpoint**: User Stories 1–4 all work independently. No new backend logic was needed for the
org-memory half at all — confirmed still true post-review.

---

## Phase 7: User Story 5 - An admin manages workflow configuration through a real settings screen (Priority: P3)

**Goal**: The actual UI that makes Stories 1–4's configuration usable without API/curl access.

### Implementation for User Story 5

- [x] T025 [US5] Create `apps/web/src/features/workflows/useWorkflowConfig.ts` — load/save hook
      against `GET`/`PUT /o/:slug/workflow-config` and the new `.../operations` endpoint, mirroring
      `useIntegrations.ts`'s shape (loading/error/save states).
- [x] T026 [US5] Create `apps/web/src/features/workflows/WorkflowSettings.tsx` — one view per stage;
      per stage, a checklist of query/action steps (enable/disable, integration picker sourced from
      connected providers, operation picker sourced from `.../operations` for query steps,
      trigger-source scope); action-step types render as disabled/"needs a connected ticketing
      integration" (spec.md US3 AC4/honest scope note) rather than offered as functional; the
      Landfall stage's view additionally shows the postmortem-prompt toggle and the always-on
      org-memory informational copy (not a toggle — contracts.md).
- [x] T027 [P] [US5] `WorkflowSettings.test.tsx` (`renderToStaticMarkup`, no jsdom — matches this
      repo's established convention for this class of settings screen, e.g. `OrgMemoryPanel`).
- [x] T028 [US5] In `apps/web/src/pages/OrgDashboardPage.tsx`: add `'workflows'` to `SettingsSection`
      and a `{id: 'workflows', label: 'Workflows'}` entry to `SETTINGS_SECTIONS`, rendering
      `WorkflowSettings`.

**Checkpoint**: All five user stories independently functional through a real UI.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [x] T029 Run `pnpm nx test core-api` (or the scoped equivalent) — confirm all new + existing tests
      pass, no regression in `incidents`, `remediation`, or `org-memory` suites.
- [x] T030 Run `pnpm nx test web` — confirm all new + existing tests pass.
- [x] T031 Run `pnpm nx run-many -t typecheck -p core-api,web,contracts,remediation,persistence` (or
      this repo's equivalent scoped set) — clean `tsc` across every touched project.
- [ ] T032 Walk `quickstart.md` as far as automatable without a live dev server/deployed org; record
      the same class of "needs a live environment" gap this repo's last several features have all
      recorded rather than glossed over.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Foundational (Phase 2)** blocks every user story — this is the one feature so far this session
  where that's genuinely true (a shared event type, a shared config column, and a shared
  fire-and-forget call site all several stories build on), not a formality.
- User Stories 1–5 can proceed in parallel after Foundational, in principle; in practice T015/T021
  (US2/US3's runner bodies) both extend the same `workflow-step-runner.service.ts` file T008
  created, so those two are easiest done sequentially by one worker even though they're logically
  independent.
- US5 (the settings UI) is naturally last since it's the consumer of US1's API, US2/US3's step
  kinds, and US4's Landfall-specific fields — but each of those is independently testable via API/
  unit tests before US5 exists, per each story's own Independent Test.

### Parallel Opportunities

- T004, T005 (Foundational) — different files, parallel.
- T014, T016, T020, T022, T024, T027 (test tasks across stories) — parallel with their respective
  implementation tasks' review, sequential with the implementation they test.

## Notes

- This feature's Foundational phase is unusually large among this session's three features — a
  direct, honest consequence of what the senior design review's 7 must-fix findings actually were:
  most of them were about shared plumbing (the event fold, the actor-attribution path, the
  call-site) being wrong, not about any one story's own logic.
- T022's simulation-labeled-outcome assertion (User Story 3) is the single most important
  correctness check in this feature's test suite — it is the one place a wrong assumption would
  have produced a UI that lies about whether a real external write happened.
