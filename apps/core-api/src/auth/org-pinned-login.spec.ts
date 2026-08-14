// org-pinned-login.spec.ts — feature 045, SC-010 / SC-014.
//
// Two properties, and the second is the one that makes the first safe.
//
//  • SC-010 — "password sign-in for a password-branch organization is
//    unchanged, and no existing session is invalidated by the deploy." So the
//    `orgSlug`-absent path must mint EXACTLY what it minted before: an unpinned
//    session, with no `amr`, no `tid`, no `sgen`.
//
//  • SC-014 — "a session pinned to organization A never grants access to
//    organization B — switching organization yields a differently-pinned
//    session, and the old one is not silently reused." The pin assertion itself
//    is 043's `assertOrgPin`, exercised here at the boundary this feature newly
//    puts sessions through.
//
// Also asserted: a password sign-in naming an organization whose branch
// excludes password is refused with the SAME body a wrong password produces. A
// distinct message would tell an unauthenticated caller which check they
// tripped.

import { UnauthorizedException } from '@nestjs/common';
import { assertOrgPin, OrgPinViolation } from '@landfall/auth';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';
import { SwitchOrganizationService } from './switch-organization.service';
import { OrgSignInService } from '../tenant-idp/org-signin.service';

const PASSWORD = 'correct-horse-battery-staple';
const PUBLIC_BASE_URL = 'https://api.landfalls.ai';

interface OrgSpec {
  id: string;
  slug: string;
  isInternal?: boolean;
  ssoRequired?: boolean;
  sessionGeneration?: number;
  provider?: { id: string; displayName: string; status: string } | null;
}

/**
 * Run something that must be refused, and return the refusal typed. Written as
 * a helper so the assertions below can compare refusal SHAPES without every
 * call site carrying a `.catch(e => e as ...)` union.
 */
async function refusalOf(run: () => Promise<unknown>): Promise<UnauthorizedException> {
  try {
    await run();
  } catch (error) {
    if (error instanceof UnauthorizedException) return error;
    throw error;
  }
  throw new Error('expected the call to be refused, but it resolved');
}

async function harness(orgs: OrgSpec[], opts: { membershipIn?: string[] } = {}) {
  const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const rows = orgs.map((o) => ({
    id: o.id,
    slug: o.slug,
    name: o.slug,
    isInternal: o.isInternal ?? false,
    ssoRequired: o.ssoRequired ?? false,
    ownerUserId: null,
    sessionGeneration: o.sessionGeneration ?? 0,
  }));

  // OrgSignInService resolves the slug through landfall_resolve_tenant_by_slug and reads
  // rows inside `withTenant`, because a plain findUnique-by-slug returns nothing under
  // RLS on a pre-authentication path. The mock mirrors that.
  const models: Record<string, unknown> = {};
  const prisma: Record<string, unknown> = {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) =>
      Promise.resolve(
        strings.join('?').includes('landfall_resolve_tenant_by_slug')
          ? [{ id: rows.find((r) => r.slug === values[0])?.id ?? null }]
          : [],
      ),
    $executeRaw: () => Promise.resolve(0),
    $transaction: (fn: (tx: unknown) => unknown) =>
      Promise.resolve(fn({ ...models, $executeRaw: () => Promise.resolve(0) })),
  };
  Object.assign(models, {
    organization: {
      findUnique: (args: { where: { slug?: string; id?: string } }) =>
        Promise.resolve(
          rows.find((r) => r.slug === args.where.slug || r.id === args.where.id) ?? null,
        ),
    },
    tenantIdentityProvider: {
      findUnique: (args: { where: { tenantId: string } }) =>
        Promise.resolve(orgs.find((o) => o.id === args.where.tenantId)?.provider ?? null),
    },
    user: {
      findUnique: () =>
        Promise.resolve({
          id: 'user-1',
          email: 'a@b.test',
          emailVerified: true,
          passwordHash,
        }),
    },
    membership: {
      findMany: () => Promise.resolve([]),
      findUnique: (args: { where: { tenantId_userId: { tenantId: string } } }) => {
        const allowed = opts.membershipIn ?? orgs.map((o) => o.id);
        return Promise.resolve(
          allowed.includes(args.where.tenantId_userId.tenantId) ? { status: 'active' } : null,
        );
      },
    },
  });
  Object.assign(prisma, models);

  const config = {
    keycloakOptional: {
      url: 'https://kc.test/auth',
      realm: 'landfall',
      clientId: 'c',
      clientSecret: 's',
      cliClientId: 'cli',
    },
    tenantIdp: { enabled: true, allowInsecureHttp: false },
    publicBaseUrl: PUBLIC_BASE_URL,
  };

  const signed: Array<{ sub: string; claims: Record<string, unknown> }> = [];
  const sessions = {
    signSession: (sub: string, _email: string, claims: Record<string, unknown> = {}) => {
      signed.push({ sub, claims });
      return Promise.resolve('token');
    },
  };
  // feature 114: AuthService/SwitchOrganizationService now also mint a
  // refresh token alongside the access token. This suite is about org
  // PINNING, so a stub that just satisfies the shape is exactly right.
  const cliRefresh = {
    mint: () => Promise.resolve({ refreshToken: 'refresh-token', expiresAt: new Date() }),
  };

  const branches = new OrgSignInService(
    prisma as never,
    config as never,
    { record: () => Promise.resolve(undefined) } as never,
  );
  // `AuthService` now asks which organizations the caller belongs to, so a
  // sign-in that names none can still put them in theirs when there is exactly
  // one. Mirrors `membershipIn` so each test's membership shape drives it.
  const organizations = {
    listForUser: () => {
      const allowed = opts.membershipIn ?? orgs.map((o) => o.id);
      return Promise.resolve(
        orgs.filter((o) => allowed.includes(o.id)).map((o) => ({ slug: o.slug, name: o.slug, role: 'owner' })),
      );
    },
    // `AuthService.sessionResult` reads memberships through this (issue
    // #1308's fix) instead of a bare cross-tenant Prisma read — this test
    // suite only cares about pinning, so an empty list is fine.
    listMembershipsForUser: () => Promise.resolve([]),
  };
  const auth = new AuthService(
    prisma as never,
    sessions as never,
    branches,
    organizations as never,
    // Feature 102: sign-in now records attempts and outcomes. This suite is
    // about ORG PINNING, so a disabled emitter is exactly right — and it also
    // asserts the useful thing incidentally, that an emitter which sends
    // nothing changes no sign-in behaviour whatsoever.
    { capture: () => undefined, enabled: false } as never,
    cliRefresh as never,
  );
  const switcher = new SwitchOrganizationService(
    prisma as never,
    sessions as never,
    branches,
    cliRefresh as never,
  );

  return { auth, switcher, signed };
}

