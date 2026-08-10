# Data Model: Record which organization connection executed an approved action

No database migration. No new persisted entity — this feature reads the same `integration_configs`
rows (migration `0022`, feature 046) that already store each organization's AWS connection(s), via
the existing `ConfigStore.list()`. What follows are the runtime types this feature introduces or
changes, all additive.

## `ExecutionConnectionProvenance` (new — `libs/remediation/src/types.ts`)

```ts
export interface ExecutionConnectionProvenance {
  connectionId: string;
  /** Human-meaningful name, mirrors StoredIntegration.label. Never a raw identifier
   * presented as if it were a name (FR-009 / the existing identity guardrail). */
  label?: string;
  /** Present only when derivable from the connection's own stored, non-secret
   * roleArn without a network call (research.md R2). Absent for a keys-mode
   * connection — never fabricated. */
  accountId?: string;
}
```

## `remediation.executing` / `remediation.executed` event payloads (existing event types, one additive field each — `libs/remediation/src/events.ts`)

| Field | Type | Notes |
|---|---|---|
| `connection` | `ExecutionConnectionProvenance?` | New. Present only for a real (non-simulated) execution against a resolved AWS connection. Absent for a deliberate dry-run (`SimulationWriteAdapter`) and absent on every event recorded before this feature. |

`executingEvent()` and `executedEvent()` both gain this as their new final parameter, defaulting to
`undefined` — every existing call site that does not pass one continues to produce the exact same
payload shape as today.

## `RemediationState` (existing, extended — `libs/remediation/src/types.ts`)

| Field | Type | Notes |
|---|---|---|
| `connection` | `ExecutionConnectionProvenance?` | New, optional. Carried from the `executing`/`executed` event payload by `reduceRemediation()`. Does **not** affect `status` — unlike sibling story #292's `connectionReason`/`'no-connection'` addition, this field is pure metadata alongside the existing `executed`/`failed` statuses. |

## Downstream projections (existing types, each verified against real code — research.md R4)

| Consumer | File | Change |
|---|---|---|
| Postmortem | `libs/scribe/src/postmortem.ts` | `RemediationLedgerEntry` gains `connection?: ExecutionConnectionProvenance`-shaped fields, read from `p.connection` in the existing `'remediation.executed'` case-handler; the existing timeline text line gains an additional clause when present and the execution was not simulated. |
| Manager brief | `libs/mcp-gateway/src/brief.ts`, `apps/core-api/src/mcp-gateway/incident-reader.ts` | The existing `executedCount > 0` containment-detail sentence (`deriveContainment`) optionally names the connection/account when the underlying execution's provenance is known — no new `BriefInput` field; this rides the existing detail-string construction. |

## Remediation execution provenance capture (runtime shape, not persisted — `apps/core-api/src/remediation/remediation.service.ts`)

For a real, non-simulated execution against an AWS-shaped action with a resolved (`'ok'`) connection:

1. From the SAME `ConfigStore.list(tenantId)` read used for connection resolution (shared with
   sibling story #292 where it has landed — research.md R1), find the row matching the resolved
   `connectionId`.
2. Build `{connectionId, label: row.label, accountId: row.nonSecrets.roleArn ?
   accountIdFromArn(row.nonSecrets.roleArn) : undefined}`.
3. Pass this object as the new final argument to `executingEvent()` and, on success, `executedEvent()`.

No new entity is introduced by this shape — it is a per-call value, captured once and appended to the
timeline, never re-derived or persisted separately.
