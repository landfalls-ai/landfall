# Implementation Plan: Configurable Incident Lifecycle Workflows

**Branch**: `20260818-235255-incident-lifecycle-workflows` | **Date**: 2026-08-18 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260818-235255-incident-lifecycle-workflows/spec.md`

## Summary

Introduce a four-stage incident lifecycle (Triggered/Converge/Mitigate/Landfall) as a new
event-sourced fact on the incident timeline (`stage.changed`, folded exactly like `severity.changed`),
alongside — not replacing — the existing `status`. Org admins configure, per stage, which connected
integrations to automatically query (read steps) or propose an action against (action steps,
routed through the existing `libs/remediation` approval gate, never unattended). Configuration is
tenant settings (`Organization.workflowConfig: Json?`, the same precedent as `ssoConfig`), not
timeline truth. Landfall's two named closing actions (postmortem, org memory) need no new backend
work — both already exist and, in org memory's case, already fire on incident close regardless.
Ships zero Jira/Monday adapters; the action-step contract is generic and complete, with nothing to
execute against until those two separately-tracked epics land.

## Technical Context

**Language/Version**: TypeScript (monorepo-wide), NestJS (`apps/core-api`), React 18 (`apps/web`)
**Primary Dependencies**: `libs/remediation` (approval gate, extended with one new `RemediationOrigin` value), `libs/contracts` (event-type vocabulary, extended with one new human-only event type), Prisma (one new nullable JSON column, no migration-breaking change) — no new external dependency
**Storage**: One new nullable `Json` column on the existing `Organization` table (`workflowConfig`) — no new table, no event-store schema change (stage tracking is a new *event type*, not a new table)
**Testing**: Jest unit tests for the pure `stage.changed` fold (mirrors `incident-events.spec.ts`'s existing pattern) and `WorkflowStepRunnerService` (mirrors `org-memory-extraction.service.spec.ts`'s fire-and-forget-listener test shape); no new integration-test infrastructure
**Target Platform**: Existing `apps/core-api` (NestJS) + `apps/web` (Vite SPA) — no new service
**Project Type**: Web application (existing monorepo apps) — no new project
**Performance Goals**: N/A beyond "fire-and-forget, non-blocking" (FR-007) — step execution must never add latency to the stage-advance HTTP response
**Constraints**: An action step MUST NEVER execute without a recorded human approval (Principle V, SC-003); an org with no configuration MUST see zero behavior change (FR-014); this feature MUST NOT implement a Jira/Monday adapter (FR-013)
**Scale/Scope**: 4 fixed stages, an unbounded but small (per-org, admin-curated) step list per stage; today's 11 real integration adapters, of which 4 are agent-readable (query-step-eligible) and 0 are ticketing-capable (action-step-eligible until Jira/Monday land)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new workflow-orchestration infrastructure is built —
  reuses the existing event-sourced timeline, the existing `libs/remediation` approval-gate
  pipeline, and the existing signals/plugin query surface. The "builder UI" is a structured
  settings form, not a new visual-workflow-engine dependency (spec Assumptions records this
  explicitly as a buy/build-discipline decision). No infra capability is introduced that would
  need an OSS-evaluation record.
- **II. Security & Multi-Tenant Isolation** — PASS. `workflowConfig` is a per-org column,
  RLS-protected the same as every other `Organization` field; the config endpoints are
  admin-permission-gated (same `RequirePermission('admin', ...)` bar as SSO config / org-memory
  admin); `stage.changed` is human-only (edge/guest principals 403), mirroring `status.changed`.
- **III. Scale & Statelessness** — PASS. `WorkflowStepRunnerService` is fire-and-forget and
  stateless between calls (reads config + timeline fresh each invocation); no new shared mutable
  state, no new single-node assumption.
- **IV. Event-Sourced Truth & Auditability** — PASS, and reinforced: stage transitions and every
  step's outcome are themselves timeline events/findings (data-model.md) — no shadow run-log table
  competing with the timeline as the source of truth.
- **V. Human-in-the-Loop for State-Changing Actions** — PASS, this is the gate this feature is
  built around: action steps create approval-gated proposals through the unmodified existing
  pipeline; SC-003 is an explicit automated-test commitment that no action-step code path can
  reach a write adapter without the approval check. Query steps are read-only, outside this gate's
  scope by the principle's own text ("every state-changing action").
- **VI. Monorepo & Framework Discipline** — PASS. New code lives inside the existing
  `apps/core-api`/`apps/web`/`libs/remediation`/`libs/contracts` — no new service.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS, this plan is that process.
- **Integration requirements (v1.2.0, four-part gate)** — **NOT triggered.** This feature adds no
  new externally-facing integration and no new adapter of any kind — it is orchestration logic
  over integrations that already exist (or, for Jira/Monday, explicitly do not exist yet and are
  out of scope per FR-013). Nothing here is a "telemetry source, cloud account type, comms/paging
  provider, auth provider" being added or materially changed.

## Senior Design Review (constitution v1.3.0, 2026-08-19)

Reviewed by a more capable model (Opus) against real source. **First pass: NOT PASS — 7 must-fix
findings**, all now fixed (see the corrected data-model.md, contracts/workflow-api.md, and the
Source Code list above, which carry the fixes inline):

1. **`SimulationWriteAdapter` always matches, it never "fails cleanly with no adapter"** — the
   first draft's entire safety rationale for deferring Jira/Monday (research.md R4) was built on a
   mechanism that doesn't exist. **Fixed**: data-model.md's corrected section explains the real,
   still-safe mechanism (the platform's existing dry-run-by-default simulation) and requires the
   UI to label it honestly rather than imply a real write.
2. **The "resolved-email hook" call-site precedent was wrong** — that effect is `await`ed
   post-commit in `appendInternal`, not fire-and-forget inside `appendEventInTx`, and a second
   append path (`PostgresContextDriver`) doesn't reach it at all. **Fixed**: contracts.md now names
   the exact, correct call site and makes the workflow-runner call genuinely un-awaited.
3. **Wrong "terminal status" constant cited** — `TERMINAL_INCIDENT_STATUSES` (2 members) vs the
   actually-used `isResolvedStatus`/`DEFAULT_RESOLVED_STATUSES` (5 members, what org-memory
   extraction and the resolved-email hook both really key off). **Fixed**: data-model.md now cites
   `isResolvedStatus` throughout.
4. **Two hardcoded web wiring points were missing** — `ChatStream.tsx`'s event-type allowlist and
   `messageRenderers.tsx`'s render switch both silently drop any event type not explicitly listed.
   **Fixed**: both added to the Source Code list.
5. **No "ticketing capability" exists** — the validation rule assumed a `Capability` union member
   that isn't there, and adding one would be an undisclosed third union widening. **Fixed**:
   data-model.md's validation section is rewritten around what's actually checkable today (a
   `WriteAdapter`'s own `supports()`), honestly stating that no `actionType` reads as
   "ticketing-capable" until a real adapter exists — consistent with, not contradicting, FR-013.
6. **`QueryStepConfig` couldn't address the real query surface** — missing the required `operation`
   parameter `SignalsService.invoke` needs, and conflating `Provider.id` with the signals `source`
   vocabulary (`aws` vs `cloudwatch`). **Fixed**: `operation` added, sourced from the plugin's own
   live `operations()` list (a new `GET .../workflow-config/operations` endpoint); the
   `integrationId`↔`source` translation made explicit via the existing `INTEGRATION_TO_SOURCE` map.
7. **`RemediationService.propose()`'s actual signature contradicts FR-006** — it requires and
   stamps a human actor unconditionally; `origin: 'workflow'` alone would not stop a workflow
   proposal from being recorded and displayed as a human's own action. **Fixed**: a new
   `proposeAsSystem` method, added to the Source Code list, mirroring the existing
   `appendSystemEvent` human/system split this codebase already uses everywhere else.

**Should-fix findings, addressed**: the exact `human-only-events.spec.ts` assertion (S1); an
OCC-guarded idempotency marker mirroring `OrgMemoryExtractionService`'s own solved version of the
same double-run problem (S2); the `stage` field's relationship to Landfall reconciled as an OR at
the runner, not a fold-time rewrite (S3); the RLS tenant-scoping requirement made explicit (S6);
`RemediationController`'s duplicate inline origin type kept in sync (S9); a new, distinct
`workflow.finding` event type rather than silently reusing `agent.finding`/`edge.finding`, whose
existing consumers this feature must not perturb (S10).

**Should-fix findings, addressed by revising the spec** (not the plan) — see spec.md's own
revision: US5 AC1's stale settings-section list corrected to match `OrgDashboardPage.tsx`'s real
current sections (S4); US4 AC1 reworded to match what's actually built — a surfaced prompt, not a
"draft is created" claim (S7); US3 reworded to state plainly that, absent a real ticketing
adapter, what ships is the generic contract plus its disabled/unavailable state — its own
Independent Test is unexercisable in-product until Jira/Monday land (S8), which is consistent with
FR-013, not a contradiction of it.

## Project Structure

### Documentation (this feature)

```text
specs/20260818-235255-incident-lifecycle-workflows/
├── plan.md, research.md, data-model.md, quickstart.md, contracts/, tasks.md
```

### Source Code (repository root)

```text
apps/core-api/src/incidents/
├── incident-events.ts              # MODIFIED — 'stage.changed' event type + IncidentState.stage + fold case
├── incident-events.spec.ts         # MODIFIED — new cases for the stage fold
├── incidents.service.ts            # MODIFIED — appendInternal gains a genuine fire-and-forget call
│                                    #   into WorkflowStepRunnerService, placed AFTER the existing
│                                    #   awaited resolved-email block (not inside appendEventInTx,
│                                    #   which has no side effects and a second caller,
│                                    #   PostgresContextDriver, that doesn't reach post-commit
│                                    #   effects at all — corrected per senior review M2); reuses the
│                                    #   already-computed "did status newly become resolved" boolean
│                                    #   (isResolvedStatus-based, :351-352) rather than a second check

