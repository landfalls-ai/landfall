# Contracts: Durable ConfigStore + SecretsBackend (feature 041)

## 0. REST surface — **unchanged**

This feature changes **no** HTTP contract. `apps/core-api/src/integrations/integrations.controller.ts`
keeps its three routes, guards and response shapes exactly as they are:

| Route | Guard | Change |
| --- | --- | --- |
| `GET /o/:slug/integrations` | `SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('admin', …)` | none — same fields, now read from Postgres |
| `POST /o/:slug/integrations/:id/health-check` | same | none — outcome now persisted durably |
| `POST /o/:slug/integrations/:id/configure` | same | none — secrets now go to the secret manager |

The **only** externally visible behavior changes are the ones the spec requires:

- an unknown `:slug` now returns **404** instead of silently operating under a pseudo-tenant (FR-014);
- a configure whose secret write fails returns a **5xx** and persists nothing (FR-016);
- everything above survives a restart (FR-001/FR-002/US2).

## 1. `ConfigStore` — **unchanged port** (`libs/integrations/src/config-store.ts`)

Reproduced here as the contract the new implementation must satisfy verbatim. No signature changes —
that is the point of the feature (issue #120: *"Same port, so no caller changes"*).

```ts
export interface ConfigStore {
  save(tenantId: string, entry: StoredIntegrationWithSecrets): Promise<void>;
  get(tenantId: string, integrationId: string): Promise<StoredIntegrationWithSecrets | undefined>;
  /** Listing NEVER includes secret values. */
  list(tenantId: string): Promise<StoredIntegration[]>;
  /** Record a health-check outcome + time on a configured integration. No-op if not configured. */
  recordHealth(tenantId: string, integrationId: string, status: 'connected' | 'failed', at: string): Promise<void>;
}
```

### Semantics the durable implementation MUST preserve

| Operation | Contract |
| --- | --- |
| `save` | Upsert on `(tenantId, integrationId)`. Secret **values** to the secrets backend, everything else to Postgres. Secrets written **before** the row (FR-016). |
| `get` | Returns the row merged with the secret set read back from the secrets backend. **Server-side only** — no controller may return this. Throws (fails closed) if the secrets backend is unreachable (FR-015). Returns `undefined` when no row exists. |
| `list` | Reads Postgres only — **never** touches the secrets backend (FR-017). Returns `StoredIntegration[]` (no `secrets` field). |
| `recordHealth` | `updateMany` scoped to `(tenantId, integrationId)`; affects 0 rows (no-op) when the provider is not configured (FR-006). Never creates a row. |
| all | Run inside `withTenant(prisma, tenantId, tx => …)` so RLS applies; `tenantId` MUST be a real organization UUID. |

`InMemoryConfigStore` stays in `libs/integrations` for unit tests and is **not** wired in production.

## 2. `SecretsBackend` — **new port** (`apps/core-api/src/integrations/secrets-backend.port.ts`)

An abstract class (NestJS DI token pattern, mirroring `apps/core-api/src/artifacts/object-store.port.ts`).

```ts
/** Where per-tenant integration secret VALUES live. Never Postgres. */
export abstract class SecretsBackend {
  /**
   * Write (create or replace) the complete secret set for one (tenant, integration).
   * Replaces wholesale: keys absent from `secrets` are removed (FR-013).
   * Returns the backend reference (the secret name) to persist in `secret_ref`.
   * Throws on any backend failure — the caller MUST fail the configure (FR-016).
   */
  abstract put(ref: string, secrets: Record<string, string>): Promise<string>;

  /**
   * Read the complete secret set. Returns `{}` when the entry does not exist.
   * Throws on a backend/transport failure — callers MUST NOT substitute `{}`
   * and MUST NOT proceed to call an external provider (FR-015, fail closed).
   */
  abstract get(ref: string): Promise<Record<string, string>>;

  /** Remove the entry entirely. Idempotent: a missing entry is not an error. */
  abstract delete(ref: string): Promise<void>;
}

/** Tenant-scoped, collision-free secret name (data-model.md §3). */
export function secretRef(tenantId: string, integrationId: string): string {
  return `landfall/tenants/${tenantId}/integrations/${integrationId}`;
}
```

**Tenant-boundary guarantee**: the tenant id is *inside the name*, so a caller resolving tenant A's
credentials cannot address tenant B's entry (SC-004). `secretRef` is a pure function and is unit-tested
for that property (rejects a non-UUID tenant id, matching `assertTenantId`).

### Implementations

| Class | When | Notes |
| --- | --- | --- |
| `AwsSecretsManagerBackend` | default (`INTEGRATION_SECRETS_BACKEND=aws`) | `@aws-sdk/client-secrets-manager` against `AWS_ENDPOINT_URL` — LocalStack in dev/CI, real AWS Secrets Manager in prod. `put` = `CreateSecret`, falling back to `PutSecretValue` on `ResourceExistsException`; `delete` = `DeleteSecret` (`ForceDeleteWithoutRecovery` only when `NODE_ENV !== 'production'`). |
| `InMemorySecretsBackend` | tests only (`INTEGRATION_SECRETS_BACKEND=memory`) | Refuses to construct when `NODE_ENV === 'production'` (FR-012). |
| *(future)* `VaultSecretsBackend` | `INTEGRATION_SECRETS_BACKEND=vault` | Vault KV v2 at the same logical path. **Not built in this slice** — the port exists so it is a config swap, not a rewrite (research.md §1). |

## 3. Configuration (`libs/config/src/config.schema.ts`)

```ts
  // Feature 041: where per-tenant integration secret VALUES are stored. `aws` =
  // the secret manager the External Secrets ClusterSecretStore already targets
  // (LocalStack in dev/CI via AWS_ENDPOINT_URL). `memory` is TEST-ONLY and is
  // rejected when NODE_ENV=production.
  INTEGRATION_SECRETS_BACKEND: z.enum(['aws', 'memory', 'vault']).default('aws'),
  /** Name prefix for tenant integration secrets; keeps them separable in IAM policy. */
  INTEGRATION_SECRETS_PREFIX: z.string().default('landfall/tenants'),
```

Reuses the existing `AWS_ENDPOINT_URL` / `AWS_REGION` / `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`
keys — no new credential configuration. `vault` is accepted by the schema but MUST fail fast at module
init with "not implemented in this release" until the adapter lands.

## 4. Module wiring (`apps/core-api/src/integrations/integrations.module.ts`)

```ts
@Module({
  controllers: [IntegrationsController],
  providers: [
    IntegrationsService,
    SessionAuthGuard,
    { provide: SecretsBackend, useFactory: secretsBackendFactory, inject: [AppConfigService] },
    { provide: CONFIG_STORE, useClass: PrismaConfigStore },
  ],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
```

`IntegrationsService` takes `@Inject(CONFIG_STORE) private readonly store: ConfigStore` instead of
`new InMemoryConfigStore()`. Every call site of `this.store` is otherwise untouched — including feature
028's `oncall-egress` marker entry, which now durably records a tenant's real-egress opt-in.

## 5. Failure contract

| Condition | Behavior |
| --- | --- |
| Unknown org slug | `404 Not Found`; no tenant id fabricated (FR-014) |
| Secrets backend unreachable on **write** | configure fails (`5xx`); **no row written**; nothing reports configured (FR-016) |
| Secrets backend unreachable on **read** | `get()` throws; credential-consuming callers propagate the failure and perform **no** external provider call (FR-015) |
| Secrets backend unreachable, listing requested | `GET /o/:slug/integrations` still `200` — the listing never reads secrets (FR-017) |
| Database unreachable | Standard platform behavior (readiness probe fails). **No** in-memory fallback (FR-018) |
| Concurrent configure of the same provider | Unique-key upsert converges to one row, last write wins — no duplicate, no user-visible constraint error |

## 6. Explicitly out of scope

- Any new or changed REST endpoint (including "delete/unconfigure an integration" — no caller exists).
- A `delete` path on `ConfigStore` (the `SecretsBackend.delete` primitive exists for rotation cleanup).
- Purging a tenant's secret entries on organization deletion (no org-deletion path exists yet).
- Read-through caching of secret values (research.md §6).
- The Vault adapter (research.md §1) and any 033-buzz-integration keypair storage.
