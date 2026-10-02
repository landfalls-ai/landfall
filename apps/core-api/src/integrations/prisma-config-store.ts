// prisma-config-store.ts — the durable ConfigStore (feature 041, GitHub issue
// #120). Implements the `ConfigStore` port from `@landfall/integrations` over
// Postgres (non-secret config + health history, tenant-isolated by RLS via
// `withTenant`) + a `SecretsBackend` (secret VALUES, never a column — see
// secrets-backend.port.ts). Write order matters: the secret set is written
// FIRST, and only on success is the row upserted, so a secrets-backend failure
// never leaves a row claiming the provider is configured (FR-016, data-model §4).
//
// Feature 046 (FR-021) widens every operation by a CONNECTION, so an organization
// can hold several AWS accounts. The row key becomes
// `(tenantId, integrationId, connectionId)` and the secret name gains the same
// discriminator — `secretRef()` maps the reserved `'default'` connection back to
// the exact legacy path, so no existing secret is renamed or orphaned (FR-025).
import { Injectable, Logger, Optional, Inject, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { ConfigStore, StoredIntegration, StoredIntegrationWithSecrets } from '@landfall/integrations';
import { AppConfigService } from '@landfall/config';
import { SecretsBackend, secretRef, DEFAULT_CONNECTION_ID } from './secrets-backend.port';
// feature 091 (GitHub issue #308, epic #307): the dependency-free invalidation
// hub. See credential-invalidation-hub.ts's header for why this is bound to a
// hub with zero constructor deps rather than directly to
// TenantCredentialResolver (the senior design review's M1 finding — the
// earlier design deadlocked Nest's bootstrap).
import {
  CREDENTIAL_CACHE_INVALIDATOR,
  type CredentialCacheInvalidator,
} from './credential-cache-invalidator.token';
import { errorMessage } from '../common/error-message';

/** A canonical UUID, any version. What `scope_incident_id` can hold. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A value that must be treated as "no secret set" (spec Edge Cases). */
function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** Only the non-blank entries, coerced to strings — what actually gets stored.
 * Exported for the row-mapping unit spec. */
export function effectiveSecrets(secrets: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(secrets ?? {})) {
    if (isBlank(v)) continue;
    out[k] = String(v);
  }
  return out;
}

export type ConfigRow = {
  integrationId: string;
  connectionId: string;
  label: string | null;
  configured: boolean;
  nonSecrets: Prisma.JsonValue;
  secretKeys: string[];
  secretRef: string | null;
  configuredAt: Date;
  lastHealthCheckAt: Date | null;
  lastHealthStatus: string | null;
  /** Demo sandbox (migration 0069). Optional so a row shape built before the
   * column existed still maps; absent and NULL both mean organization-level. */
  scopeIncidentId?: string | null;
};

/** Row → port mapping. Exported for the unit spec (T011); never touches secrets. */
export function toStoredIntegration(row: ConfigRow): StoredIntegration {
  return {
    integrationId: row.integrationId,
    connectionId: row.connectionId,
    ...(row.label !== null ? { label: row.label } : {}),
    configured: row.configured,
    nonSecrets: (row.nonSecrets ?? {}) as Record<string, unknown>,
    secretKeys: row.secretKeys,
    configuredAt: row.configuredAt.toISOString(),
    lastHealthCheckAt: row.lastHealthCheckAt?.toISOString(),
    lastHealthStatus: (row.lastHealthStatus as 'connected' | 'failed' | null) ?? undefined,
    ...(row.scopeIncidentId ? { scopeIncidentId: row.scopeIncidentId } : {}),
  };
}

@Injectable()
export class PrismaConfigStore implements ConfigStore {
  private readonly logger = new Logger(PrismaConfigStore.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsBackend,
    private readonly config: AppConfigService,
    // feature 091: additive 4th parameter — every existing call site
    // constructing this class with its original 3 arguments is unaffected,
    // and `@Optional()` means this resolves to `undefined` (not a throw)
    // wherever `CredentialInvalidationModule` isn't loaded (e.g. an isolated
    // unit test).
    @Optional()
    @Inject(CREDENTIAL_CACHE_INVALIDATOR)
    private readonly invalidator?: CredentialCacheInvalidator,
  ) {}

  /** The composite key every operation addresses a row by (FR-021). */
  private static where(tenantId: string, integrationId: string, connectionId: string) {
    return { tenantId_integrationId_connectionId: { tenantId, integrationId, connectionId } };
  }

