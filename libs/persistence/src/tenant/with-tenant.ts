import { Prisma, PrismaClient } from '@prisma/client';

/** A client capable of running queries — the root client or a transaction handle. */
export type DbClient = PrismaClient | Prisma.TransactionClient;

/** RFC 4122 / draft UUID (any version), case-insensitive. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Asserts that `tenantId` is a well-formed UUID. Guards the tenant GUC against
 * SQL injection even though {@link withTenant} also binds it as a parameter.
 */
export function assertTenantId(tenantId: string): void {
  if (!UUID_RE.test(tenantId)) {
    throw new Error(`Invalid tenantId (expected a UUID): ${tenantId}`);
  }
}

/**
 * Runs `fn` inside a transaction with the PostgreSQL GUC `app.tenant_id` set to
 * `tenantId` for the life of that transaction, so Row-Level Security policies
 * isolate every statement to the tenant (T013, FR-021/FR-026, SC-005).
 *
 * The tenant id is validated as a UUID and bound as a query parameter via
 * `set_config(..., is_local => true)` (the functional form of `SET LOCAL`),
 * so it cannot be used to inject SQL.
 */
export async function withTenant<T>(
  prisma: PrismaClient,
  tenantId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  assertTenantId(tenantId);

  return prisma.$transaction(async (tx) => {
    // is_local = true → reverts automatically when the transaction ends.
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  });
}