describe('POST /auth/login — orgSlug ABSENT resolves the caller\'s own organization', () => {
  // ⚠️ SUPERSEDES 045's SC-010 ("the orgSlug-absent path mints EXACTLY what it
  // minted before: an unpinned session"). Sign-in no longer asks which
  // organization you are entering, so the absent case stopped being the rare
  // fallback it was under org-first and became the NORMAL path. Leaving it
  // unpinned would mean every ordinary sign-in produced a session that cannot
  // answer "which organization am I in", which is the question the removed
  // picker used to answer.
  //
  // The safety property SC-010 actually protects — that no session is pinned to
  // an organization its owner does not belong to — is strictly preserved: the
  // pin is derived from the caller's OWN active memberships, and only when
  // there is exactly one candidate.
  it('pins to the sole organization the caller belongs to', async () => {
    const { auth, signed } = await harness([
      { id: '33333333-3333-4333-8333-333333333333', slug: 'acme', sessionGeneration: 3 },
    ]);
    await auth.login('a@b.test', PASSWORD);
    expect(signed).toHaveLength(1);
    expect(signed[0].claims).toEqual({
      amr: 'pwd',
      tid: '33333333-3333-4333-8333-333333333333',
      sgen: 3,
    });
  });

  it('stays UNPINNED when the caller belongs to several organizations', async () => {
    const { auth, signed } = await harness([
      { id: '33333333-3333-4333-8333-333333333333', slug: 'acme' },
      { id: '44444444-4444-4444-8444-444444444444', slug: 'globex' },
    ]);
    await auth.login('a@b.test', PASSWORD);
    expect(signed[0].claims).toEqual({});
  });

  it('stays UNPINNED when the caller belongs to none (on their way to creating one)', async () => {
    const { auth, signed } = await harness(
      [{ id: '33333333-3333-4333-8333-333333333333', slug: 'acme' }],
      { membershipIn: [] },
    );
    await auth.login('a@b.test', PASSWORD);
    expect(signed[0].claims).toEqual({});
  });

  it('an unknown orgSlug still behaves exactly like an absent one', async () => {
    const { auth, signed } = await harness([
      { id: '33333333-3333-4333-8333-333333333333', slug: 'acme', sessionGeneration: 3 },
    ]);
    await auth.login('a@b.test', PASSWORD, 'no-such-org');
    expect(signed[0].claims).toEqual({
      amr: 'pwd',
      tid: '33333333-3333-4333-8333-333333333333',
      sgen: 3,
    });
  });
});

