# Contract: remediation REST surface after this feature

Base: `/o/:slug/incidents/:incidentId/remediation`, guards unchanged
(`SessionAuthGuard`, `PoliciesGuard`, member permission on the organization).

| Route | Before | After |
|---|---|---|
| `POST proposals` | 201, appends `remediation.proposed` | unchanged |
| `GET proposals` | list of reduced states grouped by track | unchanged; states may now be `applied-externally` |
| `GET tracks` | dual-track projection | unchanged; lane `status` may be `applied-externally` |
| `POST proposals/:id/approve` | 202, appends `remediation.approved`, emits `agent_action.approved` | **410 Gone**, body below, appends nothing, emits nothing |
| `POST proposals/:id/execute` | 202, runs an adapter, appends `remediation.executing/executed/failed` | **410 Gone**, body below, appends nothing |

410 body:

```json
{
  "error": "remediation_not_executable",
  "message": "Landfall suggests remediations but does not approve or run them. Apply the change outside Landfall and record it on the Remediation widget."
}
```

The `ApproveBody.override` field and the api-key issuer check that guarded it are gone.

## Recording "applied externally"

Unchanged route: `POST /o/:slug/incidents/:incidentId/events` with
`{ type: 'remediation.applied-externally', expectedSeq, payload: { sourceSeq, remediationId?, note? } }`.
`remediationId` is new-but-optional: sent for track suggestions so the reducer and the seq-keyed
projection agree. Human sessions only (existing `HUMAN_ONLY_EVENT_TYPES` rule).

## Read-only connector (`libs/mcp-gateway`)

`PendingDecisionView`: `state: 'suggested'`, `actionableIn: 'outside-landfall'`; `whatItWouldDo`
and `whatItWouldAffect` unchanged. The connector instructions say a suggestion is applied by a
human outside Landfall and is never approved from the connector.

## Removed configuration

`REMEDIATION_ALLOW_PROD` (was read only by the AWS write adapter).
