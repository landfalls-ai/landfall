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

One new small, read-only capability is introduced, living on `TenantCredentialResolver`
(`apps/core-api/src/signals/tenant-credential-resolver.ts` — the class that already owns
`ConfigStore` access and the existing 60s-TTL cache convention), per research.md R1
(corrected during senior design review — the original draft's proposed home,
`SignalsService` alone, has no DI path to `ConfigStore`):

```
TenantCredentialResolver.isSandboxConnection(
  tenantId: string,
  source: string,          // a SIGNALS source name, e.g. 'cloudwatch' — internally mapped
                            // via SOURCE_TO_INTEGRATION to the INTEGRATION id ('aws') the
                            // config store actually keys rows by
  connectionId?: string,   // when the caller already knows which connection a read targets
): Promise<boolean>
```

- **Input**: tenant id, a signals source name, and optionally the specific connection id a
  read is addressed to.
- **Output**: `true` only if the resolved connection (the named `connectionId`, or the
  org's sole configured connection for that source when unambiguous) has a non-empty
  `endpoint` override configured; `false` in every other case, including "no connection",
  "lookup failed", "field absent", and "more than one connection exists and none was named"
  (fail-closed on ambiguity, mirroring `inferConnection`'s existing FR-042c posture
  elsewhere in this codebase).
- **Side effects**: none. Reads non-secret config only, through a NEW cache entry on
  `TenantCredentialResolver` mirroring its existing `sourceCache`/`connectionsCache`
  pattern (same `CREDENTIAL_CACHE_TTL_MS` = 60s) — required, not incidental: the
  underlying `connectionsFor` lookup this builds on is uncached today (research.md R1).
- **Exposure**: `SignalsService` gains a thin pass-through method of the same name/shape,
  backed by a newly-injected `TenantCredentialResolver` (zero new module import —
  `SignalsModule` already imports `TenantSignalsModule`). `DashboardsEngine` injects
  `TenantCredentialResolver` directly for the same zero-new-import reason
  (`DashboardsModule` already imports `TenantSignalsModule` too).

No state transitions, no validation rules beyond "fail closed on ambiguity," and no
relationships to model — this is a pure derived boolean over existing configuration.
