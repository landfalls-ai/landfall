// list-user-tenants.ts — the tenants a user belongs to, from outside any tenant
// scope.
//
// A route under `/me/...` has a user and no organization in its path, so it has
// no tenant to scope a read to. Every tenant-scoped table is FORCE ROW LEVEL
// SECURITY: under the application role a read outside `withTenant` matches zero
// rows, silently. The way through is the one `OrganizationsService` already
// takes: ask migration 0025's SECURITY DEFINER function for the user's tenant
// ids (ids only, never row data), then read each tenant inside `withTenant`.
//
// The fallback is the same as in the other resolvers here: a schema built by
// `prisma db push` (local, CI) has no such function and runs as a superuser
// that RLS does not bind, so the direct read is correct there.
import { PrismaClient } from '@prisma/client';
import { isUndefinedFunction } from '../postgres-errors';

/** Tenant ids of the user's active memberships. Empty for an unknown user. */
export async function listUserTenantIds(prisma: PrismaClient, userId: string): Promise<string[]> {
  try {
    const rows = await prisma.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT tenant_id FROM landfall_list_user_tenant_ids(${userId}::uuid)
    `;
    return rows.map((r) => r.tenant_id);
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    const memberships = await prisma.membership.findMany({
      where: { userId, status: 'active' },
      select: { tenantId: true },
    });
    return memberships.map((m) => m.tenantId);
  }
}