describe('POST /auth/login — orgSlug PRESENT pins the session (FR-023)', () => {
  it('carries amr=pwd, the tenant id, and the current session generation', async () => {
    const { auth, signed } = await harness([
      { id: '33333333-3333-4333-8333-333333333333', slug: 'acme', sessionGeneration: 7 },
    ]);
    await auth.login('a@b.test', PASSWORD, 'acme');
    expect(signed[0].claims).toEqual({ amr: 'pwd', tid: '33333333-3333-4333-8333-333333333333', sgen: 7 });
  });

  it('refuses an SSO-REQUIRED organization with the SAME body as a wrong password', async () => {
    const { auth } = await harness([
      {
        id: '33333333-3333-4333-8333-333333333333',
        slug: 'acme',
        ssoRequired: true,
        provider: { id: 'idp-1', displayName: 'Okta', status: 'active' },
      },
    ]);

    const refusedBranch = await refusalOf(() => auth.login('a@b.test', PASSWORD, 'acme'));
    const wrongPassword = await refusalOf(() => auth.login('a@b.test', 'wrong', 'acme'));

    expect(JSON.stringify(refusedBranch.getResponse())).toBe(
      JSON.stringify(wrongPassword.getResponse()),
    );
    expect(refusedBranch.getStatus()).toBe(wrongPassword.getStatus());
  });

  it('refuses an INTERNAL organization — no password path exists for personnel', async () => {
    const { auth } = await harness([{ id: '55555555-5555-4555-8555-555555555555', slug: 'landfall', isInternal: true }]);
    await expect(auth.login('a@b.test', PASSWORD, 'landfall')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});

describe('POST /auth/switch-organization (SC-014)', () => {
  it('yields a DIFFERENTLY-pinned session, never an unpinned one', async () => {
    const { switcher, signed } = await harness([
      { id: '33333333-3333-4333-8333-333333333333', slug: 'acme' },
      { id: '44444444-4444-4444-8444-444444444444', slug: 'globex', sessionGeneration: 2 },
    ]);

    const result = await switcher.switchTo({
      userId: 'user-1',
      email: 'a@b.test',
      slug: 'globex',
      amr: 'pwd',
    });

    // feature 114: the re-mint now also carries a refresh token — the stub
    // `cliRefresh.mint()` above always returns 'refresh-token'.
    expect(result).toEqual({ accessToken: 'token', refreshToken: 'refresh-token', orgSlug: 'globex' });
    expect(signed[0].claims).toEqual({ amr: 'pwd', tid: '44444444-4444-4444-8444-444444444444', sgen: 2 });
  });

  it('does NOT re-mint into an SSO-required org — it returns that org’s startUrl', async () => {
    const { switcher, signed } = await harness([
      { id: '33333333-3333-4333-8333-333333333333', slug: 'acme' },
      {
        id: '44444444-4444-4444-8444-444444444444',
        slug: 'globex',
        ssoRequired: true,
        provider: { id: 'idp-1', displayName: 'Okta', status: 'active' },
      },
    ]);

    const result = await switcher.switchTo({
      userId: 'user-1',
      email: 'a@b.test',
      slug: 'globex',
      amr: 'pwd',
    });

    expect(result.accessToken).toBeNull();
    expect(result.startUrl).toBe(`${PUBLIC_BASE_URL}/o/globex/auth/sso/start`);
    expect(signed).toHaveLength(0);
  });

  it('refuses a non-member with the uniform refusal — never a membership oracle', async () => {
    const { switcher } = await harness(
      [
        { id: '33333333-3333-4333-8333-333333333333', slug: 'acme' },
        { id: '44444444-4444-4444-8444-444444444444', slug: 'globex' },
      ],
      { membershipIn: ['33333333-3333-4333-8333-333333333333'] },
    );

    const nonMember = await refusalOf(() =>
      switcher.switchTo({ userId: 'user-1', email: 'a@b.test', slug: 'globex', amr: 'pwd' }),
    );
    const unknownOrg = await refusalOf(() =>
      switcher.switchTo({ userId: 'user-1', email: 'a@b.test', slug: 'nope', amr: 'pwd' }),
    );

    expect(JSON.stringify(nonMember.getResponse())).toBe(
      JSON.stringify(unknownOrg.getResponse()),
    );
    expect(nonMember.getResponse()).toEqual({ error: 'authentication_failed' });
  });
});

describe('the pin itself — a session for A is refused on B (SC-014)', () => {
  it('refuses a wrong tenant, and a revoked generation', () => {
    expect(() =>
      assertOrgPin({ pinnedTenantId: '33333333-3333-4333-8333-333333333333', routeTenantId: '44444444-4444-4444-8444-444444444444' }),
    ).toThrow(OrgPinViolation);

    // Same organization, but the org-wide revocation moved the generation on.
    expect(() =>
      assertOrgPin({
        pinnedTenantId: '33333333-3333-4333-8333-333333333333',
        routeTenantId: '33333333-3333-4333-8333-333333333333',
        sessionGeneration: 1,
        currentSessionGeneration: 2,
      }),
    ).toThrow(OrgPinViolation);

    // The freshly-minted one is fine.
    expect(() =>
      assertOrgPin({
        pinnedTenantId: '33333333-3333-4333-8333-333333333333',
        routeTenantId: '33333333-3333-4333-8333-333333333333',
        sessionGeneration: 2,
        currentSessionGeneration: 2,
      }),
    ).not.toThrow();
  });
});
