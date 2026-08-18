// resolve-github-installation.ts — the ONE way to turn a verified GitHub App
// webhook delivery's `installation.id` into the tenant it belongs to, *before*
// a tenant is established (feature 20260818, research D13).
//
// Fifth call site of the same chicken-and-egg `resolve-tenant.ts`,
// `resolve-invitation.ts`, and `resolve-ingest-secret.ts` already solve, one
// table over again. A GitHub App has exactly ONE webhook URL, platform-wide —
// unlike PagerDuty/Opsgenie, whose webhook route names the tenant in the URL
// itself (`/triggers/pagerduty/:slug`), a GitHub delivery carries no tenant
// identifier except `installation.id` inside its own (HMAC-verified) payload.
// `github-webhook.controller.ts` must resolve that id to a tenant BEFORE any
// `withTenant` scope exists.
//
// Under the least-privilege `landfall_app` role (`integration_configs` is
// FORCE ROW LEVEL SECURITY since 0001/0006/0017), a plain query for "which
// tenant configured this installationId" matches zero rows by construction —
// verified directly against a real `landfall_app`-scoped connection during
// this feature's implementation (a bare query returned 0 rows; the resolver
// below returned the right tenant).
//
// Returns identifiers only, deliberately: any further read belongs inside
// `withTenant`, where RLS is back in force and pinned to the resolved tenant.
//
// The fallback exists for the same reason as the other four resolvers': local
// dev and CI provision the schema with `prisma db push`, which never runs the
// raw-SQL migrations — the function does not exist there, and the connection
// is a superuser anyway. Only a genuine `undefined_function` falls back; any
// other error propagates, because a fallback that swallowed real failures
// would reintroduce exactly the silent breakage this family exists to fix.

import { Prisma, PrismaClient } from '@prisma/client';

/** Postgres `undefined_function` — the resolver has not been migrated in. */
const UNDEFINED_FUNCTION = '42883';

function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}

/** The tenant/connection a verified GitHub installation id belongs to. */
export interface ResolvedGithubInstallation {
  tenantId: string;
  connectionId: string;
}

/**
 * Resolves a GitHub App `installation.id` to its owning tenant + connection,
 * from OUTSIDE any tenant scope. Returns `undefined` for an unknown
 * installation id — never throws for that case, so the webhook guard keeps
 * answering its uniform 401 (identical to a bad signature — never a
 * distinguishing 404, research D8(a)).
 */
export async function resolveGithubInstallation(
  prisma: PrismaClient,
  installationId: string,
): Promise<ResolvedGithubInstallation | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ tenant_id: string; connection_id: string }>>`
      SELECT tenant_id, connection_id FROM landfall_resolve_github_installation(${installationId})
    `;
    const row = rows[0];
    return row ? { tenantId: row.tenant_id, connectionId: row.connection_id } : undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    // Pre-0041 schema (db push / local / CI, always superuser) — RLS is not in
    // force here, so the direct read is both correct and the only option.
    const config = await prisma.integrationConfig.findFirst({
      where: {
        integrationId: 'github',
        nonSecrets: { path: ['installationId'], equals: installationId },
      },
      select: { tenantId: true, connectionId: true },
    });
    return config ? { tenantId: config.tenantId, connectionId: config.connectionId } : undefined;
  }
}
