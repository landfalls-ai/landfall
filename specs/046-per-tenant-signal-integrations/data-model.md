# Data Model — 046 Per-Tenant Signal Integrations

## 1. Migration `0022_integration_connections`

One table changes. No table is added. **No credential column is added anywhere** (FR-032).

```sql
ALTER TABLE integration_configs ADD COLUMN connection_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE integration_configs ADD COLUMN label TEXT;

DROP INDEX  integration_configs_tenant_id_integration_id_key;
CREATE UNIQUE INDEX integration_configs_tenant_id_integration_id_connection_id_key
  ON integration_configs (tenant_id, integration_id, connection_id);
```

`DEFAULT 'default'` is what backfills every pre-existing row in place (FR-025). The default is then
**retained** on the column, so a writer that does not know about connections still produces a valid,
addressable row.

### Prisma model delta

```prisma
model IntegrationConfig {
  ...
  /// Which connection of this provider this row is. Reserved value 'default' is
  /// the pre-046 single connection: it names WHICH row this is, never WHICH ONE
  /// TO PICK. FR-023 forbids a stored default and no code consults it to select.
  connectionId String  @default("default") @map("connection_id")

  /// Human label ("AWS – production"). For humans only — MUST NOT be used as an
  /// identifier in the resolution path (FR-022).
  label        String?

  @@unique([tenantId, integrationId, connectionId])
}
```

## 2. Secret namespace (FR-021, research D4)

| connection | secret name |
|---|---|
| `default` | `landfall/tenants/{tenantId}/integrations/{integrationId}` ← **unchanged legacy path** |
| any other | `landfall/tenants/{tenantId}/integrations/{integrationId}/{connectionId}` |

The tenant id remains embedded in the name, so a caller resolving tenant A can never address
tenant B's entry (041's SC-004, preserved). `assertTenantId` still rejects a non-UUID tenant id, and
a new `assertConnectionId` rejects anything outside `[A-Za-z0-9_-]{1,64}` — a connection id becomes
part of a secret-manager name and must not be able to escape its path segment.

## 3. What lives where

| | Postgres (`integration_configs`) | `SecretsBackend` |
|---|---|---|
| provider id, connection id, label | ✅ | |
| `configured`, `configuredAt`, health history | ✅ | |
| non-secret config (region, endpoint, role ARN, site, auth mode) | ✅ | |
| **names** of the secret fields set | ✅ | |
| access key id, secret access key, session token, external id, API keys | ❌ **never** | ✅ |

SC-016 therefore holds **by construction**: a database dump contains no credential material because
nothing writes any (FR-032).

## 4. AWS connection shape

Non-secret (`non_secrets` JSON):

| key | required | notes |
|---|---|---|
| `authMode` | ✅ | `keys` \| `role` |
| `region` | ✅ | e.g. `us-east-1` |
| `endpoint` | | override, e.g. the LocalStack sandbox. Empty ⇒ real AWS. |
| `roleArn` | if `authMode=role` | |
| `provenance` | | `starter-sandbox` when seeded by FR-013. **Presentational only** — MUST NOT be consulted when resolving credentials (FR-013). |
| `accountId` | | recorded from `GetCallerIdentity` at verify time; used only as *evidence* for FR-042 inference. |

Secret (`SecretsBackend` only):

| key | when |
|---|---|
| `accessKeyId`, `secretAccessKey` | `authMode=keys` (also the *base* credential for `role`, when the assumer is not the platform identity) |
| `sessionToken` | optional, `authMode=keys` |
| `externalId` | optional, `authMode=role` |

## 5. Entities introduced in code (not in the database)

**`ConnectionResolution`** — the FR-023 outcome. A discriminated union with exactly four members and
no fifth; there is deliberately no "best guess" arm.

```ts
type ConnectionResolution =
  | { status: 'ok';                connectionId: string }
  | { status: 'not-configured';    integrationId: string }
  | { status: 'ambiguous';         integrationId: string; candidates: string[] }
  | { status: 'unknown-connection'; integrationId: string; requested: string };
```

`unknown-connection` is an error and **never** a fallback to another connection (FR-023), which is
also what makes FR-039/SC-024 hold: a widget naming a removed connection reports plainly and reads
nothing.

**`ResolvedRegistry`** — derived, never stored; one organization's credentialed reader at one moment.
Lifetime is FR-010's 60 seconds.

## 6. Source ↔ integration mapping

| signals `source` | integration id | capability shown when configured |
|---|---|---|
| `cloudwatch` | `aws` | AWS/CloudWatch reads |
| `datadog` | `datadog` | Datadog reads |

This map is the **only** place the two vocabularies meet. A source with no mapping, or an
integration with no connection, is not offered as a capability (FR-033) and is never queried.
