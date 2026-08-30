# Data Model: Real-Account Investigation Fidelity

No new persisted entity, table, or migration. This feature reads existing state and adds no
new state of its own.

## Entities touched (read-only)

### AWS Connection (existing — `libs/integrations`, feature 041's `integration_configs`)

Already-existing fields relevant to this feature:

| Field | Classification | Used by this feature for |
|---|---|---|
| `endpoint` | non-secret (`nonSecrets`) | Sandbox-vs-real-account detection (R1). Empty/absent ⇒ real AWS; set ⇒ LocalStack sandbox override. |
| `region`, `authMode`, `credentials`/`roleArn`/`externalId` | non-secret / secret | Unchanged — not read by this feature. |

No new field is added. No write path changes.

### Canonical Resource Handle (existing, in-memory constant — not a persisted entity)

The fixed set of demo-scenario resource keys in `live-data.ts`'s `LIVE_RESOURCES` and
`live-resource-catalog.ts`'s `METRICS`/`LOGS`. Unchanged in content; this feature changes
**when** they are consulted (gated by AWS-connection sandbox status), not their shape or
values.

### Coralogix Query Capability Descriptor (existing, in-memory constant)

`coralogix.plugin.ts`'s `query` `OperationDescriptor`. This feature adds one new
`params.example` entry (a string). No schema/type change to `OperationDescriptor` itself —
`params` is already a free-form `Record<string, string>` of hint strings.

## New capability surface (function/method, not a data entity)

One new small, read-only capability is introduced (exact placement decided in tasks.md,
per research.md R1/R3):

```
isSandboxConnection(tenantId: string, source: string): Promise<boolean>
```

- **Input**: tenant id, integration source id (`'cloudwatch'` for this feature's callers).
- **Output**: `true` only if the org's connection for that source has a non-empty
  `endpoint` override configured; `false` in every other case, including "no connection",
  "lookup failed", and "field absent" (fail-closed per spec Edge Cases).
- **Side effects**: none. Reads only already-cached, already-fetched non-secret config
  (no new external call, no secret-manager access).

No state transitions, no validation rules beyond "fail closed on ambiguity," and no
relationships to model — this is a pure derived boolean over existing configuration.
