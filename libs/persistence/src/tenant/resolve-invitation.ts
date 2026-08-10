// resolve-invitation.ts — the ONE way to turn an emailed invite token into the
// invitation it names *before* a tenant is established.
//
// Same chicken-and-egg as `resolve-tenant.ts`, one table over: the public
// `POST /invitations/accept` endpoint holds only the single-use token, and the
// invitation row that token names is what DECIDES the tenant — so the lookup
// necessarily happens before any `withTenant` scope exists. Under the
// least-privilege `landfall_app` role (`invitations` is FORCE ROW LEVEL
// SECURITY), a bare `invitation.findFirst({ where: { tokenHash } })` therefore
// matched ZERO rows for every token, and every accept — including a freshly
// minted, pending, unexpired one — answered 410 "invalid, expired, revoked, or
// already used". Migration `0031_invitation_token_resolver` adds the
// `SECURITY DEFINER` resolver this module calls; it returns identifiers only,
// and the caller re-reads the row inside `withTenant`, where RLS is back in
// force and pinned to the inviting organization.
//
// The fallback exists for the same reason as `resolveTenantIdBySlug`'s: local
// dev and CI provision the schema with `prisma db push`, which never runs the
// raw-SQL migrations — the function does not exist there, and the connection is
// a superuser anyway, so the direct read is both correct and the only option.
// Only a genuine `undefined_function` falls back; any other error propagates.

import { Prisma, PrismaClient } from '@prisma/client';

/** Postgres `undefined_function` — the resolver has not been migrated in. */
const UNDEFINED_FUNCTION = '42883';

function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}

/**
 * Resolves an invitation token hash to the invitation's `{ id, tenantId }`,
 * from OUTSIDE any tenant scope. Returns `undefined` for an unknown token —
 * never throws for that case, so the caller keeps answering the uniform 410.
 * Deliberately returns identifiers only: status/expiry validation belongs to
 * the tenant-scoped re-read that follows, not to this pre-tenant peek.
 */
export async function resolveInvitationByTokenHash(
  prisma: PrismaClient,
  tokenHash: string,
): Promise<{ id: string; tenantId: string } | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; tenant_id: string }>>`
      SELECT id, tenant_id FROM landfall_resolve_invitation_by_token(${tokenHash})
    `;
    const row = rows[0];
    return row ? { id: row.id, tenantId: row.tenant_id } : undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    // Pre-0031 schema (db push / local / CI, always superuser) — RLS is not in
    // force here, so the direct read is both correct and the only option.
    const invitation = await prisma.invitation.findFirst({
      where: { tokenHash },
      select: { id: true, tenantId: true },
    });
    return invitation ?? undefined;
  }
}
