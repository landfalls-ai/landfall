# Data Model: Explicit no-connection outcome for remediation execution

No database migration. No new persisted entity — this feature reads the same `integration_configs`
rows (migration `0022`, feature 046) that already store each organization's AWS connection(s), via
the existing `ConfigStore.list()`. What follows are the runtime types this feature introduces or
changes, all additive.

## `RemediationStatus` (existing, extended — `libs/remediation/src/types.ts`)

| Before | After |
|---|---|
| `'proposed' \| 'approved' \| 'executing' \| 'executed' \| 'failed'` | adds `'no-connection'` |

`'no-connection'`: an approved, AWS-shaped action that could not execute because the organization's
AWS connection could not be resolved to exactly one usable connection. Structurally distinct from
`'executed'` (nothing ran, real or simulated) and from `'failed'` (a real adapter attempted the
action and it errored) — the three are never conflated.

## `ConnectionRefusalReason` (new — `libs/remediation/src/types.ts`)

```ts
export type ConnectionRefusalReason = 'not-configured' | 'ambiguous' | 'unknown-connection';
```

A deliberate, minimal duplicate of `@landfall/integrations`' `ConnectionResolution['status']` minus
`'ok'` (research.md R2) — pinned to stay a subset by a structural unit test, not by import.

| Value | Meaning | Source (mirrors) |
|---|---|---|
| `not-configured` | No AWS connection exists for this organization. | `ConnectionResolution` `{status: 'not-configured'}` |
| `ambiguous` | Two or more AWS connections exist and none was named. | `ConnectionResolution` `{status: 'ambiguous', candidates}` |
| `unknown-connection` | A specific connection was named (via `RemediationState.connectionId`) but does not exist. | `ConnectionResolution` `{status: 'unknown-connection', requested}` |

## `RemediationState` (existing, extended — `libs/remediation/src/types.ts`)

| Field | Type | Notes |
|---|---|---|
| `connectionReason` | `ConnectionRefusalReason?` | New, optional. Present only when `status === 'no-connection'`. |
| `connectionId` | `string?` | New, optional. The AWS connection this proposal names, if any — additive on `ProposalInput` too (see below); unset means "resolve unnamed." Not exposed by any UI in this increment (no picker exists yet); the mechanism exists so the `unknown-connection` reason is genuinely reachable and testable, not dead code. |

## `ProposalInput` (existing, extended — `libs/remediation/src/types.ts`)

| Field | Type | Notes |
|---|---|---|
| `connectionId` | `string?` | New, optional, additive — mirrors how `dryRunPreview`/`origin` already exist on this interface without every caller setting them. Threaded through `proposedEvent()`'s payload the same way `track`/`kind` were added in feature 027 (additive fields on the existing `remediation.proposed` event, not a new event). |

## `remediation.proposed` event payload (existing event type, one additive field — `libs/remediation/src/events.ts`)

| Field | Type | Notes |
|---|---|---|
| `connectionId` | `string?` | New. Threaded from `ProposalInput.connectionId` (feature 027 precedent: additive fields on this same event, e.g. `track`/`kind`). `reduceRemediation`'s existing `proposed` case MUST read this into `state.connectionId` — it is the only place `state.connectionId` is ever set, and `execute()`'s gating check (data-model.md "Remediation execution gating" step 2a) reads `state.connectionId`, not the payload directly. |

## `remediation.failed` event payload (existing event type, additive payload fields — `libs/remediation/src/events.ts`)

| Field | Type | Notes |
|---|---|---|
| `connectionReason` | `ConnectionRefusalReason?` | New. Present only for a no-connection outcome; absent for a genuine adapter-reported failure (unchanged from today). |
| `connectionId` | `string?` | New. The requested connection, if the proposal named one and it was not found. |
| `reason` | `string` | Unchanged field, unchanged meaning — for a no-connection outcome, populated from `describeResolution()` (feature 046), so every existing consumer reading `.reason` as display text is unaffected. |

No new event type (`REMEDIATION_EVENT_TYPES` is unchanged). No new `AdapterResult` shape — the
no-connection path never reaches adapter construction, so `AdapterResult` is not involved at all.

## Downstream projections (existing types, each verified against real code — research.md R5)

| Consumer | File | Change |
|---|---|---|
| War-room chat feed | `apps/web/src/features/warroom/remediationStatus.ts` | `RemediationStage` gains `'no-connection'`; the `'remediation.failed'` case checks `p.connectionReason`. |
| War-room chat feed (inline note) | `apps/web/src/features/warroom/messageRenderers.tsx` | A third `mine === 'no-connection'` branch alongside the existing `'executed'`/`'failed'` notes. |
| Postmortem | `libs/scribe/src/postmortem.ts` | `RemediationLedgerEntry.status` gains `'no-connection'`; the `'remediation.failed'` case-handler checks `p.connectionReason`; `buildSummary()` tallies it distinctly from `failed`. |
| Manager brief | `libs/mcp-gateway/src/brief.ts`, `apps/core-api/src/mcp-gateway/incident-reader.ts` | `BriefInput.remediation` gains `noConnectionCount`; `deriveContainment` gains a branch reporting it rather than falling through to `state: 'unknown'`. |
| Dual-track projection | `libs/dual-track/src/types.ts`/`tracks.ts` | **No change** — `TrackProposal.status: RemediationStatus \| 'superseded'` already re-exports the union; propagates automatically. |

## Remediation execution gating (runtime shape, not persisted — `apps/core-api/src/remediation/remediation.service.ts`)

`RemediationService.execute()`'s existing sequence (guard → adapter selection → adapter execution)
gains one step, inserted between guard and adapter selection, and ONLY for AWS-shaped action types:

1. `canExecute` runs exactly as today (unchanged).
2. If `supportsAwsAction(state.actionType)` (existing pure function, `@landfall/remediation`):
   a. `resolveConnection('aws', await this.configStore.list(tenantId), state.connectionId)`
      (`@landfall/integrations`, existing pure function).
   b. If the result is `{status: 'ok', ...}`, proceed exactly as today (adapter selection,
      unaffected — story #290, whenever it lands, changes what happens inside this branch, not
      whether it is reached).
   c. If the result is any refusal, append a `connectionRefusedEvent()` (new builder) to the
      timeline and return `{remediationId, status: 'no-connection', reason, connectionReason}` —
      no adapter is selected or constructed.
3. If the action type is not AWS-shaped, behavior is completely unchanged (falls through to
   `SimulationWriteAdapter` exactly as today).

No new entity is introduced by this shape — it is a per-call value, never persisted beyond the one
timeline event it appends.
