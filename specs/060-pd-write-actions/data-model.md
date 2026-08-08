# Phase 1 Data Model: PD incident create/ack/resolve from the room (approval-gated)

No migration, no new Prisma model, no new timeline event type. Every shape
below is either a reused existing type (unchanged) or a new, pure in-memory
adapter-level type.

## Reused types (no change)

- **`ProposalInput` / `RemediationState` / `AdapterResult` / `GuardDecision`**
  (`libs/remediation/src/types.ts`) — this feature's proposals are ordinary
  `ProposalInput`s with new `actionType` values (below); nothing about the
  state machine, guard, or event shape changes.
- **`WriteAdapter`** (`libs/remediation/src/adapter.ts`) — the port this
  feature's new adapter implements, unchanged.
- **`pagerduty.incident.linked` event payload** (`{incidentId, pdIncidentId}`,
  `apps/core-api/src/triggers/pagerduty.service.ts`) — reused verbatim as
  the linked-PD-incident fact this feature both reads (to validate an
  ack/resolve propose) and appends (on a successful create).

## New `actionType` values (flow through the existing `ProposalInput.actionType: string`)

| actionType | `params` shape | Notes |
|---|---|---|
| `pagerduty.incident.create` | `{ title: string; serviceRef: string; urgency?: 'high' \| 'low' }` | `serviceRef` is the PagerDuty service id the incident is created against. |
| `pagerduty.incident.acknowledge` | `{ pdIncidentId: string }` | `pdIncidentId` MUST match the incident's linked PD incident (validated at propose time, FR-006) — carried explicitly in `params` (not re-derived at execute time) so the approved version is bound to a specific target, consistent with `versionOf()`'s content-hash semantics. |
| `pagerduty.incident.resolve` | `{ pdIncidentId: string }` | Same as above. |

## New credential field (`libs/integrations/src/pagerduty-adapter.ts`)

### `writeApiToken`

| Field | Type | Notes |
|---|---|---|
| `writeApiToken` | `secret`, optional | Distinct from `apiToken` (read) and `webhookSecret` (inbound verification). Absent ⇒ every write method fails closed with a `write-not-configured`-shaped `AdapterResult` (never falls back to `apiToken`). |

## New adapter-level types (`apps/core-api/src/remediation/pagerduty-write-adapter.ts`)

Pure request/response shapes local to the adapter — not persisted, not
exported beyond this file's own use of `libs/integrations`' new PD write
methods.

```ts
// Inputs mirror the params shapes above; outputs map directly to AdapterResult.
interface CreateIncidentResult { pdIncidentId: string; }
```

`PagerDutyWriteAdapter.execute()` maps:
- `pagerduty.incident.create` success → `AdapterResult{ok:true, simulated:false, output: <pdIncidentId>}`, then appends `pagerduty.incident.linked{incidentId, pdIncidentId}`.
- `pagerduty.incident.acknowledge`/`.resolve` success → `AdapterResult{ok:true, simulated:false, output: <PagerDuty's own status>}`.
- Missing `writeApiToken` → `AdapterResult{ok:false, simulated:false, error:'pagerduty write credential not configured'}` (spec FR-005 — a NAMED reason, never generic).
- PagerDuty-side failure (bad id, permission, transport) → `AdapterResult{ok:false, simulated:false, error: <PagerDuty's own honest detail>}` (spec Edge Cases — never conflated with the not-configured case).

## Why no new persisted entity or event type

Every fact this feature produces — a proposal, an approval, a send outcome,
a PD-incident link — already has an existing, event-sourced home
(`remediation.*` / `pagerduty.incident.linked`). This feature's only truly
new persisted-adjacent artifact is the `writeApiToken` credential value,
which rides the existing vault-backed secret storage (feature 041) through
the existing `configSchema.fields` mechanism — no new column, no new table.
