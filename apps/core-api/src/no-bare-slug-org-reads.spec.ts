// no-bare-slug-org-reads.spec.ts — issue #1166's recurrence guard.
//
// A `prisma.organization.findUnique({ where: { slug } })` (or findFirst) is a
// PRE-TENANT read: no `app.tenant_id` GUC is set yet, so under the
// least-privilege `landfall_app` role (FORCE ROW LEVEL SECURITY) it matches
// ZERO rows and the route 404s/refuses for organizations that exist — while
// passing every local/CI test, which run as superuser on `db push` schemas.
// This bit five separate surfaces before the class was swept (#986, feature
// 079's signals fix, then #1166's sweep of the remaining thirteen call sites).
//
// The correct pattern is `resolveTenantIdBySlug` (migration 0006's SECURITY
// DEFINER resolver, `libs/persistence/src/tenant/resolve-tenant.ts`) followed,
// when more than the id is needed, by a tenant-scoped by-ID read inside
// `withTenant`. Precedent for a shape-of-the-code guard:
// `signals/sc010-no-bespoke-wiring.spec.ts`,
// `diagnosis/diagnosis-scope.structural.spec.ts`.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC_ROOT = join(__dirname);

function tsFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...tsFilesUnder(full));
    else if (full.endsWith('.ts') && !full.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

/** Strip comments — prose DESCRIBING the forbidden pattern is not the pattern
 * (org-signin.service.ts and signals.service.ts both explain it in comments). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, ''))
    .join('\n');
}

const BARE_BY_SLUG = /organization\.find(?:Unique|First)\(\s*\{[^}]*where:\s*\{\s*slug/s;

// #1303 — the by-ID sibling: `prisma.organization.find…({ where: { id … } })`
// OUTSIDE withTenant is the same zero-rows-under-FORCE-RLS trap (it silently
// disabled the chat reactor, demo auto-archive, both org-memory listeners and
// the channel mirror on dev). Inside `withTenant` the receiver is the
// transaction handle (`tx.organization…`), which this deliberately does not
// match — only a `prisma.`/`this.prisma.` receiver is bare. The correct
// pattern is `orgByTenantId` (libs/persistence/src/tenant/org-by-tenant-id.ts).
const BARE_BY_ID = /prisma\.organization\.find(?:Unique|First)\(\s*\{[^}]*where:\s*\{\s*id/s;

// 2026-08-14 — the SECRET-HASH sibling, and the reason this guard needed a third
// pattern at all: the two above key on `slug` and `id`, so a pre-tenant
// organization read keyed on an INGEST SECRET went straight through them.
//
// `IngestTokenGuard` and `OpsgenieWebhookGuard` both resolved the caller's
// tenant with a bare `organization.findFirst({ where: { <hash column> } })`.
// Same zero-rows-under-FORCE-RLS trap, and the blast radius was total:
// `POST /triggers` answered 401 for EVERY token, so no Datadog webhook,
// CloudWatch alarm or Coralogix alert could open an incident on dev at all, and
// every Opsgenie delivery was rejected as an invalid secret. Verified live.
//
// The correct pattern is migration 0039's SECURITY DEFINER resolvers, via
// `resolveOrgByIngestTokenHash` / `resolveOrgByOpsgenieSecretHash`
// (libs/persistence/src/tenant/resolve-ingest-secret.ts).
//
// Matches any `…Hash`/`…hash` key, not just the two known columns, so a THIRD
// credential-authenticated ingest path added later is caught the day it is
// written rather than the day someone notices alerts are silently missing.
const BARE_BY_SECRET_HASH =
  /prisma\.organization\.find(?:Unique|First)\(\s*\{[^}]*where:\s*\{\s*\w*[Hh]ash/s;

describe('#1166 — no bare by-slug organization reads (they match zero rows under FORCE RLS)', () => {
  it('every organization lookup by slug goes through resolveTenantIdBySlug', () => {
    const offenders: string[] = [];
    for (const file of tsFilesUnder(SRC_ROOT)) {
      const code = stripComments(readFileSync(file, 'utf8'));
      if (BARE_BY_SLUG.test(code)) offenders.push(file.slice(SRC_ROOT.length + 1));
    }
    expect(offenders).toEqual([]);
  });

  it('every organization lookup by tenant id goes through orgByTenantId (#1303)', () => {
    const offenders: string[] = [];
    for (const file of tsFilesUnder(SRC_ROOT)) {
      const code = stripComments(readFileSync(file, 'utf8'));
      if (BARE_BY_ID.test(code)) offenders.push(file.slice(SRC_ROOT.length + 1));
    }
    expect(offenders).toEqual([]);
  });

  it('every organization lookup by ingest-secret hash goes through the 0039 resolvers', () => {
    const offenders: string[] = [];
    for (const file of tsFilesUnder(SRC_ROOT)) {
      const code = stripComments(readFileSync(file, 'utf8'));
      if (BARE_BY_SECRET_HASH.test(code)) offenders.push(file.slice(SRC_ROOT.length + 1));
    }
    expect(offenders).toEqual([]);
  });

  it('the guard itself still detects the forbidden shape (negative control)', () => {
    const fixture = `const org = await this.prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });`;
    expect(BARE_BY_SLUG.test(fixture)).toBe(true);
    // ...and leaves the correct patterns alone:
    expect(BARE_BY_SLUG.test(`await resolveTenantIdBySlug(this.prisma, slug)`)).toBe(false);
    expect(BARE_BY_SLUG.test(`tx.organization.findUnique({ where: { id: tenantId } })`)).toBe(false);
    // #1303 negative control: the bare by-id shape is caught…
    expect(
      BARE_BY_ID.test(`const org = await this.prisma.organization.findUnique({
      where: { id: tenantId },
      select: { slug: true },
    });`),
    ).toBe(true);
    // …while the two correct patterns are left alone.
    expect(BARE_BY_ID.test(`tx.organization.findUnique({ where: { id: tenantId } })`)).toBe(false);
    expect(BARE_BY_ID.test(`await orgByTenantId(this.prisma, tenantId, { slug: true })`)).toBe(false);

    // Secret-hash negative control: both real offender shapes are caught…
    expect(
      BARE_BY_SECRET_HASH.test(`const org = await this.prisma.organization.findFirst({
      where: { triggerIngestTokenHash: presented },
      select: { id: true, slug: true },
    });`),
    ).toBe(true);
    expect(
      BARE_BY_SECRET_HASH.test(`const org = await this.prisma.organization.findFirst({
      where: { opsgenieWebhookSecretHash: hash },
      select: { id: true, slug: true },
    });`),
    ).toBe(true);
    // …while the resolvers that replaced them are left alone.
    expect(
      BARE_BY_SECRET_HASH.test(`await resolveOrgByIngestTokenHash(this.prisma, presented)`),
    ).toBe(false);
    expect(
      BARE_BY_SECRET_HASH.test(`await resolveOrgByOpsgenieSecretHash(this.prisma, hash)`),
    ).toBe(false);
    // The fallback inside libs/persistence is NOT under this app's tree, but the
    // receiver check still distinguishes a tenant-scoped transaction handle.
    expect(
      BARE_BY_SECRET_HASH.test(`tx.organization.findFirst({ where: { triggerIngestTokenHash: h } })`),
    ).toBe(false);
  });
});
