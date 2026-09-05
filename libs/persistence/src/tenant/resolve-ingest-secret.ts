// resolve-ingest-secret.ts — the ONE way to turn a presented INGEST SECRET into
// the organization it belongs to, *before* a tenant is established.
//
// Same chicken-and-egg as `resolve-tenant.ts` and `resolve-invitation.ts`, one
// table over again. `POST /triggers` (Datadog webhooks, CloudWatch alarms,
// Coralogix alerts) and the Opsgenie alert-action webhook are both public and
// credential-authenticated: the caller presents only a bearer token or a shared
// secret, and the organization owning that secret is what DECIDES the tenant —
// so the lookup necessarily precedes any `withTenant` scope.
//
// Under the least-privilege `landfall_app` role (`organizations` is FORCE ROW
// LEVEL SECURITY), the bare `organization.findFirst({ where: { <hash> } })` both
// guards used matched ZERO rows for every secret. `POST /triggers` therefore
// answered 401 "Invalid trigger ingest token" for EVERY token — including one
// minted seconds earlier — so no monitoring tool could open an incident at all.
// Verified live on dev 2026-08-14. Migration `0039_ingest_secret_resolvers` adds
// the `SECURITY DEFINER` resolvers this module calls.
//
// Returns identifiers only, deliberately: any further read belongs inside
// `withTenant`, where RLS is back in force and pinned to the resolved org.
//
// The fallback exists for the same reason as the other two resolvers': local dev
// and CI provision the schema with `prisma db push`, which never runs the
// raw-SQL migrations — the function does not exist there, and the connection is
// a superuser anyway. Only a genuine `undefined_function` falls back; any other
// error propagates, because a fallback that swallowed real failures would
// reintroduce exactly the silent breakage this exists to fix.

import { Prisma, PrismaClient } from '@prisma/client';

/** Postgres `undefined_function` — the resolver has not been migrated in. */
const UNDEFINED_FUNCTION = '42883';

function isUndefinedFunction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.meta as { code?: string } | undefined)?.code === UNDEFINED_FUNCTION
  );
}

/** The organization a presented ingest secret belongs to. */
export interface ResolvedIngestOrg {
  id: string;
  slug: string;
}

/**
 * Resolves a trigger ingest token's sha256 hash to its owning organization,
 * from OUTSIDE any tenant scope. Returns `undefined` for an unknown hash — never
 * throws for that case, so the caller keeps answering the uniform 401.
 */
export async function resolveOrgByIngestTokenHash(
  prisma: PrismaClient,
  tokenHash: string,
): Promise<ResolvedIngestOrg | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; slug: string }>>`
      SELECT id, slug FROM landfall_resolve_org_by_ingest_token(${tokenHash})
    `;
    const row = rows[0];
    return row ? { id: row.id, slug: row.slug } : undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    // Pre-0039 schema (db push / local / CI, always superuser) — RLS is not in
    // force here, so the direct read is both correct and the only option.
    const org = await prisma.organization.findFirst({
      where: { triggerIngestTokenHash: tokenHash },
      select: { id: true, slug: true },
    });
    return org ?? undefined;
  }
}

/**
 * Resolves an Opsgenie webhook shared secret's sha256 hash to its owning
 * organization, from OUTSIDE any tenant scope. Returns `undefined` for an
 * unknown hash, so the caller keeps answering its uniform refusal — that
 * response is byte-identical to a missing header's on purpose, and must stay so.
 */
export async function resolveOrgByOpsgenieSecretHash(
  prisma: PrismaClient,
  secretHash: string,
): Promise<ResolvedIngestOrg | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; slug: string }>>`
      SELECT id, slug FROM landfall_resolve_org_by_opsgenie_secret(${secretHash})
    `;
    const row = rows[0];
    return row ? { id: row.id, slug: row.slug } : undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    const org = await prisma.organization.findFirst({
      where: { opsgenieWebhookSecretHash: secretHash },
      select: { id: true, slug: true },
    });
    return org ?? undefined;
  }
}

/**
 * Resolves an Alertmanager webhook shared secret's sha256 hash to its owning organization, from
 * OUTSIDE any tenant scope (20260824-otel-collector, FR-008b — mirrors
 * {@link resolveOrgByOpsgenieSecretHash} exactly, migration 0047). Returns `undefined` for an
 * unknown hash, so the caller keeps answering its uniform refusal — byte-identical to a missing
 * header's, and must stay so.
 */
export async function resolveOrgByAlertmanagerSecretHash(
  prisma: PrismaClient,
  secretHash: string,
): Promise<ResolvedIngestOrg | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; slug: string }>>`
      SELECT id, slug FROM landfall_resolve_org_by_alertmanager_secret(${secretHash})
    `;
    const row = rows[0];
    return row ? { id: row.id, slug: row.slug } : undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    const org = await prisma.organization.findFirst({
      where: { alertmanagerWebhookSecretHash: secretHash },
      select: { id: true, slug: true },
    });
    return org ?? undefined;
  }
}

/**
 * Resolves a Buzz workflow webhook shared secret's sha256 hash to its owning organization, from
 * OUTSIDE any tenant scope (20260905-104436-buzz-acp-integration, FR-019/FR-020 — mirrors
 * {@link resolveOrgByOpsgenieSecretHash} exactly, migration 0056). Returns `undefined` for an
 * unknown hash, so the caller keeps answering its uniform refusal — byte-identical to a missing
 * header's, and must stay so.
 */
export async function resolveOrgByBuzzSecretHash(
  prisma: PrismaClient,
  secretHash: string,
): Promise<ResolvedIngestOrg | undefined> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; slug: string }>>`
      SELECT id, slug FROM landfall_resolve_org_by_buzz_secret(${secretHash})
    `;
    const row = rows[0];
    return row ? { id: row.id, slug: row.slug } : undefined;
  } catch (error) {
    if (!isUndefinedFunction(error)) throw error;
    const org = await prisma.organization.findFirst({
      where: { buzzWebhookSecretHash: secretHash },
      select: { id: true, slug: true },
    });
    return org ?? undefined;
  }
}
