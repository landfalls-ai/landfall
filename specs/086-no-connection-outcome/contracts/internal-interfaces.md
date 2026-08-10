# Contracts: Internal Interfaces

This feature exposes no new HTTP route, no new event type, no new realtime message, and no
CLI/MCP surface addition. The existing remediation `propose`/`approve`/`execute`/`list` REST
endpoints keep their existing routes and JSON shapes; `execute`'s response gains one new possible
`status` value (`'no-connection'`) and, when present, `reason`/`connectionReason` fields — additive,
not breaking, and covered by SC-003's "existing simulation-path test(s) pass unmodified." The
contract that changes is internal, between in-process functions/classes.

## `RemediationService.execute()` (existing method, extended behavior — `apps/core-api/src/remediation/remediation.service.ts`)

Signature unchanged: `execute(slug: string, incidentId: string, executor: string, remediationId: string)`.

- **New precondition check**: after `canExecute` passes and before adapter selection, if
  `supportsAwsAction(state.actionType)` is true, the organization's AWS connection is resolved via
  `resolveConnection('aws', <stored connections>, state.connectionId)`.
- **New postcondition**: when that resolution is not `{status: 'ok'}`, returns
  `{remediationId, status: 'no-connection', reason: string, connectionReason: ConnectionRefusalReason}`
  and appends exactly one `remediation.failed` event (via `connectionRefusedEvent()`) to the
  timeline — no adapter is constructed, no AWS SDK call is made.
- **Unchanged**: every other return shape (`rejected` from the guard, `executed`, `failed` from a
  real adapter or from an action type no adapter supports) is byte-identical to today.
- **Backward compatibility**: an existing caller reading only `status === 'executed'` continues to
  work; a caller that previously could not distinguish a no-connection organization's response from
  a deliberate dry-run now can, without any caller-side change required to keep functioning (though
  every renderer listed in `data-model.md` is updated to actually show the distinction, per FR-007).

## `connectionRefusedEvent()` (new function — `libs/remediation/src/events.ts`)

```ts
export function connectionRefusedEvent(
  remediationId: string,
  version: string,
  connectionReason: ConnectionRefusalReason,
  reason: string,
  connectionId: string | undefined,
  executor: string,
  at: string,
): BuiltEvent
```

- **Postcondition**: returns `{type: REMEDIATION_EVENT_TYPES.failed, payload: {remediationId,
  version, reason, connectionReason, ...(connectionId ? {connectionId} : {}), executor, at}}` — the
  SAME event type `failedEvent()` already produces, with two additive optional fields. `reason` is
  always present (from `describeResolution()`), matching the existing `failed` event's shape exactly
  so a pre-feature consumer reading only `.reason` is unaffected.
- **Callers**: `RemediationService.execute()` only, in the new no-connection branch.

## `reduceRemediation()` (existing function, extended — `libs/remediation/src/state-machine.ts`)

- **New behavior**: in the `REMEDIATION_EVENT_TYPES.failed` case, if `p.connectionReason` is a
  recognized `ConnectionRefusalReason`, sets `state.status = 'no-connection'` and
  `state.connectionReason = p.connectionReason` (plus `state.connectionId` if present) instead of
  `state.status = 'failed'`.
- **Unchanged**: every event recorded before this feature (no `connectionReason` field present) and
  every genuine adapter-reported failure (which never sets `connectionReason`) continues to reduce
  to `state.status = 'failed'` exactly as today — replay-safe by construction.

## `resolveConnection()` / `describeResolution()` (existing, unchanged — `libs/integrations/src/connection-resolver.ts`)

No change. This feature is a new caller, from `apps/core-api/src/remediation/remediation.service.ts`,
alongside the existing caller in `apps/core-api/src/signals/tenant-credential-resolver.ts`. Both
callers pass `'aws'` as the AWS integration id — the same literal `SOURCE_TO_INTEGRATION.cloudwatch`
already resolves to (`apps/core-api/src/signals/tenant-credential-resolver.ts:52`) — so both name
the same connections.

## `WriteAdapter` port, `selectAdapter`, `SimulationWriteAdapter`, `AwsRemediationAdapter` (`libs/remediation/src/adapter.ts`, `simulation-adapter.ts`; `apps/core-api/src/remediation/aws-remediation-adapter.ts`) — unchanged

None of these are touched by this feature. The no-connection branch returns before any of them are
reached; the deliberate-dry-run path (an action type with no real adapter) reaches
`SimulationWriteAdapter` exactly as it does today, for exactly the same reason it does today.
