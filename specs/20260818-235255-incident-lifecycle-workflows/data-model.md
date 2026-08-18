# Phase 1 Data Model: Configurable Incident Lifecycle Workflows

## Incident lifecycle stage (event-sourced, `apps/core-api/src/incidents/incident-events.ts`)

**New event type**: `stage.changed`

```ts
// INCIDENT_EVENT_TYPES gains 'stage.changed'
// IncidentState gains:
stage: LifecycleStage | null;

export type LifecycleStage = 'triggered' | 'converging' | 'mitigating' | 'landfall';
```

**Fold rule** (mirrors `severity.changed` exactly):

```ts
case 'stage.changed':
  return { ...state, stage: readString(event.payload, 'stage') ?? state.stage };
```

**Initial value**: `stage: null` in `emptyState()`, reads as "not yet advanced past Triggered".

**Reaching `'landfall'` — corrected after senior review (M3)**: this feature does NOT introduce a
separate "reached Landfall" append, and does NOT define Landfall by `TERMINAL_INCIDENT_STATUSES`
(`incident-events.ts:302`, `['resolved', 'closed']`) as the first draft claimed. The check that
actually already exists and fires the resolved-email/org-memory-extraction side effects is
`isResolvedStatus` in `incidents.service.ts:56` — built from `DEFAULT_RESOLVED_STATUSES`
(`libs/org-metrics/src/types.ts:59`, `['resolved','closed','mitigated','recovered','done']`), a
**wider, different** set than `TERMINAL_INCIDENT_STATUSES`. Landfall is defined by
`isResolvedStatus`, matching exactly what `OrgMemoryExtractionService` already reacts to — not a
second, narrower, silently-disagreeing definition of "done."

**`stage` never independently reaches `'landfall'`, by design (senior review S3, accepted as a
real reconciliation the runner handles, not the fold)**: `stage.changed` is human-appendable
(`'stage.changed'` is on `HUMAN_ONLY_EVENT_TYPES`, meaning "human-only to append," not "excluded
from advancing to Landfall" — a human CAN append `{stage: 'landfall'}` directly) but the *canonical*
Landfall transition is driven by `isResolvedStatus` becoming true, independent of whatever `stage`
currently reads. `WorkflowStepRunnerService` (below) treats "stage is effectively landfall" as
`state.stage === 'landfall' OR isResolvedStatus(state.status)` — an OR, not a fold-time rewrite —
so a resolved incident that never got an explicit `stage.changed` append still correctly runs its
Landfall steps once. The `IncidentState.stage` field itself is not silently overwritten to
`'landfall'` by a `status.changed` fold (that would make one event type mutate a field it doesn't
own — instead the runner, not the projection, resolves the effective stage for step-triggering
purposes).

**Human-only**: `'stage.changed'` is added to `HUMAN_ONLY_EVENT_TYPES`
(`libs/contracts/src/dto/incidents.ts`). **Corrected (senior review S1)**: `libs/contracts/test/human-only-events.spec.ts:9`
asserts the exact 4-member sorted list — that test's expected array gains `'stage.changed'` as
part of this change, not a follow-up.

## WorkflowConfig (tenant configuration, `Organization.workflowConfig: Json?`)

```ts
export interface WorkflowConfig {
  stages: Partial<Record<LifecycleStage, StageConfig>>;
}

export interface StageConfig {
  querySteps: QueryStepConfig[];
  actionSteps: ActionStepConfig[];
}

export interface QueryStepConfig {
  id: string;
  integrationId: string;     // matches Provider.id (e.g. 'aws'), the vocabulary the admin picks from
  operation: string;         // corrected (senior review M6) — one of the plugin's own operations(),
                              // not implied by integrationId alone; see "Query step execution" below
  params?: Record<string, unknown>; // optional; runner defaults from the incident's own entity when absent
  triggerSourceScope?: string;
  enabled: boolean;
}

export interface ActionStepConfig {
  id: string;
  integrationId: string;
  actionType: string;        // a RemediationAction actionType, e.g. 'ticket.create'
  triggerSourceScope?: string;
  enabled: boolean;
}

export interface LandfallStageConfig extends StageConfig {
  postmortemPrompt: boolean; // surface/link the existing on-demand postmortem draft; see contracts.md
}
```

**Query step execution — corrected (senior review M6)**: the real callable surface is
`SignalsService.invoke(source, operation, params, ctx, incidentId?)`
(`apps/core-api/src/signals/signals.service.ts:78`), which requires an **operation name** the
target plugin actually implements (each plugin advertises its own via `operations():
OperationDescriptor[]`, `libs/signals/src/plugins/plugin.ts:26` — the same dynamic-discovery
mechanism the investigator agent itself uses, not a hardcoded list this feature invents) and a
**`TenantContext`**, not just a provider id. `QueryStepConfig.operation` names one from the
target plugin's own `operations()` list (validated against it at save time, the same way
`integrationId` is validated against real adapter ids); `params` are optional because `ctx` +
`incidentId` alone are often enough (see runner behavior below) — the settings UI (User Story 5)
lets an admin pick an operation from a dropdown sourced from the live plugin, not type one blind.

