# Data Model: Durable, Secret-Manager-Backed Integration ConfigStore (feature 035)

## 1. New table — `integration_configs`

One row per (tenant, integration provider). Holds everything the `ConfigStore` port persists **except**
secret values. Tenant-owned, RLS-protected with the identical `tenant_isolation` policy used by
`slo_definitions` (0011) and `incidents` (0001_init).

### Prisma model (`libs/persistence/prisma/schema.prisma`)

```prisma
/// A tenant's configuration for one integration provider (feature 035, GitHub
/// issue #120). Replaces the dev-only in-memory ConfigStore. Holds NON-SECRET
/// config + health history only: secret VALUES live in the external secret
/// manager behind the SecretsBackend port (`secretRef` names the entry) and are
/// NEVER stored in any column here. `secretKeys` records only WHICH secret
/// fields are set, so the UI can render "configured" without ever seeing a
/// value. Mutations are audited by the existing global AuditInterceptor — this
/// is admin org configuration, not an incident fact (see spec Clarifications,
/// same precedent as Organization.guestJoinEnabled / SloDefinition).
model IntegrationConfig {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)

  /// Registry id of the provider ('slack', 'pagerduty', 'datadog', …) or the
  /// feature-028 internal marker 'oncall-egress' (never a registered provider,
  /// so it can never appear in a provider listing).
  integrationId String @map("integration_id")

  configured Boolean @default(true)

  /// Non-secret wizard values, exactly as partitioned by partitionSecrets().
  nonSecrets Json @map("non_secrets")

  /// Names ONLY of the secret fields that are set — never values.
  secretKeys String[] @map("secret_keys")

  /// Name of the secret-manager entry holding this integration's secret VALUES,
  /// e.g. `landfall/tenants/{tenantId}/integrations/{integrationId}`. NULL when
  /// the provider declares no secret fields (nothing to hold).
  secretRef String? @map("secret_ref")

  configuredAt DateTime @map("configured_at") @db.Timestamptz(6)

  /// Last health-check run + outcome (feature 019d freshness input).
  lastHealthCheckAt DateTime? @map("last_health_check_at") @db.Timestamptz(6)
  lastHealthStatus  String?   @map("last_health_status") // 'connected' | 'failed'

  organization Organization @relation(fields: [tenantId], references: [id])

  @@unique([tenantId, integrationId])
  @@index([tenantId])
  @@map("integration_configs")
}
```

`Organization` gains the back-relation `integrationConfigs IntegrationConfig[]`.

### Migration `0013_integration_configs`

> Numbering note: `0012_slo_tenant_discovery` is the current head. If a concurrent branch lands another
> migration first, renumber — the content is order-independent.

```sql
-- Feature 035 (GitHub issue #120): durable per-tenant integration configuration.
-- Replaces the dev-only InMemoryConfigStore. NON-SECRET config + health history
-- only -- secret VALUES go to the external secret manager (SecretsBackend port),
-- never a column here. Tenant-scoped + RLS, identical in shape to
-- `slo_definitions` (0011) and `incidents` (0001_init).

CREATE TABLE "integration_configs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "integration_id" TEXT NOT NULL,
    "configured" BOOLEAN NOT NULL DEFAULT true,
    "non_secrets" JSONB NOT NULL,
    "secret_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "secret_ref" TEXT,
    "configured_at" TIMESTAMPTZ(6) NOT NULL,
    "last_health_check_at" TIMESTAMPTZ(6),
    "last_health_status" TEXT,

    CONSTRAINT "integration_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "integration_configs_tenant_id_integration_id_key"
  ON "integration_configs"("tenant_id", "integration_id");
CREATE INDEX "integration_configs_tenant_id_idx" ON "integration_configs"("tenant_id");

ALTER TABLE "integration_configs" ADD CONSTRAINT "integration_configs_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "integration_configs"
  ADD CONSTRAINT "integration_configs_last_health_status_check"
  CHECK ("last_health_status" IS NULL OR "last_health_status" IN ('connected', 'failed'));

-- Row-level security: identical shape to every other tenant table.
ALTER TABLE "integration_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "integration_configs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "integration_configs"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
```

**No backfill.** The previous store was in-memory and never persisted anything, so there is no prior
state to migrate (spec Clarifications). The table starts empty in every environment.

## 2. Field mapping — `StoredIntegrationWithSecrets` ↔ row + secret set

The port's shape (`libs/integrations/src/config-store.ts`) is unchanged. This is how it splits:

| Port field | Lives in | Notes |
| --- | --- | --- |
| `integrationId` | column `integration_id` | part of the unique key |
| `configured` | column `configured` | |
| `nonSecrets` | column `non_secrets` (JSONB) | already partitioned by `partitionSecrets()` |
| `secretKeys` | column `secret_keys` (TEXT[]) | **names only** |
| `configuredAt` | column `configured_at` | ISO string in the port ↔ timestamptz in the DB |
| `lastHealthCheckAt` | column `last_health_check_at` | `undefined` when never checked |
| `lastHealthStatus` | column `last_health_status` | `'connected' \| 'failed'` |
| `secrets` | **secret manager only** | keyed by `secret_ref`; never a column |

`redact()` stays the last line of defense on anything returned; `list()` builds `StoredIntegration`
(no `secrets` field at all) straight from columns and never calls the secrets backend.

## 3. Secret-manager entry

- **Name**: `landfall/tenants/{tenantId}/integrations/{integrationId}` (stored in `secret_ref`).
- **Value**: a JSON object `{ "<secretKey>": "<value>", … }` — the port's `secrets` map verbatim.
- **Lifecycle**: created on first configure; replaced wholesale on re-configure (so removed keys vanish
  atomically — FR-013); read only by server-side credential resolution; never listed by any HTTP path.
- **Empty case**: a provider whose schema declares no secret fields (or whose secret values are all
  empty/whitespace) gets `secret_ref = NULL` and **no** secret-manager entry.

## 4. Write order (why configure is safe)

1. Resolve the org → real tenant UUID, or **404** (FR-014).
2. Validate + partition config (unchanged: `validateConfig`, `partitionSecrets`).
3. **Write the secret set** to the secrets backend. On failure → the whole request fails, no row is
   written, nothing claims to be configured (FR-016).
4. **Upsert the row** inside `withTenant(...)` on the `(tenant_id, integration_id)` unique key
   (FR-005, converges under concurrent writes).

Read of health (`recordHealth`) is an `updateMany` filtered by `(tenant_id, integration_id)` so an
unconfigured provider is a genuine no-op (FR-006) with no upsert side effect.

## 5. Entities not stored here

- **Secret values** — external secret manager only.
- **Health-check *history*** — only the last check is kept, exactly as the port defines today. A full
  history table is not in scope.
- **Per-key secret metadata** (rotation timestamps, versions) — the secret manager's own versioning
  covers this; no mirror table.
