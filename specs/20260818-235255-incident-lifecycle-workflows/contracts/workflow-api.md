# Contract: Workflow configuration + execution surface

## `GET /o/:slug/workflow-config`

Returns the org's `WorkflowConfig` (data-model.md), or an empty/default shape (`{stages: {}}`) if
`Organization.workflowConfig` is `null` — never a 404, so the settings UI (User Story 5) has
something to render on first visit. `RequirePermission('admin', ...)` — same admin-only bar as
`org-memory-admin.controller.ts` and the existing SSO config surface, since this is org-wide
behavior configuration, not a per-member preference.

## `PUT /o/:slug/workflow-config`

Body: the full `WorkflowConfig`. Validated server-side (data-model.md's Validation section) before
persisting — an `integrationId` that doesn't match a real adapter, or a query step against a
non-context-source-shaped capability, is a 400, not silently accepted and silently never-runnable.
Admin-only, same guard as the GET.

**Not a PATCH**: the settings UI (User Story 5) always sends the complete config, matching the
existing `IntegrationConfigValues` save pattern (`useIntegrations.ts`'s `save()`) rather than
inventing a partial-update semantics this feature doesn't need.

## Stage advance: reuses the existing generic append endpoint

**No new endpoint.** `POST /o/:slug/incidents/:id/events` with
`{ type: 'stage.changed', payload: { stage: 'converging' } }` — the same endpoint every other
timeline event (including `status.changed`) already goes through. `'stage.changed'` is added to
`HUMAN_ONLY_EVENT_TYPES` (research.md R2), so this inherits the existing edge/guest 403 gate for
free.

## Step execution: fire-and-forget, triggered off the append path

**New internal service**, no new public endpoint. `WorkflowStepRunnerService` is invoked
fire-and-forget (same idiom as the Grandbo feature's "fire-and-forget citation write," and
structurally the same shape as the already-inline resolved-email hook in
`IncidentsService.appendEventInTx`) from two places:

1. After a `stage.changed` append lands (Converge/Mitigate steps).
2. After a `status.changed` append lands with a terminal status (Landfall steps) — reusing the
   exact same "is this the transition into resolved/closed" check `appendEventInTx` already
   performs for the resolved-email hook, not a second parallel check.

**Contract**: `WorkflowStepRunnerService.runStage(tenantId, incidentId, stage, alertSource): void`
— fire-and-forget (the caller does not await it as part of the HTTP response), reads the org's
`workflowConfig`, filters to steps for `stage` whose `triggerSourceScope` is absent or matches
`alertSource`, and per matching step:

- **Query step**: looks up the plugin registry (research.md R5) for `integrationId`; if absent
  (not agent-readable), posts a finding recording that unavailability (FR-010) rather than
  attempting the call; if present, queries and posts a finding attributed
  `{source: 'workflow', stage, stepId}` (FR-006), or posts a failure finding on error (FR-007) —
  either way, never throws out of `runStage` for one step's failure (each step's own try/catch).
- **Action step**: calls `RemediationService.propose(...)` with `origin: 'workflow'`
  (data-model.md) — creates the pending approval and returns; execution only ever happens later,
  through the existing human-approval path (FR-008/FR-009). If the integration's ticketing
  capability has no connected instance (FR-010), the step is skipped with the same
  unavailability-finding pattern as the query-step case, rather than creating a proposal doomed to
  fail adapter selection.

## Landfall stage's two built-in steps

Not configured against any `integrationId` — they are platform-internal, always-available toggles
in the `StageConfig` for `'landfall'` specifically:

```ts
export interface LandfallStageConfig extends StageConfig {
  postmortemPrompt: boolean;   // surface/link the existing on-demand postmortem draft (no new call)
}
```

The org-memory half of User Story 4 is deliberately **not** a config field at all — it is
always-on, informational copy in the Landfall stage's settings view ("org memory updates
automatically when this incident closes — nothing to configure here"), not a checkbox. A toggle
that doesn't actually toggle anything (FR-012 forbids this feature from gating the existing
extraction listener, which runs regardless) would be a fake affordance; static text is the honest
representation of "this already happens."
