// prisma-config-store.ts — the durable ConfigStore (feature 035, GitHub issue
// #120). Implements the UNCHANGED `ConfigStore` port from `@landfall/integrations`
// over Postgres (non-secret config + health history, tenant-isolated by RLS via
// `withTenant`) + a `SecretsBackend` (secret VALUES, never a column — see
// secrets-backend.port.ts). Write order matters: the secret set is written
// FIRST, and only on success is the row upserted, so a secrets-backend failure
// never leaves a row claiming the provider is configured (FR-016, data-model §4).
import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { ConfigStore, StoredIntegration, StoredIntegrationWithSecrets } from '@landfall/integrations';
import { AppConfigService } from '@landfall/config';
import { SecretsBackend, secretRef } from './secrets-backend.port';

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
  configured: boolean;
  nonSecrets: Prisma.JsonValue;
  secretKeys: string[];
  secretRef: string | null;
  configuredAt: Date;
  lastHealthCheckAt: Date | null;
  lastHealthStatus: string | null;
};

/** Row → port mapping. Exported for the unit spec (T011); never touches secrets. */
export function toStoredIntegration(row: ConfigRow): StoredIntegration {
  return {
    integrationId: row.integrationId,
    configured: row.configured,
    nonSecrets: (row.nonSecrets ?? {}) as Record<string, unknown>,
    secretKeys: row.secretKeys,
    configuredAt: row.configuredAt.toISOString(),
    lastHealthCheckAt: row.lastHealthCheckAt?.toISOString(),
    lastHealthStatus: (row.lastHealthStatus as 'connected' | 'failed' | null) ?? undefined,
  };
}

@Injectable()
export class PrismaConfigStore implements ConfigStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsBackend,
    private readonly config: AppConfigService,
  ) {}

  async save(tenantId: string, entry: StoredIntegrationWithSecrets): Promise<void> {
    const secretsToStore = effectiveSecrets(entry.secrets ?? {});
    const keys = Object.keys(secretsToStore);

    // Write the secret set FIRST: on failure the whole save() throws and no row
    // is written, so nothing ever claims to be configured without its
    // credentials actually being durable (FR-016).
    const ref =
      keys.length > 0
        ? await this.secrets.put(
            secretRef(tenantId, entry.integrationId, this.config.integrationSecrets.namePrefix),
            secretsToStore,
          )
        : null;

    await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.upsert({
        where: { tenantId_integrationId: { tenantId, integrationId: entry.integrationId } },
        create: {
          tenantId,
          integrationId: entry.integrationId,
          configured: entry.configured,
          nonSecrets: entry.nonSecrets as Prisma.InputJsonValue,
          secretKeys: keys,
          secretRef: ref,
          configuredAt: new Date(entry.configuredAt),
        },
        update: {
          configured: entry.configured,
          nonSecrets: entry.nonSecrets as Prisma.InputJsonValue,
          secretKeys: keys,
          secretRef: ref,
          configuredAt: new Date(entry.configuredAt),
        },
      }),
    );
  }

  async get(tenantId: string, integrationId: string): Promise<StoredIntegrationWithSecrets | undefined> {
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findUnique({ where: { tenantId_integrationId: { tenantId, integrationId } } }),
    );
    if (!row) return undefined;
    // Fails closed (FR-015): a SecretsBackend.get() failure propagates — the
    // caller MUST NOT proceed with a partial/empty credential set.
    const secrets = row.secretRef ? await this.secrets.get(row.secretRef) : {};
    return { ...toStoredIntegration(row), secrets };
  }

  async list(tenantId: string): Promise<StoredIntegration[]> {
    // Postgres only — NEVER touches the secrets backend (FR-017), so the
    // listing keeps working through a secret-manager outage.
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.findMany({ where: { tenantId }, orderBy: { configuredAt: 'asc' } }),
    );
    return rows.map(toStoredIntegration);
  }

  async recordHealth(
    tenantId: string,
    integrationId: string,
    status: 'connected' | 'failed',
    at: string,
  ): Promise<void> {
    // updateMany affects 0 rows for an unconfigured provider — a genuine no-op,
    // never an implicit configure (FR-006).
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.integrationConfig.updateMany({
        where: { tenantId, integrationId },
        data: { lastHealthStatus: status, lastHealthCheckAt: new Date(at) },
      }),
    );
  }
}