libs/contracts/src/dto/incidents.ts # MODIFIED — 'stage.changed' added to HUMAN_ONLY_EVENT_TYPES
libs/contracts/test/human-only-events.spec.ts
                                      # MODIFIED — the exact 4-member list assertion becomes 5 (senior review S1)

libs/remediation/src/types.ts       # MODIFIED — RemediationOrigin gains 'workflow'
apps/core-api/src/remediation/remediation.service.ts
                                      # MODIFIED — new proposeAsSystem(slug, incidentId, systemActorId,
                                      #   input) method, mirroring IncidentsService.appendSystemEvent's
                                      #   actorType:'system' path — the existing propose() unconditionally
                                      #   stamps actorType:'human' and cannot be reused as-is for a
                                      #   workflow-originated proposal (senior review M7)
apps/core-api/src/remediation/remediation.controller.ts
                                      # MODIFIED — its own inline `origin?: 'war-room' | 'edge'` type
                                      #   kept in sync with the widened RemediationOrigin (senior review S9)

apps/core-api/src/workflows/         # NEW module
├── workflow-config.controller.ts    # NEW — GET/PUT /o/:slug/workflow-config + GET .../operations, admin-gated
├── workflow-config.service.ts       # NEW — validate + read/write Organization.workflowConfig (tenant-scoped resolver, senior review S6)
├── workflow-config.types.ts         # NEW — WorkflowConfig/StageConfig/QueryStepConfig/ActionStepConfig/LandfallStageConfig
├── workflow-step-runner.service.ts  # NEW — fire-and-forget: filter steps by stage+scope, run query/action steps, OCC-guarded idempotency marker (senior review S2, mirrors OrgMemoryExtractionService's started/completed pattern)
├── workflow-step-runner.service.spec.ts # NEW
└── workflows.module.ts              # NEW