**`integrationId` → signals `source` — corrected (senior review M6)**: these are two different
vocabularies (`Provider.id` = `'aws'`; the signals `source` = `'cloudwatch'`) related by
`SOURCE_TO_INTEGRATION`/`INTEGRATION_TO_SOURCE`
(`apps/core-api/src/signals/tenant-credential-resolver.ts:47-62`). `WorkflowStepRunnerService`
resolves `source = INTEGRATION_TO_SOURCE[integrationId] ?? integrationId` before calling
`SignalsService.invoke` — the config surface stays in the admin-facing `Provider.id` vocabulary
(matching what `IntegrationsService.listProviders` already returns), the translation is the
runner's job, not the admin's.

**Validation, corrected (senior review M5) — no "ticketing capability" exists yet**: the first
draft's rule ("an action step's integration must expose a ticketing-shaped capability") assumed a
`Capability` value that does not exist — `libs/integrations/src/types.ts:8`'s `Capability` union is
`'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read' | 'source-control'`, no ticketing member,
and adding one is a real, separate widening this feature does not take on (it would also touch the
capability-shape grouping the concurrently-shipped integrations-nav-docs feature just built in the
app UI — a collision to avoid, not compound into this feature silently). **Revised rule**: an
action step's `actionType` is validated against the set of `actionType`s any *registered*
`WriteAdapter` declares support for via `supports(actionType)` (`libs/remediation/src/adapter.ts`)
— today, `AwsRemediationAdapter`'s own supported types plus (see "Action step execution" below)
whatever the simulation fallback's universal `supports()` technically also matches. Until a real
ticketing `WriteAdapter` is registered (Jira/Monday.com epics, FR-013), **no `actionType` reads as
genuinely "ticketing-capable"** in a way distinguishable from "will simulate" — so FR-010's
"shown as unavailable" for action steps is, honestly, "every ticketing `actionType` shows as
unavailable today," which is exactly what FR-013 already commits to. The settings UI does not
offer an action-step type picker with no real options; it shows the feature as
present-but-currently-empty, consistent with User Story 3's own Independent Test being
unexercisable in-product until a real adapter exists (senior review S8, accepted — see spec.md
revision).

## WorkflowStepRun (audit trail)

Unchanged in shape from the first draft — a workflow step's outcome is posted as a timeline entry
using existing event types, not a new table. **Corrected**: the new event type a query-step
finding uses, and its consumers, are now named explicitly (senior review S10 — the first draft
never named one, and `apps/web/src/lib/findings.ts:14-18` only counts `agent.finding` and
non-note `edge.finding`, both already load-bearing elsewhere):

```ts
// New event type: 'workflow.finding' — NOT a reuse of agent.finding/edge.finding.
{
  type: 'workflow.finding',
  payload: { stage: LifecycleStage, stepId: string, integrationId: string, operation: string, result: RawResult | { error: string } },
}
```

