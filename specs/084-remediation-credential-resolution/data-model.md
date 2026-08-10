# Data Model: Per-Organization Remediation Write Credentials

No database migration. No new persisted entity — this feature reads the same
`integration_configs` rows (migration `0022`, feature 046) that already store each organization's
AWS connection(s). What follows are the runtime types this feature introduces or changes.

## `AwsCredentialResolution` (new, additive — `apps/core-api/src/signals/tenant-credential-resolver.ts`)

The result of resolving one organization's AWS credentials for the write path, returned by the
new `TenantCredentialResolver.resolveAwsCredentials()` method (research.md R1).

| Field | Type | Notes |
|---|---|---|
| `status` | `'ok'` \| `RefusedSource['status']` | Reuses the exact status union `SourceResolution` already defines (`not-configured`, `ambiguous`, `unknown-connection`, `unknown-source`, `invalid-config`, `unknown-account`). |
| `connectionId` | `string` | Present only when `status === 'ok'`. The connection actually used. |
| `config.region` | `string` | Present only when `status === 'ok'`. |
| `config.endpoint` | `string?` | Present only when `status === 'ok'`. Unset ⇒ real AWS (unchanged existing meaning from `AwsAdapterConfig.endpoint`). |
| `credentials.accessKeyId` | `string` | Present only when `status === 'ok'`. |
| `credentials.secretAccessKey` | `string` | Present only when `status === 'ok'`. |
| `credentials.sessionToken` | `string?` | Present only when `status === 'ok'` **and** the connection is `role`-mode (STS AssumeRole). New field — did not exist on the pre-existing `AwsAdapterConfig`. |
| `reason` | `string` | Present only when `status !== 'ok'`. Human-readable refusal reason, from the existing `describeResolution()`. |

Lifetime: never persisted. Held only for the duration of one `execute()` call, then discarded.
Cached in-process for `CREDENTIAL_CACHE_TTL_MS` (60s, unchanged) under the resolver's existing
`cache` map — not a new cache.

## `AdapterContext` (existing, unchanged — `libs/remediation/src/adapter.ts`)

No field changes. `tenantId` already exists on this interface (feature 007) and is already
threaded to `AwsRemediationAdapter.execute()`; this feature is what finally makes that field get
*read*.

## `AwsAdapterConfig` (existing — `apps/core-api/src/remediation/aws-remediation-adapter.ts`)

| Change | Before | After |
|---|---|---|
| `sessionToken` | absent | new optional field `sessionToken?: string`, carried alongside `accessKeyId`/`secretAccessKey` so STS AssumeRole's short-lived triple survives the write path (research.md R1). |
| Construction lifetime | one instance for the process lifetime, built from `AppConfigService.aws` at `RemediationService` construction | one **fresh instance per `execute()` call**, built from that call's resolved per-tenant credentials (research.md R2); `execute()`'s own signature is unchanged. |

## Remediation write-adapter selection (runtime shape, not persisted)

`RemediationService.execute()`'s adapter array is no longer a constructor-time field
(`this.adapters`); it is built fresh per call, per `tenantId`, following `CommsService
.adaptersFor(slug)`'s existing shape:

1. Resolve `TenantCredentialResolver.resolveAwsCredentials(tenantId, connectionId?)`.
2. If `ok`, the call's candidate adapters are `[new AwsRemediationAdapter(<this call's resolved
   credentials>), new SimulationWriteAdapter()]`.
3. If not `ok` **and** the action type is one `supportsAwsAction` would have claimed, the call
   fails closed with the resolution's `reason` (research.md R3) rather than falling through to
   simulation.
4. If not `ok` and the action type is not an AWS action type, behavior is unchanged (falls through
   to `SimulationWriteAdapter` exactly as today, for action types with no real adapter at all).

No new entity is introduced by this shape — it is a per-call value, never persisted.
