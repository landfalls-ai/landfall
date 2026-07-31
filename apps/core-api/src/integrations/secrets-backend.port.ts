// secrets-backend.port.ts — where per-tenant integration secret VALUES live
// (feature 041, GitHub issue #120). Never Postgres. An abstract class doubles
// as the Nest DI token (mirroring apps/core-api/src/artifacts/object-store.port.ts),
// so the AWS Secrets Manager adapter (or the test-only in-memory fake) is
// injected without PrismaConfigStore knowing which.
import { assertTenantId } from '@landfall/persistence';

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

/**
 * Tenant-scoped, collision-free secret name (data-model.md §3). The tenant id
 * is embedded IN the name, so a caller resolving tenant A's credentials can
 * never address tenant B's entry (SC-004). Rejects a non-UUID tenant id (same
 * guard as `withTenant`) — a malformed tenant id must never reach the secret
 * manager as part of a name.
 */
export function secretRef(tenantId: string, integrationId: string, prefix = 'landfall/tenants'): string {
  assertTenantId(tenantId);
  return `${prefix}/${tenantId}/integrations/${integrationId}`;
}
