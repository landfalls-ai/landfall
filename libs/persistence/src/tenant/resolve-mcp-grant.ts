// resolve-mcp-grant.ts — the ONE way to turn a presented MCP refresh token (or
// a bare grant id) into the tenant it belongs to, *before* a tenant is
// established. Same chicken-and-egg as every other resolver in this
// directory, one table over again: `mcp_grants` is FORCE ROW LEVEL SECURITY
// (migration 0021) with no permissive fallback for an unset GUC, so a bare
// read/write against it under the least-privilege `landfall_app` role matches
// ZERO rows, silently — not as an error. Migration 0049 adds the `SECURITY
// DEFINER` resolvers this module calls.
//
// Returns identifiers only, deliberately: any further read or write belongs
// inside `withTenant`, where RLS is back in force and pinned to the resolved
// tenant.
//
// The fallback exists for the same reason as every resolver before this one:
// local dev and CI provision the schema with `prisma db push`, which never
// runs the raw-SQL migrations — the function does not exist there, and the
// connection is a superuser anyway. Only a genuine `undefined_function` falls
// back; any other error propagates, because a fallback that swallowed real
// failures would reintroduce exactly the silent breakage this exists to fix.

import { Prisma, PrismaClient } from '@prisma/client';

/** Postgres `undefined_function` — the resolver has not been migrated in. */
const UNDEFINED_FUNCTION = '42883';

function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}

/** An `mcp_grants` row's identifiers, resolved from outside any tenant scope. */
export interface ResolvedMcpGrant {
  id: string;
  tenantId: string;
}

/**
 * Resolves a presented MCP refresh token's sha256 hash to its owning grant —
 * matching EITHER the current `refreshTokenHash` or the previously-rotated-away
 * `previousRefreshHash` (reuse detection), mirroring `McpTokenService.
 * resolveRefreshToken`'s two original queries in one call. Returns `undefined`
 * for an unknown or revoked hash; the caller re-reads the full row inside
 * `withTenant` and distinguishes "current" vs "replayed" itself from there.
 */
export async function resolveMcpGrantByHash(
  prisma: PrismaClient,
  hash: string,
): Promise<ResolvedMcpGrant | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; tenant_id: string }>>`
      SELECT id, tenant_id FROM landfall_resolve_mcp_grant_by_hash(${hash})
    `;
    const row = rows[0];
    return row ? { id: row.id, tenantId: row.tenant_id } : undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    const grant = await prisma.mcpGrant.findFirst({
      where: {
        OR: [{ refreshTokenHash: hash }, { previousRefreshHash: hash }],
        revokedAt: null,
      },
      select: { id: true, tenantId: true },
    });
    return grant ?? undefined;
  }
}

/**
 * Resolves a bare MCP grant id (no token in hand — a manager revoking a
 * connection from Landfall's own "connected assistants" settings) to its
 * tenant, from outside any tenant scope. Returns `undefined` for an unknown
 * grant id.
 */
export async function resolveMcpGrantTenant(
  prisma: PrismaClient,
  grantId: string,
): Promise<string | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT tenant_id FROM landfall_resolve_mcp_grant_tenant(${grantId}::uuid)
    `;
    return rows[0]?.tenant_id;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    const grant = await prisma.mcpGrant.findUnique({
      where: { id: grantId },
      select: { tenantId: true },
    });
    return grant?.tenantId;
  }
}
