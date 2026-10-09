// assistant-grants.ts — reading a person's own connector grants.
//
// ⚠️ WHY THESE ARE NOT TWO LINES IN THE CONTROLLER. `mcp_grants` is FORCE ROW
// LEVEL SECURITY (migration 0021) with no fallback for an unset tenant. The
// "connected assistants" routes live under `/me/...`: they have a user and no
// organization, so a bare `mcpGrant.findMany({ where: { userId } })` ran
// outside any tenant scope and, under the application role, matched ZERO rows.
// In production the page listed nothing and nothing could be revoked from it,
// while the connections themselves kept working. Found on 2026-10-02 by
// connecting a real client to the production connector and then looking for it.
//
// The integration suite could not see this: its database is built by
// `prisma db push` and read as a superuser, which row level security does not
// bind. `mcp-connector.integration-spec.ts` now reads through these functions
// on a `landfall_app` connection as well.
//
// The fix is the shape every other pre-tenant read here has: find the user's
// tenants through the SECURITY DEFINER resolver, then read each one inside
// `withTenant`. A grant is only ever returned to the user it belongs to.
import { listUserTenantIds, resolveMcpGrantTenant, withTenant, type PrismaClient } from '@landfall/persistence';

/** One live grant of a user, with what the list shows about it. */
export interface UserGrantRow {
  id: string;
  tenantId: string;
  clientId: string;
  clientName: string;
  organizationName: string;
  /** The incident's number when the grant is scoped to one incident and that incident still exists. */
  incidentNumber: number | null;
  scoped: boolean;
  scopes: string[];
  createdAt: Date;
  lastUsedAt: Date | null;
  resource: string;
}

/** Every live (not revoked) grant of the user, across the organizations they belong to, newest first. */
export async function listLiveGrantsOfUser(prisma: PrismaClient, userId: string): Promise<UserGrantRow[]> {
  if (!userId) return [];
  const tenantIds = await listUserTenantIds(prisma, userId);
  const perTenant = await Promise.all(
    tenantIds.map((tenantId) =>
      withTenant(prisma, tenantId, async (tx) => {
        const grants = await tx.mcpGrant.findMany({
          where: { userId, revokedAt: null },
          include: { client: { select: { clientName: true } }, organization: { select: { name: true } } },
        });
        const incidentIds = grants.map((g) => g.incidentId).filter((i): i is string => i !== null);
        const incidents = incidentIds.length
          ? await tx.incident.findMany({ where: { id: { in: incidentIds } }, select: { id: true, number: true } })
          : [];
        const numberById = new Map(incidents.map((i) => [i.id, i.number]));
        return grants.map(
          (g): UserGrantRow => ({
            id: g.id,
            tenantId: g.tenantId,
            clientId: g.clientId,
            clientName: g.client.clientName,
            organizationName: g.organization.name,
            incidentNumber: g.incidentId ? (numberById.get(g.incidentId) ?? null) : null,
            scoped: g.incidentId !== null,
            scopes: g.scopes,
            createdAt: g.createdAt,
            lastUsedAt: g.lastUsedAt,
            resource: g.resource,
          }),
        );
      }),
    ),
  );
  return perTenant.flat().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
}

/** One grant, only when it belongs to this user. `id` alone is not authorization. */
export async function findGrantOfUser(
  prisma: PrismaClient,
  userId: string,
  grantId: string,
): Promise<{ id: string; tenantId: string; clientId: string } | null> {
  if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(grantId)) return null;
  const tenantId = await resolveMcpGrantTenant(prisma, grantId);
  if (!tenantId) return null;
  return withTenant(prisma, tenantId, (tx) =>
    tx.mcpGrant.findFirst({ where: { id: grantId, userId }, select: { id: true, tenantId: true, clientId: true } }),
  );
}
