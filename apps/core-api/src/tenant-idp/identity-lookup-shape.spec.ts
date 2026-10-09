// Feature 043, task T018 — a structural assertion over the SOURCE.
//
// Two lookups must not exist anywhere in the codebase:
//
//   1. `user_identities` queried by `subject` ALONE. Two customer-controlled
//      providers may legitimately emit the same subject string; a bare-subject
//      lookup would let either resolve to the other's person.
//
//   2. An external subject compared against `users.id`. This one was LIVE
//      before this feature (`me.service.ts:findUser`), and became exploitable
//      the moment a customer could mint their own subjects.
//
// A behavioural test proves the code is right TODAY. This one is what stops
// the defect coming back — it fails on the diff that reintroduces the shape,
// not months later when someone happens to point an IdP at a victim's uuid.
// Cheap, blunt, and worth it for a tenant-isolation boundary.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC_ROOTS = [
  join(__dirname, '..', '..', 'src'),
  join(__dirname, '..', '..', '..', '..', 'libs'),
];

/** Every non-test TypeScript source file under the roots above. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.nx') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      sourceFiles(full, out);
      continue;
    }
    if (!full.endsWith('.ts')) continue;
    if (full.endsWith('.spec.ts') || full.endsWith('.integration-spec.ts')) continue;
    out.push(full);
  }
  return out;
}

function allSources(): Array<{ path: string; text: string }> {
  return SRC_ROOTS.flatMap((root) => sourceFiles(root)).map((path) => ({
    path,
    text: readFileSync(path, 'utf8'),
  }));
}

/** Collapse whitespace so a multi-line Prisma call reads as one string. */
function flatten(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/**
 * Strip comments before pattern-matching.
 *
 * Without this, prose ABOUT a forbidden pattern reads as the pattern itself —
 * and the files most likely to explain why something is forbidden are exactly
 * the files where it matters. (This test caught precisely that on its first
 * run: `tenant-auth.controller.ts`'s header says it must never carry an
 * `EntitlementsGuard`, and the naive check flagged the sentence.)
 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

/**
 * The marker a site must carry to look up a `User` by an id that came from a
 * token subject.
 *
 * Such a lookup is CORRECT when the subject is one Landfall itself minted — a
 * native or tenant-OIDC session's `sub` IS our own `User.id`, and was never
 * attacker-chosen. It is an IMPERSONATION PRIMITIVE when the subject came from
 * a customer's identity provider.
 *
 * A grep cannot tell those apart, so the convention is that the legitimate
 * sites say so explicitly. The value of the test is not the marker; it is that
 * reintroducing the defect now requires someone to write the marker on a line
 * where it is untrue, rather than to write two innocuous-looking lines.
 */
const MINTED_MARKER = 'LANDFALL-MINTED-SUBJECT';

describe('identity lookup shape (feature 043, INV-1)', () => {
  const sources = allSources();

  it('finds source files to inspect (guards against a silently empty sweep)', () => {
    expect(sources.length).toBeGreaterThan(100);
  });

  it('never queries userIdentity by `subject` alone', () => {
    // A `where` clause mentioning `subject` must also carry a discriminator:
    // `provider`, `issuer` or `tenantId`. `subject` on its own is the defect.
    const offenders: string[] = [];
    for (const { path, text } of sources) {
      const flat = flatten(text);
      const calls = flat.match(/userIdentity\s*\.\s*\w+\s*\(\s*\{.*?\}\s*\)/g) ?? [];
      for (const call of calls) {
        const where = /where:\s*\{(.*?)\}\s*,\s*(select|include|data|update|create)/.exec(call);
        const clause = where?.[1] ?? call;
        if (!clause.includes('subject')) continue;
        const discriminated =
          clause.includes('provider') || clause.includes('issuer') || clause.includes('tenantId');
        if (!discriminated) offenders.push(`${path}: ${call.slice(0, 160)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('compares a token subject to `users.id` ONLY at explicitly-marked, Landfall-minted sites', () => {
    // The exact shape that was live in `me.service.ts` before this feature.
    const patterns = [
      /user\s*\.\s*find(Unique|First)\s*\(\s*\{\s*where:\s*\{\s*id:\s*sub\b/,
      /user\s*\.\s*find(Unique|First)\s*\(\s*\{\s*where:\s*\{\s*id:\s*subject\b/,
    ];
    const offenders: string[] = [];
    for (const { path, text } of sources) {
      const flat = flatten(stripComments(text));
      if (!patterns.some((p) => p.test(flat))) continue;
      // The site exists — it must declare, in the original source, that the
      // subject in question is one Landfall minted.
      if (!text.includes(MINTED_MARKER)) offenders.push(relative(process.cwd(), path));
    }
    expect(offenders).toEqual([]);
  });

  it('marks exactly the two sites that are allowed to do it, and no more', () => {
    // A drift alarm. If a third file starts resolving a subject as a primary
    // key, that is a decision someone should have to justify in review.
    const marked = sources
      .filter(({ text }) => text.includes(MINTED_MARKER))
      .map(({ path }) => relative(process.cwd(), path).replace(/\\/g, '/'))
      .sort();
    expect(marked).toEqual([
      'apps/core-api/src/onboarding/me.service.ts',
      // Grandbo epic (Story 3, research.md R12): resolves the acting admin's
      // display name for a manually-created entry's "added by <name>"
      // provenance, without importing OnboardingModule (a real cycle — see
      // org-memory.module.ts's own comment). Same LANDFALL-MINTED-SUBJECT
      // reasoning as me.service.ts, reviewed and justified here per this
      // test's own stated purpose (a third site is a decision, not a drift).
      'apps/core-api/src/org-memory/org-memory-admin.controller.ts',
      'apps/core-api/src/tenant-idp/identity-resolver.service.ts',
    ]);
  });

  it('has no unique index on `subject` alone in the Prisma schema', () => {
    const schema = readFileSync(
      join(__dirname, '..', '..', '..', '..', 'libs', 'persistence', 'prisma', 'schema.prisma'),
      'utf8',
    );
    const model = /model UserIdentity \{([\s\S]*?)\n\}/.exec(schema)?.[1] ?? '';
    expect(model).not.toMatch(/subject\s+String\s+@unique/);
    expect(model).not.toMatch(/@@unique\(\[subject\]\)/);
    // Both composite constraints must be present.
    expect(model).toMatch(/@@unique\(\[provider,\s*issuer,\s*subject\]\)/);
    expect(model).toMatch(/@@unique\(\[tenantId,\s*provider,\s*subject\]\)/);
  });

  it('does not gate the sign-in surface on a plan entitlement (FR-059/FR-060)', () => {
    // The premium gate belongs on the CONFIGURATION controllers and nowhere
    // else. If it ever appears here, a billing lapse becomes a lockout — which
    // is the failure mode the operator's downgrade decision exists to forbid.
    const signInSurface = stripComments(
      readFileSync(join(__dirname, 'tenant-auth.controller.ts'), 'utf8'),
    );
    expect(signInSurface).not.toMatch(/@RequiresEntitlement/);
    expect(signInSurface).not.toMatch(/EntitlementsGuard/);

    const authService = stripComments(
      readFileSync(join(__dirname, 'tenant-auth.service.ts'), 'utf8'),
    );
    expect(authService).not.toMatch(/hasFeature|resolveEntitlements|RequiresEntitlement/);

    // And the native password paths — the freemium default — are untouched.
    for (const file of ['auth.service.ts', 'auth.controller.ts', 'password-reset.service.ts']) {
      const text = stripComments(readFileSync(join(__dirname, '..', 'auth', file), 'utf8'));
      expect(text).not.toMatch(/RequiresEntitlement|EntitlementsGuard/);
    }
  });

  it('does not supply safe-fetch’s test-only classifier seam from production code, EXCEPT the reviewed dev/CI exemption composition', () => {
    // specs/106-url-ssrf-boundary (R6) legitimized a SECOND, non-test caller of
    // this seam: `devExemptAddressPolicy`/`devExemptHostnamePolicy`
    // (`@landfall/net-policy`), composed by production code specifically to
    // widen loopback/private/CGNAT/unique-local ONLY outside production
    // (never the raw ad-hoc classifier a hostile-server TEST supplies). A line
    // supplying the override is allowed ONLY when its value is exactly one of
    // those two named functions — never an inline arbitrary
    // `(address) => ({allowed: true})`-shaped bypass, which this still catches.
    const REVIEWED_EXEMPTION = /classify(?:Address|Hostname)Override\s*:.*devExempt(?:Address|Hostname)Policy\(/;
    const OVERRIDE_LINE = /classify(?:Address|Hostname)Override\s*:/;
    const offenders = sources
      .filter(({ text }) =>
        text.split('\n').some((line) => OVERRIDE_LINE.test(line) && !REVIEWED_EXEMPTION.test(line)),
      )
      .map(({ path }) => relative(process.cwd(), path))
      // The declaration site itself is expected.
      .filter((p) => !p.endsWith('safe-fetch.ts'));
    expect(offenders).toEqual([]);
  });
});