  /** feature 091 (S1): a failing invalidation must never fail or mask the
   * write that triggered it (FR-006) — caught and logged here, never rethrown. */
  private invalidateSafely(tenantId: string, integrationId: string): void {
    try {
      this.invalidator?.invalidate(tenantId, integrationId);
    } catch (error) {
      this.logger.warn(
        `credential-cache invalidation failed for integration "${integrationId}": ${
          errorMessage(error)
        }`,
      );
    }
  }

  async save(tenantId: string, entry: StoredIntegrationWithSecrets): Promise<void> {
    const connectionId = entry.connectionId || DEFAULT_CONNECTION_ID;
    // feature 091 (senior design review S1): the secrets backend is mutated
    // BELOW, before the row write — so a row-write failure can still mean the
    // underlying credential already changed. Invalidation runs in `finally`,
    // regardless of whether the body below succeeds or throws, and never
    // suppresses whatever exception the write itself produced.
    try {
      const secretsToStore = effectiveSecrets(entry.secrets ?? {});
      const keys = Object.keys(secretsToStore);

      // T025 / FR-013 — the secret set is replaced WHOLESALE, never merged. Two
      // cases, and the second is the one that used to leak:
      //   * some secrets remain -> `put()` overwrites the entire entry, so a key
      //     absent from the new payload disappears from the secret manager too.
      //   * NO secrets remain -> `put()` is never called, so without an explicit
      //     delete the previous entry would survive in the secret manager while
      //     the row's `secret_ref` was nulled: an orphaned credential nothing
      //     points at and nothing ever cleans up.
      const previousRef = await withTenant(this.prisma, tenantId, (tx) =>
        tx.integrationConfig.findUnique({
          where: PrismaConfigStore.where(tenantId, entry.integrationId, connectionId),
          select: { secretRef: true },
        }),
      );

      // Write the secret set FIRST: on failure the whole save() throws and no row
      // is written, so nothing ever claims to be configured without its
      // credentials actually being durable (FR-016).
      const ref =
        keys.length > 0
          ? await this.secrets.put(
              secretRef(tenantId, entry.integrationId, connectionId, this.config.integrationSecrets.namePrefix),
              secretsToStore,
            )
          : null;

      // Drop the stale entry before the row stops pointing at it. Ordered this
      // way deliberately: if the delete fails the save fails too and the row keeps
      // its `secret_ref`, so the entry is still reachable (and retryable) rather
      // than orphaned. `delete()` is idempotent, so a re-run is safe.
      if (ref === null && previousRef?.secretRef) {
        await this.secrets.delete(previousRef.secretRef);
      }

      const label = entry.label ?? null;
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.integrationConfig.upsert({
          where: PrismaConfigStore.where(tenantId, entry.integrationId, connectionId),
          create: {
            tenantId,
            integrationId: entry.integrationId,
            connectionId,
            label,
            configured: entry.configured,
            nonSecrets: entry.nonSecrets as Prisma.InputJsonValue,
            secretKeys: keys,
            secretRef: ref,
            configuredAt: new Date(entry.configuredAt),
            // Demo sandbox: a connection that exists for one incident room. Written on
            // create, and on update ONLY when the caller states one, so a re-save by a
            // caller that knows nothing about scopes (every existing one) can neither
            // scope an organization's connection nor unscope a room's.
            ...(entry.scopeIncidentId ? { scopeIncidentId: entry.scopeIncidentId } : {}),
          },
          update: {
            label,
            configured: entry.configured,
            nonSecrets: entry.nonSecrets as Prisma.InputJsonValue,
            secretKeys: keys,
            secretRef: ref,
            configuredAt: new Date(entry.configuredAt),
            ...(entry.scopeIncidentId ? { scopeIncidentId: entry.scopeIncidentId } : {}),
          },
        }),
      );
    } finally {
      this.invalidateSafely(tenantId, entry.integrationId);
    }
  }

  async get(
    tenantId: string,
    integrationId: string,
    connectionId: string = DEFAULT_CONNECTION_ID,
  ): Promise<StoredIntegrationWithSecrets | undefined> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findUnique({ where: PrismaConfigStore.where(tenantId, integrationId, connectionId) }),
    );
    if (!row) return undefined;
    // Fails closed (FR-015): a SecretsBackend.get() failure propagates — the
    // caller MUST NOT proceed with a partial/empty credential set.
    //
    // Note this reads the STORED `secret_ref` rather than recomputing one. That
    // is deliberate and load-bearing under feature 046: a row written before the
    // connection discriminator existed keeps pointing at exactly where its
    // secrets are, whatever the naming scheme does later.
    const secrets = row.secretRef ? await this.secrets.get(row.secretRef) : {};

    // Second fail-closed gate (T029). A *successful* get() is not enough: the
    // AWS adapter maps ResourceNotFound to `{}` (correct for "never written"),
    // and a truncated/rewritten entry returns a subset. Either way the row still
    // records which keys MUST be present, so a mismatch means the credential set
    // is not trustworthy — refuse rather than hand a caller a config that
    // silently lacks its token and lets it make an unauthenticated external
    // call. Only KEY NAMES appear in the message; they are already public via
    // the `secretKeys` listing. Never a value.
    const missing = row.secretKeys.filter((key) => !(key in secrets));
    if (missing.length > 0) {
      throw new ServiceUnavailableException(
        `integration "${integrationId}" connection "${connectionId}": secret store did not return ${missing.join(', ')} — refusing to resolve a partial credential set`,
      );
    }
    return { ...toStoredIntegration(row), secrets };
  }

  async list(tenantId: string): Promise<StoredIntegration[]> {
    // Postgres only — NEVER touches the secrets backend (FR-017), so the
    // listing keeps working through a secret-manager outage.
    //
    // Demo sandbox (R1): organization-level connections only. A connection scoped
    // to one incident room is not something the organization "has connected", so
    // no listing, capability set or unnamed read ever sees it through here.
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findMany({
        where: { tenantId, scopeIncidentId: null },
        orderBy: [{ integrationId: 'asc' }, { configuredAt: 'asc' }],
      }),
    );
    return rows.map(toStoredIntegration);
  }

  /** The connections scoped to one incident room (a demo room's sandbox). Postgres
   * only, like `list()`: never touches the secrets backend. */
  async listScoped(tenantId: string, incidentId: string): Promise<StoredIntegration[]> {
    // `scope_incident_id` is a UUID column, and an incident reference can reach
    // here from a tool argument or a test double as arbitrary text. Asking Postgres
    // about a value that is not a UUID is an error (a 500 for the caller); the
    // true answer is that no room-scoped connection can belong to it.
    if (!UUID_SHAPE.test(incidentId)) return [];
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findMany({
        where: { tenantId, scopeIncidentId: incidentId },
        orderBy: [{ integrationId: 'asc' }, { configuredAt: 'asc' }],
      }),
    );
    return rows.map(toStoredIntegration);
  }

  /**
   * FR-024: remove one connection without orphaning its secrets.
   *
   * The secret is deleted BEFORE the row, mirroring `save()`'s ordering and for
   * the same reason: if the secret-store delete fails, the row survives still
   * pointing at the entry, so it stays reachable and the removal is retryable. A
   * row deleted first would leave a credential in the secret manager that nothing
   * references and nothing will ever clean up.
   *
   * Reads that named this connection now fail closed with `unknown-connection`
   * (see `resolveConnection`) rather than being repointed at a remaining account.
   */
  async remove(tenantId: string, integrationId: string, connectionId: string): Promise<void> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findUnique({
        where: PrismaConfigStore.where(tenantId, integrationId, connectionId),
        select: { secretRef: true },
      }),
    );
    // feature 091 (S1): deliberately OUTSIDE the try/finally below — no write
    // happens on this path (idempotent double-remove), so there is nothing to
    // invalidate. Calling the invalidator here would be a wasted broadcast on
    // every already-no-op repeat removal.
    if (!row) return; // idempotent
    // feature 091 (S1): the secrets backend is deleted BELOW, before the row
    // delete — so a row-delete failure can still mean the credential is
    // already gone. Invalidation runs in `finally`, regardless of outcome.
    try {
      if (row.secretRef) await this.secrets.delete(row.secretRef);
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.integrationConfig.deleteMany({ where: { tenantId, integrationId, connectionId } }),
      );
    } finally {
      this.invalidateSafely(tenantId, integrationId);
    }
  }

  /** feature 091: DELIBERATELY does not invalidate. Health-check
   * timestamp/status fields never appear in any of the three cached shapes
   * (`cache`/`sourceCache`/`connectionsCache` on `TenantCredentialResolver`,
   * nor the Slack/PagerDuty signing-secret caches), so doing so here would be
   * a pure no-op with no correctness benefit — recorded so a future reviewer
   * does not "fix" this omission as an oversight. */
  async recordHealth(
    tenantId: string,
    integrationId: string,
    connectionId: string,
    status: 'connected' | 'failed',
    at: string,
  ): Promise<void> {
    // updateMany affects 0 rows for an unconfigured provider — a genuine no-op,
    // never an implicit configure (FR-006).
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.updateMany({
        where: { tenantId, integrationId, connectionId },
        data: { lastHealthStatus: status, lastHealthCheckAt: new Date(at) },
      }),
    );
  }
}
