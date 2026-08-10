// org-by-tenant-id.ts — the ONE way to read an organization's own row when all
// you hold is its tenant id (issue #1303, the by-ID sibling of #1166).
//
// A bare `prisma.organization.findUnique({ where: { id: tenantId } })` outside
// `withTenant` is a PRE-TENANT read: no `app.tenant_id` GUC is set, so under
// the least-privilege `landfall_app` role (FORCE ROW LEVEL SECURITY) it
// matches ZERO rows — while passing every local/CI test, which run as
// superuser on `db push` schemas. #1210 swept the by-SLUG variant; this class
// bit again through the event-reactive services (`slugForTenant` in the chat
// reactor, demo auto-archive, org-memory listeners, channel mirror), each of
// which held a perfectly good tenant id and still read past RLS — silently
// disabling the whole feature on dev.
//
// Unlike the slug case there is no chicken-and-egg here: the caller HAS the
// tenant id, so the read simply belongs inside `withTenant`, which is exactly
// what this helper does. No SECURITY DEFINER function needed.
import { Prisma, PrismaClient } from '@prisma/client';
import { withTenant } from './with-tenant';

/**
 * Reads the organization row for `tenantId` inside that tenant's own RLS
 * scope. Returns `null` for an unknown tenant id (or a malformed one — the
 * UUID assertion is treated as an ordinary miss, matching how every caller
 * already handled a failed bare read).
 */
export async function orgByTenantId<S extends Prisma.OrganizationSelect>(
  prisma: PrismaClient,
  tenantId: string,
  select: S,
): Promise<Prisma.OrganizationGetPayload<{ select: S }> | null> {
  try {
    return await withTenant(prisma, tenantId, (tx) =>
      tx.organization.findUnique({ where: { id: tenantId }, select }),
    );
  } catch {
    return null;
  }
}
