// secrets-backend.port.ts — where per-tenant integration secret VALUES live
// (feature 041, GitHub issue #120). Never Postgres. An abstract class doubles
// as the Nest DI token (mirroring apps/core-api/src/object-store/object-store.port.ts),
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

/** The pre-046 single connection. Reserved: it names WHICH row a config is, and
 * is never consulted to decide which connection a read should use (FR-023). */
export const DEFAULT_CONNECTION_ID = 'default';

/**
 * 604-aws-iam-onboarding (research R1/R1b): the reserved, well-known connection id an
 * in-progress AWS role-setup draft lives at — exactly one row per (tenant, `'aws'`) at
 * any time (research.md R2). Never a real, listable connection: `configureForTenant()`
 * rejects it outright as a `connectionId` for every provider (research.md R1b, senior
 * design review M3), and `IntegrationsService.listConnections()`/`listProviders()` both
 * filter on `configured`, which a draft row never is.
 */
export const AWS_ROLE_DRAFT_CONNECTION_ID = '__pending_role_setup__';

/**
 * Demo sandbox (specs/20261002-124029-practice-rooms): the connection id of a demo
 * run's room-scoped connection, `demo-` and the run's twelve-digit sandbox account
 * id. RESERVED for the product itself. Such a row is kept as a tombstone after the
 * demo ends, and that tombstone is what keeps the ended room from ever reading the
 * organization's own connections, so no administrator route may configure, patch or
 * remove a connection of this shape (`IntegrationsService` refuses; only the Demo
 * sandbox, which states the room it is for, writes one).
 */
export function roomScopedConnectionId(sandboxAccountId: string): string {
  return `demo-${sandboxAccountId}`;
}
export function isRoomScopedConnectionId(connectionId: string): boolean {
  return /^demo-\d{12}$/.test(connectionId);
}

/** A connection id becomes a path segment in a secret-manager entry name, so it
 * must not be able to escape its segment. Same posture as `assertTenantId`:
 * reject at the boundary rather than sanitize. Mirrored as a CHECK constraint in
 * migration 0022 — defence in depth, since an id that reached the database
 * unvalidated would otherwise reach the secret store on the next read. */
export function assertConnectionId(connectionId: string): void {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(connectionId)) {
    throw new Error(`Invalid connection id: ${JSON.stringify(connectionId)}`);
  }
}

/**
 * Tenant-scoped, collision-free secret name (data-model.md §3). The tenant id
 * is embedded IN the name, so a caller resolving tenant A's credentials can
 * never address tenant B's entry (SC-004). Rejects a non-UUID tenant id (same
 * guard as `withTenant`) — a malformed tenant id must never reach the secret
 * manager as part of a name.
 *
 * Feature 046 (FR-021) adds the connection discriminator, because one path per
 * (tenant, provider) meant two AWS accounts would overwrite each other.
 *
 * `DEFAULT_CONNECTION_ID` deliberately yields the **exact legacy path**, with no
 * suffix. That is what makes FR-025/SC-012 hold with no data migration at all:
 * migration 0022 backfills every pre-046 row to `'default'`, so the path this
 * function computes for it is byte-identical to the one its secrets already live
 * at. Nothing is renamed, nothing is orphaned, and no administrator re-enters a
 * key. Do not "tidy" this into an unconditional suffix — doing so silently
 * orphans every existing credential.
 */
export function secretRef(
  tenantId: string,
  integrationId: string,
  connectionId: string = DEFAULT_CONNECTION_ID,
  prefix = 'landfall/tenants',
): string {
  assertTenantId(tenantId);
  assertConnectionId(connectionId);
  const base = `${prefix}/${tenantId}/integrations/${integrationId}`;
  return connectionId === DEFAULT_CONNECTION_ID ? base : `${base}/${connectionId}`;
}
