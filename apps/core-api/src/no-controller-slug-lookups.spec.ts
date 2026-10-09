// no-controller-slug-lookups.spec.ts — a controller behind PoliciesGuard reads
// its tenant with `@OrgTenantId()`, never by resolving the slug again.
//
// PoliciesGuard already resolves `:slug` to a tenant id to run the OpenFGA
// check, and records it on the request. A handler that resolved the slug a
// second time did one extra query per request and, worse, acted on a lookup
// the caller was never checked against (the guard's own header describes the
// failure where the two lookups disagree). Same shape-of-the-code guard as
// `no-bare-slug-org-reads.spec.ts`.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC_ROOT = join(__dirname);

/**
 * Controllers that legitimately resolve a slug themselves because no
 * organization-scoped PoliciesGuard runs before them.
 */
const ALLOWED = new Set([
  // Session-only routes (no PoliciesGuard); billing is gated by entitlements.
  'billing/billing.controller.ts',
  // The hosted MCP gateway takes the slug from a signed envelope or the body.
  'mcp-gateway/mcp-gateway.controller.ts',
]);

function controllersUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...controllersUnder(full));
    else if (full.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

describe('controllers read the guard-resolved tenant', () => {
  it('no controller outside the allow-list calls resolveTenantIdBySlug', () => {
    const offenders = controllersUnder(SRC_ROOT)
      .map((file) => relative(SRC_ROOT, file))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => /resolveTenantIdBySlug\(/.test(readFileSync(join(SRC_ROOT, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
