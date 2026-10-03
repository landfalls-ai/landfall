// resolve-agent-token.ts: the ONE way to turn a presented cluster agent token
// into the connection it belongs to, *before* a tenant is established
// (specs/20261003-020000-k8s-cluster-agent, contracts/agent-protocol.md
// "Authentication", migration 0071).
//
// Same chicken-and-egg as `resolve-ingest-secret.ts`: the agent presents only
// `Authorization: Bearer lfa_...`, and the tenant that token belongs to is what
// the token DECIDES, so the lookup necessarily precedes any `withTenant` scope.
// Under the least-privilege `landfall_app` role (`integration_agent_tokens` is
// FORCE ROW LEVEL SECURITY) a bare `findFirst({ where: { tokenHash } })` would
// match zero rows for every token, so the read goes through the SECURITY
// DEFINER resolver.
//
// Returns identifiers only. A revoked token never resolves; a rotated token's
// previous hash resolves until its overlap ends. The fallback mirrors the other
// resolvers': only a genuine `undefined_function` (a `db push` schema, always
// superuser) falls back to the direct read, which then applies the same rules.

import { PrismaClient } from '@prisma/client';
import { isUndefinedFunction } from '../postgres-errors';

/** The connection a presented agent token belongs to. */
export interface ResolvedAgentToken {
  tenantId: string;
  integrationId: string;
  connectionId: string;
  tokenId: string;
}

/**
 * Resolves the sha256 hex hash of a cluster agent token, from OUTSIDE any tenant
 * scope. `undefined` for an unknown, revoked or expired-overlap hash: never
 * throws for those, so the caller keeps answering its uniform 401.
 */
export async function resolveAgentTokenByHash(
  prisma: PrismaClient,
  tokenHash: string,
  now: Date = new Date(),
): Promise<ResolvedAgentToken | undefined> {
  try {
    const rows = await prisma.$queryRaw<
      Array<{ tenant_id: string; integration_id: string; connection_id: string; token_id: string }>
    >`SELECT tenant_id, integration_id, connection_id, token_id FROM landfall_resolve_agent_token(${tokenHash})`;
    const row = rows[0];
    return row
      ? { tenantId: row.tenant_id, integrationId: row.integration_id, connectionId: row.connection_id, tokenId: row.token_id }
      : undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    // Pre-0071 schema (db push / local / CI, always superuser): RLS is not in
    // force, so the direct read is correct, with the resolver's own rules.
    const row = await prisma.integrationAgentToken.findFirst({
      where: {
        revokedAt: null,
        OR: [{ tokenHash }, { previousHash: tokenHash, previousValidUntil: { gt: now } }],
      },
      select: { id: true, tenantId: true, integrationId: true, connectionId: true },
    });
    return row
      ? { tenantId: row.tenantId, integrationId: row.integrationId, connectionId: row.connectionId, tokenId: row.id }
      : undefined;
  }
}
