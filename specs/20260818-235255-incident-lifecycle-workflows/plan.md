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
**Scale/Scope**: 4 fixed stages, an unbounded but small (per-org, admin-curated) step list per stage; today's 10 real integration adapters, of which 4 are agent-readable (query-step-eligible) and 0 are ticketing-capable (action-step-eligible until Jira/Monday land)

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

libs/contracts/src/dto/incidents.ts # MODIFIED — 'stage.changed' added to HUMAN_ONLY_EVENT_TYPES

libs/remediation/src/types.ts       # MODIFIED — RemediationOrigin gains 'workflow'

apps/core-api/src/workflows/         # NEW module
├── workflow-config.controller.ts    # NEW — GET/PUT /o/:slug/workflow-config, admin-gated
├── workflow-config.service.ts       # NEW — validate + read/write Organization.workflowConfig
├── workflow-config.types.ts         # NEW — WorkflowConfig/StageConfig/QueryStepConfig/ActionStepConfig/LandfallStageConfig
├── workflow-step-runner.service.ts  # NEW — fire-and-forget: filter steps by stage+scope, run query/action steps
├── workflow-step-runner.service.spec.ts # NEW
└── workflows.module.ts              # NEW

apps/core-api/src/incidents/incidents.service.ts
                                      # MODIFIED — after a stage.changed append (or a status.changed
                                      # append landing on a terminal status), fire-and-forget call
                                      # into WorkflowStepRunnerService — same call site shape as the
                                      # existing inline resolved-email hook

libs/persistence/prisma/schema.prisma
                                      # MODIFIED — Organization.workflowConfig Json? (one new nullable column)
libs/persistence/prisma/migrations/<ts>_workflow_config/
                                      # NEW — additive migration, no data backfill needed (NULL = unconfigured)

apps/web/src/features/workflows/     # NEW
├── WorkflowSettings.tsx             # NEW — the 4-stage config screen (User Story 5)
├── useWorkflowConfig.ts             # NEW — load/save hook, mirrors useIntegrations.ts's shape
├── WorkflowSettings.test.tsx        # NEW (renderToStaticMarkup, no jsdom — this codebase's established convention for interactive-form components, per Grandbo's own recorded T023/T024/T032 gap)
apps/web/src/features/warroom/
├── StageControl.tsx                 # NEW — the stage-advance human control, same shape/precedent as ResolveControl.tsx
├── StageControl.test.tsx            # NEW
apps/web/src/pages/OrgDashboardPage.tsx
                                      # MODIFIED — SettingsSection gains 'workflows'; SETTINGS_SECTIONS gains the entry
```

**Structure Decision**: Existing `apps/core-api` + `apps/web` + `libs/remediation` + `libs/contracts`
+ `libs/persistence` — no new app/service. One new backend module (`workflows`) and one new web
feature directory, following the established per-feature-directory convention used throughout both
apps (e.g. `org-memory`, `integrations`).

## Complexity Tracking

No unjustified Constitution Check violations. One additive schema column, two additive union
widenings (`RemediationOrigin`, `HUMAN_ONLY_EVENT_TYPES`), zero new tables, zero new services,
zero new external dependencies.