Kept structurally distinct from `agent.finding`/`edge.finding` specifically so this feature's
additions do not silently change what those two counters (`findings.ts`, the w-status overlay,
edge trails) already mean to their existing consumers — a new, additive type, wired into the same
places those two are (see plan.md's web wiring list, senior review M4).

## RemediationOrigin (widened, `libs/remediation/src/types.ts`) — and the actor-attribution fix (M7)

```ts
export type RemediationOrigin = 'war-room' | 'edge' | 'workflow';
```

**Corrected (senior review M7)**: `RemediationService.propose(slug, incidentId, humanActorId,
input)` (`apps/core-api/src/remediation/remediation.service.ts:93`) requires a `humanActorId` and
**overwrites** `input.humanActorId` with it (`{ ...input, humanActorId }`, line 95), then appends
the proposal via `IncidentsService.appendEvent(..., actor)`, which stamps `actorType: 'human'` —
so `origin: 'workflow'` alone does **not** achieve FR-006's "attributed to workflow, not a human or
the investigating agent"; the proposal would still read as a human's own action. Fixing this
requires a real, additive code change to `RemediationService`, not just a new enum value: a
`proposeAsSystem(slug, incidentId, systemActorId, input)` method (mirroring
`IncidentsService.appendSystemEvent`'s existing `actorType: 'system'` path exactly, the same
human/system split every other system-originated timeline entry in this codebase already uses)
that calls `appendSystemEvent` instead of `appendEvent`. `RemediationController`'s own inline
`origin?: 'war-room' | 'edge'` type (`remediation.controller.ts:15`, senior review S9) is updated
in the same change so the two copies of this union don't diverge.

**On the SimulationWriteAdapter — corrected (senior review M1), safety re-verified not
re-asserted**: the first draft's research.md claimed a workflow action step with no real ticketing
adapter registered would fail "cleanly" at execution with a "no adapter" outcome. That's factually
wrong: `RemediationService` registers `SimulationWriteAdapter` as a catch-all
(`supports(_actionType) { return true; }`, `libs/remediation/src/simulation-adapter.ts:15`) — it is
"the ONLY adapter registered" today by the module's own header comment, and it matches *any*
`actionType`, so an approved workflow action step **executes**, via simulation. This is NOT a
mislabeled/fabricated real write: the simulation adapter's own `execute()` returns a deterministic
result explicitly prefixed `"[simulated] would execute ..."` and the module header states this is
"the ONLY adapter registered... performs NO real side effect" by design (feature 007) — the same
dry-run-by-default behavior every other remediation action in this codebase already has outside a
real, egress-enabled write adapter. So the safety property (no unattended, unlabeled real external
write) genuinely holds — but the *reason* is "the platform already defaults every remediation to
simulation," not "an unrecognized actionType fails safely," and the timeline UI/copy for a
workflow-originated action step's outcome must say "simulated" honestly (reusing the adapter's own
`simulated: true`/`"[simulated] ..."` output verbatim) rather than implying a real ticket was
created — a UI-copy requirement now made explicit rather than left to be assumed correct by an
inaccurate mental model of the failure mode.

## Idempotency (senior review S2)

A `stage.changed` append is human-originable and the Landfall trigger is an OR over two conditions
(see above) — either could in principle fire step-execution twice for one incident+stage. Mirrors
`OrgMemoryExtractionService`'s own solved version of this exact problem
(`memory.extraction.started`/`completed` markers + an OCC claim,
`org-memory-extraction.service.ts:120-148`): `WorkflowStepRunnerService` appends a
`workflow.steps.started {stage}` marker via an OCC-guarded append (append-and-retry-on-conflict,
the same idiom) before running any step for a given incident+stage pair, and skips execution if
one already exists — one real, small, precedented mechanism reused, not invented fresh.

## RLS (senior review S6)

Reading `Organization.workflowConfig` MUST go through the tenant-scoped resolver
(`resolveTenantIdBySlug` / the existing `orgByTenantId`-shaped helpers already used throughout
`incidents.service.ts`/`org-memory-extraction.service.ts:222-225`'s own documented FORCE RLS
caution) — a bare `organization.findUnique({where: {id}})` matches zero rows under FORCE RLS, the
same class of bug this session's own memory file (`rls_bypass_dev_superuser.md`) already tracks as
a recurring trap in this codebase.
