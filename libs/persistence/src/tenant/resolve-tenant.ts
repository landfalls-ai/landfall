// resolve-tenant.ts — the ONE way to turn an organization slug into a tenant id
// *before* a tenant is established.
//
// ── THE CHICKEN-AND-EGG ───────────────────────────────────────────────────
//
// Every tenant-scoped read runs inside `withTenant(tenantId, …)`, which sets the
// `app.tenant_id` GUC that RLS compares against. But a request arrives naming an
// organization by SLUG (`/o/:slug/…`), so something has to resolve slug → id
// before there is any tenant to scope to. Under the least-privilege
// `landfall_app` role (`NOBYPASSRLS`, and every table is `FORCE ROW LEVEL
// SECURITY`) a plain `SELECT … FROM organizations WHERE slug = $1` therefore
// matches ZERO rows — RLS default-deny — and the request 403s.
//
// Migration `0006_app_role` added a `SECURITY DEFINER` resolver for exactly this
// purpose: it runs as the table owner, so it sees past RLS, but exposes only
// id-by-slug and nothing else. `libs/persistence/README.md` has always said the
// pre-tenant reads in `TenantContextMiddleware`, `PoliciesGuard` and
// `OrganizationsService` "must call `landfall_resolve_tenant_by_slug(slug)`
// instead of a direct `organizations` query" — and that they were "left on the
// direct query today because the current integration suite runs as the
// superuser". That deferred work came due the moment `dev`'s `DATABASE_URL` was
// repointed at `landfall_app`: every org-scoped page started returning
// `403 Authorization target could not be resolved`. This module is that fix.
//
// ── WHY THE FALLBACK IS NOT OPTIONAL ──────────────────────────────────────
//
// Local dev and CI provision the schema with `prisma db push`, which applies the
// Prisma schema only and never runs the raw-SQL migrations — so neither the RLS
// policies nor this function exist there, and both connect as a superuser
// anyway. Hard-depending on the function would break every integration test and
// every laptop. So: try the function, and fall back to the direct query when it
// is genuinely absent (`42883 undefined_function`). Any OTHER error propagates —
// a fallback that swallowed real failures would reintroduce exactly the silent
// breakage this exists to fix.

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
 * Resolves an organization slug to its tenant id, from OUTSIDE any tenant
 * scope. Returns `undefined` for an unknown slug — never throws for that case,
 * so callers keep treating "unknown organization" as an ordinary miss.
 */
export async function resolveTenantIdBySlug(
  prisma: PrismaClient,
  slug: string,
): Promise<string | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string | null }>>`
      SELECT landfall_resolve_tenant_by_slug(${slug}::citext) AS id
    `;
    return rows[0]?.id ?? undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    // Pre-0006 schema (db push / local / CI, always superuser) — RLS is not in
    // force here, so the direct read is both correct and the only option.
    const org = await prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });
    return org?.id;
  }
}
