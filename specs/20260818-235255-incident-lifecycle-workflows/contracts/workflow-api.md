# Contract: Workflow configuration + execution surface

## `GET /o/:slug/workflow-config`

Returns the org's `WorkflowConfig`, or `{stages: {}}` if `Organization.workflowConfig` is `null`.
`RequirePermission('admin', ...)`. Reads MUST go through the tenant-scoped resolver
(`resolveTenantIdBySlug`), not a bare by-id lookup — FORCE RLS returns zero rows otherwise
(data-model.md's RLS note).

## `GET /o/:slug/workflow-config/operations?integrationId=<id>`

**New, added after senior review (M6)**: the settings UI (User Story 5) needs to populate a query
step's operation picker from the target plugin's own live `operations(): OperationDescriptor[]`
(`libs/signals/src/plugins/plugin.ts:26`) — not a hardcoded list this feature invents, the same
dynamic-discovery source the investigator agent itself reads. Maps `integrationId` → signals
`source` via `INTEGRATION_TO_SOURCE` before looking up the plugin; 404 if the integration isn't
agent-readable today (research.md R5's 4-provider list) rather than returning an empty, misleading
"no operations" list.

## `PUT /o/:slug/workflow-config`

Body: the full `WorkflowConfig`. Server-side validation (data-model.md): `integrationId` must
match a real adapter id; a query step's `operation` must be in that integration's live
`operations()` list; an action step's `actionType`... **is never rejected as "invalid" today**
(data-model.md's corrected Validation section — no adapter distinguishes a real ticketing type
from any other string, since `SimulationWriteAdapter.supports()` matches everything). Admin-only.

## Stage advance: reuses the existing generic append endpoint

`POST /o/:slug/incidents/:id/events` with `{type: 'stage.changed', payload: {stage: 'converging'}}`.
`'stage.changed'` is on `HUMAN_ONLY_EVENT_TYPES` — inherits the existing edge/guest 403 gate.

## Step execution — corrected TWICE: first at senior review (M2), then again during implementation

Senior review M2 corrected the original plan's claim that the resolved-email hook's call site was
a reusable fire-and-forget precedent (it isn't — that dispatch is `await`ed, inside
`appendInternal`, post-commit). The fix proposed at that point was still a **direct call from
`IncidentsService`**, just moved to the right spot.

**That direct-call design was itself superseded during implementation.** `WorkflowsModule` needs
`IncidentsService` (to read timelines and append system events), and a direct call would require
`IncidentsModule` to import `WorkflowsModule` right back — a circular module dependency
`module-exports.spec.ts` exists specifically to catch. `OrgMemoryExtractionService` had already
solved this exact class of problem for the exact same reason (react to an incident event, without
the incident module knowing the reactor exists): it subscribes to the event bus instead of being
injected. `WorkflowStepRunnerService` follows that precedent:

```ts
// workflow-step-runner.service.ts
async onModuleInit(): Promise<void> {
  await this.bus.subscribe('landfall.events.*.incident.*', (e) => this.onEvent(e));
}
```

`incidents.service.ts` is untouched — every appended event already reaches this subject
unconditionally (`OutboxService.enqueue`, called inside `appendEventInTx` regardless of event
type), so `stage.changed` and a resolved-landing `status.changed` both arrive at this subscription
with zero new wiring on the incidents side. `effectiveStage()` (below) replaces the
`result.event`/`result.priorStatus` shape this section originally sketched — it's computed from
the `DomainEvent` the bus delivers, not threaded through `appendInternal`'s return value.

Two append paths reach `appendEventInTx` today: the public `appendEvent`/`appendInternal` path,
and `PostgresContextDriver.attemptAppend` (`apps/edge/postgres-context-driver.ts:272`), which
explicitly does not reproduce `appendInternal`'s post-commit effects (documented at that file's
own `:200-216`). This feature's workflow-step trigger only fires through the public path, same as
the resolved-email hook already only fires through it — an edge-context append does not trigger
either, consistently, not a new asymmetry this feature introduces.

**Which stage actually ran**: `runStage` is called once per append with the *effective* stage for
that specific event — `'stage.changed'` payload's own `stage` value for that event type, or
(data-model.md's OR rule) `'landfall'` when the append was a `status.changed` whose new status
newly satisfies `isResolvedStatus` and didn't before. `appendInternal` already computes exactly
this "did status newly become resolved" transition for the resolved-email hook
(`incidents.service.ts:351-352`) — the workflow trigger reuses that same computed boolean, not a
second parallel check (fixing the first draft's inaccurate citation, senior review M3).

## Query step execution — corrected signature (senior review M6)

```ts
// WorkflowStepRunnerService.runStage(slug, incidentId, stage): Promise<void>  — fire-and-forget by caller
```

Per matching, enabled query step:

1. `source = INTEGRATION_TO_SOURCE[step.integrationId] ?? step.integrationId`.
2. If `source` has no registered plugin (research.md R5 — not agent-readable today), post a
   `workflow.finding` recording unavailability (FR-010) and stop — no call attempted.
3. `ctx = await this.signals.resolveContext(slug, incidentId, WORKFLOW_SYSTEM_ACTOR)` — the same
   context-resolution `SignalsService` already exposes (`signals.service.ts:96`), giving the
   entity-derived scope a query needs.
4. `params = step.params ?? {}` (no invented default-param inference beyond what `resolveContext`
   already threads through `ctx` — keeping this feature from having to model per-plugin param
   semantics it doesn't own).
5. `result = await this.signals.invoke(source, step.operation, params, ctx, incidentId)`.
6. Post a `workflow.finding` (data-model.md) with the result, or with `{error}` on a caught
   failure — each step wrapped in its own try/catch so one step's failure never stops the others
   or throws out of `runStage` (FR-007).

## Action step execution — corrected (senior review M1, M7)

Per matching, enabled action step:

1. Build a `ProposalInput` (`actionType`, `params`, `description`, `dryRunPreview` — the last two
   templated from the step's config, same shape every existing proposal already has).
2. Call the new `RemediationService.proposeAsSystem(slug, incidentId, WORKFLOW_SYSTEM_ACTOR, {
   ...input, origin: 'workflow' })` (data-model.md — a real, additive method mirroring
   `IncidentsService.appendSystemEvent`'s `actorType: 'system'` path, NOT the existing `propose()`,
   which unconditionally stamps `actorType: 'human'`).
3. The resulting proposal is real and pending, exactly like any other remediation proposal — a
   human approves it through the existing, unmodified UI. Its eventual `execute()` runs through
   `SimulationWriteAdapter` today (no real ticketing adapter registered, FR-013) — the timeline
   entry is honestly labeled `simulated: true` / `"[simulated] would execute ..."`
   (`simulation-adapter.ts`'s own existing output), and the workflow settings UI's copy for action
   steps says so explicitly ("proposals from this step simulate until a ticketing integration is
   connected") rather than implying a real external write happens today.

## Landfall stage's built-in step

```ts
export interface LandfallStageConfig extends StageConfig {
  postmortemPrompt: boolean;   // surface/link the existing on-demand postmortem draft — no new call
}
```

The org-memory half of User Story 4 is **not** a config field — always-on, informational copy only
("org memory updates automatically when this incident closes — nothing to configure here"), since
`OrgMemoryExtractionService` already fires on `isResolvedStatus` becoming true regardless of
anything this feature does, and FR-012 forbids gating it.
