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

**Initial value**: `stage: null` in `emptyState()`. An incident with no `stage.changed` event yet
reads as "not yet advanced past Triggered" — the UI treats `null` the same as `'triggered'`
(mirrors how `status: null` already reads as `'open'` via `isOpenStatus`'s fallback), rather than
backfilling `'triggered'` onto every historical incident's projection.

**Human-only**: `'stage.changed'` is added to `HUMAN_ONLY_EVENT_TYPES`
(`libs/contracts/src/dto/incidents.ts`) — an edge/guest-scoped principal cannot advance a stage,
same as it cannot resolve/reopen.

**Landfall reached ⇒ terminal status**: this feature does NOT introduce a separate "reached
Landfall" append. Per the spec's Assumption, Landfall is defined as coinciding with the incident's
existing terminal `status.changed` (resolved/closed) — the workflow engine listens for that
existing event, not a new one, to run Landfall-stage steps. No double-bookkeeping of "is this
incident done" across two fields.

## WorkflowConfig (tenant configuration, `Organization.workflowConfig: Json?`)

New nullable JSON column on `Organization`, following the `ssoConfig`/admission-gate precedent
(research.md R6) — NOT event-sourced, NOT a new table.

```ts
export interface WorkflowConfig {
  stages: Record<LifecycleStage, StageConfig>;
}

export interface StageConfig {
  querySteps: QueryStepConfig[];
  actionSteps: ActionStepConfig[];
}

export interface QueryStepConfig {
  id: string;              // stable id for this step (survives reordering)
  integrationId: string;   // matches IntegrationAdapter.id, e.g. 'datadog'
  triggerSourceScope?: string; // matches incident.alertSource (e.g. 'pagerduty'); absent = unscoped
  enabled: boolean;
}

export interface ActionStepConfig {
  id: string;
  integrationId: string;
  actionType: string;      // the remediation actionType this step proposes, e.g. 'ticket.create'
  triggerSourceScope?: string;
  enabled: boolean;
}
```

`stages` MAY be a partial record (an org that has only configured Converge has no key for the
other three) — absent = no steps for that stage, same as `null` overall = no configuration at all
(FR-014).

**Validation** (application-level, not a DB constraint — consistent with `ssoConfig`'s own JSON
validation being service-level): `integrationId` must reference a real adapter id; a query step's
integration must have `telemetry`/`cloud`/`source-control` capability shape (the same
context-source grouping this session's integrations-nav-docs feature just built in the app UI);
an action step's integration must expose a ticketing-shaped capability. Both are re-checked at
**run time**, not just save time (R4/R5's "no adapter/plugin registered yet" case), because a
provider can be disconnected after a step is configured (spec Edge Cases).

## WorkflowStepRun (audit trail — event-sourced, appended to the incident's own timeline)

Not a new table either — a workflow step's outcome is itself posted as a timeline finding (query
steps, FR-006) or a `remediation.proposed` event (action steps, FR-008), both using existing event
types. The only new fact threaded through is attribution:

```ts
// A query step's finding payload gains:
{ ...existingFindingPayload, source: 'workflow', stage: LifecycleStage, stepId: string }

// An action step's remediation proposal gains:
origin: 'workflow'   // new RemediationOrigin value, additive to 'war-room' | 'edge'
```

No new persisted entity — "what ran, when, its outcome" (spec's Key Entities) is answerable by
reading the incident's own timeline for `source: 'workflow'`-attributed entries, the same way every
other "what happened" question in this codebase is already answered (event-sourced truth,
Constitution Principle IV) rather than a parallel run-log table.

## RemediationOrigin (widened, `libs/remediation/src/types.ts`)

```ts
export type RemediationOrigin = 'war-room' | 'edge' | 'workflow';
```

Additive-only change (safe per the same reasoning `TriggerSourceSchema` additions in this codebase
already document: widening a union only ever admits more, no existing payload is invalidated).