libs/persistence/prisma/schema.prisma
                                      # MODIFIED — Organization.workflowConfig Json? (one new nullable column)
libs/persistence/prisma/migrations/<ts>_workflow_config/
                                      # NEW — additive migration, no data backfill needed (NULL = unconfigured)

apps/web/src/features/workflows/     # NEW
├── WorkflowSettings.tsx             # NEW — the 4-stage config screen (User Story 5)
├── useWorkflowConfig.ts             # NEW — load/save hook, mirrors useIntegrations.ts's shape
├── WorkflowSettings.test.tsx        # NEW (renderToStaticMarkup, no jsdom — this codebase's established convention)
apps/web/src/features/warroom/
├── StageControl.tsx                 # NEW — the stage-advance human control, mirrors ResolveControl.tsx (real, 89-line, props-driven precedent, confirmed by senior review)
├── StageControl.test.tsx            # NEW
├── ChatStream.tsx                   # MODIFIED — filterChatEvents' hardcoded allowlist (:23-51) gains
│                                     #   'stage.changed' and 'workflow.finding', or both event types are
│                                     #   silently dropped from the room's own feed (senior review M4)
├── messageRenderers.tsx             # MODIFIED — the event-type switch (fallthrough `return null`,
│                                     #   :303-631) gains render cases for the same two types (M4)
apps/web/src/lib/findings.ts         # MODIFIED — decide, explicitly, whether workflow.finding counts
│                                     #   toward the existing finding-count surfaces (w-status overlay,
│                                     #   Status page) or is deliberately excluded — not left implicit
│                                     #   (senior review S10)
apps/web/src/pages/OrgDashboardPage.tsx
                                      # MODIFIED — SettingsSection gains 'workflows'; SETTINGS_SECTIONS gains the entry
