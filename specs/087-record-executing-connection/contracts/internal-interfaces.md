# Contracts: Internal Interfaces

This feature exposes no new HTTP route, no new event type, no new realtime message, and no
CLI/MCP surface addition. The existing remediation `propose`/`approve`/`execute`/`list` REST
endpoints keep their existing routes; `execute`'s response and the incident timeline's
`remediation.executing`/`remediation.executed` events gain one new, additive, optional field. The
contract that changes is internal, between in-process functions/classes.

## `executingEvent()` / `executedEvent()` (existing functions, extended signature — `libs/remediation/src/events.ts`)

```ts
// Before
export function executingEvent(remediationId: string, version: string, adapterId: string, executor: string, at: string): BuiltEvent
export function executedEvent(remediationId: string, version: string, adapterId: string, result: AdapterResult, executor: string, at: string): BuiltEvent

// After
export function executingEvent(remediationId: string, version: string, adapterId: string, executor: string, at: string, connection?: ExecutionConnectionProvenance): BuiltEvent
export function executedEvent(remediationId: string, version: string, adapterId: string, result: AdapterResult, executor: string, at: string, connection?: ExecutionConnectionProvenance): BuiltEvent
```

- **Postcondition**: when `connection` is provided, the returned payload includes `connection:
  {connectionId, ...(label ? {label} : {}), ...(accountId ? {accountId} : {})}`; when omitted, the
  payload is byte-identical to today.
- **Callers**: `RemediationService.execute()` only. Every other existing call site (if any exist in
  tests) continues to compile and behave identically by omitting the new optional parameter.
- **Backward compatibility**: purely additive — no existing caller is required to change.

## `RemediationService.execute()` (existing method, extended internal behavior — `apps/core-api/src/remediation/remediation.service.ts`)

- **New behavior**: immediately before calling `executingEvent()`, if the action is AWS-shaped
  (`supportsAwsAction(state.actionType)`) and the connection resolution for this call is `{status:
  'ok', connectionId}` (from the SAME resolution sibling story #292 performs, or, absent that
  story, a resolution this feature's own task adds at the same point), look up that connection's
  `label`/`nonSecrets.roleArn` from the already-fetched `ConfigStore.list(tenantId)` result and build
  an `ExecutionConnectionProvenance`. Pass it to `executingEvent()`, and, on a successful adapter
  result, to `executedEvent()` as well.
- **Unchanged**: for a non-AWS-shaped action (reaches `SimulationWriteAdapter`), no `connection` is
  ever passed — a deliberate dry-run has no real connection to attribute.
- **Backward compatibility**: `execute()`'s public signature and REST response shape are unchanged
  except for the new optional field appearing in the response and the appended event's payload.

## `reduceRemediation()` (existing function, extended — `libs/remediation/src/state-machine.ts`)

- **New behavior**: in the `executing`/`executed` cases, if `p.connection` is present and shaped like
  `ExecutionConnectionProvenance`, sets `state.connection = p.connection`. Does not alter `state.status`
  in any way.
- **Unchanged**: every event recorded before this feature (no `connection` field) leaves
  `state.connection` unset — read as "unknown" by every downstream consumer, never as a fabricated
  value (FR-005/SC-005).

## `AdapterResult`, `WriteAdapter` port, `SimulationWriteAdapter`, `AwsRemediationAdapter` (`libs/remediation/src/adapter.ts`, `types.ts`, `simulation-adapter.ts`; `apps/core-api/src/remediation/aws-remediation-adapter.ts`) — unchanged

None of these are touched by this feature. Connection provenance is captured and attached entirely
in `RemediationService`, one layer above adapter construction/execution (research.md R3) — no adapter
gains new knowledge of "which connection" it is being invoked with beyond what it already needs to
perform the action.
