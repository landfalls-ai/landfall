import { Prisma } from '@prisma/client';
import type { DbClient } from '../tenant/with-tenant';

/**
 * The system roles seeded for every organization (FR-020). `billing_admin` is
 * kept distinct from `admin` so billing authority can be delegated separately.
 * Coarse role membership lives here; fine-grained, resource-scoped permissions
 * live in OpenFGA.
 */
export const DEFAULT_SYSTEM_ROLE_KEYS = [
  'owner',
  'admin',
  'billing_admin',
  'responder',
  'viewer',
] as const;

export type DefaultSystemRoleKey = (typeof DEFAULT_SYSTEM_ROLE_KEYS)[number];

/**
 * Idempotently seeds the default system roles for a tenant. Safe to run inside
 * a {@link withTenant} transaction (pass the transaction client) or against the
 * root client. Re-running is a no-op thanks to the `(tenant_id, key)` upsert.
 */
export async function seedDefaultRoles(
  prisma: DbClient,
  tenantId: string,
): Promise<void> {
  for (const key of DEFAULT_SYSTEM_ROLE_KEYS) {
    await (prisma as Prisma.TransactionClient).role.upsert({
      where: { tenantId_key: { tenantId, key } },
      update: { isSystem: true },
      create: { tenantId, key, isSystem: true },
    });
  }
}