```

**Structure Decision**: Existing `apps/core-api` + `apps/web` + `libs/remediation` + `libs/contracts`
+ `libs/persistence` — no new app/service. One new backend module (`workflows`) and one new web
feature directory, following the established per-feature-directory convention used throughout both
apps (e.g. `org-memory`, `integrations`).

## Implementation Status (2026-08-19)

**CODE COMPLETE, 31/32 tasks done.** All five user stories shipped on branch
`20260818-235255-incident-lifecycle-workflows`, off `origin/dev`.

**One real architectural correction found during implementation, beyond the senior review's own
findings**: T010 as written (a direct fire-and-forget call from `IncidentsService.appendInternal`
into `WorkflowStepRunnerService`) would have required `WorkflowsModule` to import `IncidentsModule`
while `IncidentsModule` would need to import `WorkflowsModule` back — a circular module dependency,
exactly the class of mistake `module-exports.spec.ts` (and the Grandbo feature's own recorded
`OnboardingModule` cycle) exist to catch. `OrgMemoryExtractionService` had already solved this
identical shape of problem — react to an incident event without the incident module knowing the
reactor exists — by subscribing to the event bus (`NatsEventBus.subscribe('landfall.events.*.incident.*',
...)`) rather than being directly injected. `WorkflowStepRunnerService` now follows that exact,
precedented shape instead: `incidents.service.ts` is completely untouched, and every appended
event (confirmed: `OutboxService.enqueue` runs unconditionally inside `appendEventInTx`) already
reaches the runner's subscription with zero new wiring. Recorded in tasks.md's T010 and this
service's own header comment, not silently substituted.

**A second, smaller correction**: `IncidentsService.getState()` returns `@landfall/contracts`'s
`IncidentState` — a thin `{incidentId?, throughSeq?, state?}` envelope — a different type from
this module's own richly-typed `IncidentState`/`LifecycleStage`-carrying projection, despite the
identical name (caught by `tsc`, not by re-reading — the same class of same-named-type collision
this session's other feature (integrations-nav-docs) hit once already with `TriggerSource`). Fixed
by projecting the timeline directly with `projectState()` inside `WorkflowStepRunnerService`
rather than depending on the mismatched contract type.

Verified: `core-api` 106/106 suites / 1152/1152 tests (26 new: `incident-events.spec.ts` +4,
`human-only-events.spec.ts` updated, `remediation-propose-as-system.spec.ts` +3,
`workflow-step-runner.spec.ts` +12, `workflow-config.spec.ts` +7, `module-exports.spec.ts` +1
module); `web` 44/44 suites / 260/260 tests (12 new: `StageControl.test.tsx` +5,
`messageRenderers.test.tsx` +6, `WorkflowSettings.test.tsx` +1); clean `tsc` for
`core-api`/`web`/`contracts`/`remediation`/`persistence`; clean Prisma client regeneration (one
additive `workflow_config JSONB` column, migration `0043_workflow_config`, no backfill).

Honest gap: T032 (a live walkthrough of `quickstart.md` against a real dev server / deployed org,
including a real approved action-step execution against the platform's dry-run simulation
adapter) was not run — same class of gap the last several features in this repo have all recorded
rather than glossed over.

## Complexity Tracking

No unjustified Constitution Check violations. One additive schema column, two additive union
widenings (`RemediationOrigin`, `HUMAN_ONLY_EVENT_TYPES`), zero new tables, zero new services,
zero new external dependencies.
