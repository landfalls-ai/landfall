// org-signin.service.spec.ts — feature 045, SC-002 / SC-003 / SC-011.
//
// Three properties are asserted here, and each is asserted in the specific form
// the spec asks for rather than a convenient approximation.
//
//  • SC-002 — "the set of methods offered is exactly `resolveAuthBranch`'s
//    output, asserted against the same function, not a reimplementation." So
//    the expectations below CALL `resolveAuthBranch` and compare. A test that
//    restated the policy as literals would pass forever after the policy
//    changed, which is the failure mode SC-002 is written to prevent.
//
//  • SC-011 — "a request for a nonexistent slug and one for a password-branch
//    organization are indistinguishable — identical body and status, and no
//    timing signal that separates them." The body half is a byte comparison of
//    the serialized responses. The timing half is asserted as the QUERY TRACE:
//    same count, same order, same shape. See research D4 for why that is the
//    assertable form of the requirement, and what it does and does not prove.
//
//  • SC-003 — an internal organization in a Keycloak-less environment fails
//    closed, with the operator error recorded and no password form.

import { Logger } from '@nestjs/common';
import { resolveAuthBranch, type BranchOrganization } from '@landfall/auth';
import { OrgSignInService, UNMATCHABLE_TENANT_ID, keycloakIssuerOf } from './org-signin.service';

const PUBLIC_BASE_URL = 'https://api.landfalls.ai';
const KEYCLOAK = {
  url: 'https://api-dev.landfalls.ai/auth',
  realm: 'landfall',
  clientId: 'landfall-core',
  clientSecret: 'secret',
  cliClientId: 'landfall-cli',
};

interface OrgRow {
  id: string;
  slug: string;
  name: string;
  isInternal: boolean;
  ssoRequired: boolean;
  ownerUserId: string | null;
  sessionGeneration: number;
}

interface ProviderRow {
  id: string;
  displayName: string;
  status: string;
}

/** One recorded Prisma call — the unit SC-011's timing half is compared over. */
interface Call {
  model: string;
  where: unknown;
}

function harness(options: {
  org?: OrgRow;
  provider?: ProviderRow;
  tenantIdpEnabled?: boolean;
  keycloak?: typeof KEYCLOAK | undefined;
}) {
  const calls: Call[] = [];

  // Mirrors the real query path (see org-signin.service.ts's header): a SECURITY
  // DEFINER slug->id resolve, then the organization row and the provider row, each
  // read INSIDE `withTenant`. The earlier mock modelled a plain
  // `organization.findUnique({ where: { slug } })`, which cannot work in production —
  // that path is pre-authentication, so no tenant is set, and under RLS as
  // `landfall_app` it returns zero rows for every organization. The endpoint then
  // answered "password" for all of them, including internal ones. Mocking the shape
  // the code no longer uses is how a spec keeps passing while the feature is broken.
  const models = {
    organization: {
      findUnique: (args: { where: unknown }) => {
        calls.push({ model: 'organization', where: args.where });
        const where = args.where as { id?: string };
        return Promise.resolve(options.org && where.id === options.org.id ? options.org : null);
      },
    },
    tenantIdentityProvider: {
      findUnique: (args: { where: unknown }) => {
        calls.push({ model: 'tenantIdentityProvider', where: args.where });
        const where = args.where as { tenantId?: string };
        return Promise.resolve(
          options.provider && options.org && where.tenantId === options.org.id
            ? options.provider
            : null,
        );
      },
    },
  };

  const prisma = {
    ...models,
    // `withTenant(prisma, id, fn)` opens a transaction and issues
    // `set_config('app.tenant_id', …)` on the tx client before running fn. The tx mock
    // therefore needs `$executeRaw` as well as the models, or withTenant throws before
    // the query under test ever runs.
    $transaction: (fn: (tx: unknown) => unknown) =>
      Promise.resolve(fn({ ...models, $executeRaw: () => Promise.resolve(0) })),
    $executeRaw: () => Promise.resolve(0),
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('landfall_resolve_tenant_by_slug')) {
        const slug = values[0] as string;
        calls.push({ model: 'resolveTenantBySlug', where: { slug } });
        return Promise.resolve([{ id: options.org && options.org.slug === slug ? options.org.id : null }]);
      }
      return Promise.resolve([]);
    },
  };

  const config = {
    keycloakOptional: 'keycloak' in options ? options.keycloak : KEYCLOAK,
    tenantIdp: { enabled: options.tenantIdpEnabled ?? true, allowInsecureHttp: false },
    publicBaseUrl: PUBLIC_BASE_URL,
  };

  const audited: unknown[] = [];
  const audit = {
    record: (entry: unknown) => {
      audited.push(entry);
      return Promise.resolve(undefined);
    },
  };

  const service = new OrgSignInService(
    prisma as never,
    config as never,
    audit as never,
  );
  return { service, calls, audited };
}

function branchOrg(overrides: Partial<BranchOrganization> = {}): BranchOrganization {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'acme',
    isInternal: false,
    ssoRequired: false,
    ownerUserId: 'owner-1',
    provider: null,
    ...overrides,
  };
}

function row(overrides: Partial<OrgRow> = {}): OrgRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'acme',
    name: 'Acme',
    isInternal: false,
    ssoRequired: false,
    ownerUserId: 'owner-1',
    sessionGeneration: 0,
    ...overrides,
  };
}

/**
 * The expectation, computed by calling the SAME function the service calls.
 * This is what makes SC-002 an assertion about agreement rather than about a
 * hand-copied literal.
 */
function expectedMethods(
  organization: BranchOrganization,
  opts: { tenantIdpEnabled?: boolean; keycloak?: boolean } = {},
) {
  const resolution = resolveAuthBranch({
    organization,
    tenantIdpEnabled: opts.tenantIdpEnabled ?? true,
    ...(opts.keycloak === false
      ? {}
      : { keycloakIssuer: keycloakIssuerOf(KEYCLOAK.url, KEYCLOAK.realm) }),
    publicBaseUrl: PUBLIC_BASE_URL,
  });
  return resolution.branches.map((branch) => {
    switch (branch.kind) {
      case 'password':
        return { kind: 'password' };
      case 'tenant-oidc':
        return { kind: 'sso', startUrl: branch.startUrl };
      case 'keycloak':
        return {
          kind: 'keycloak',
          startUrl: `${PUBLIC_BASE_URL}/o/${encodeURIComponent(organization.slug)}/auth/keycloak/start`,
        };
    }
  });
}

describe('OrgSignInService — the offered methods ARE resolveAuthBranch’s output (SC-002)', () => {
  it('password-only organization', async () => {
    const { service } = harness({ org: row() });
    const view = await service.methodsFor('acme');
    expect(view.methods).toEqual(expectedMethods(branchOrg()));
  });

  it('active provider, SSO not required — tenant-oidc PLUS password', async () => {
    const provider = { id: 'idp-1', displayName: 'Okta', status: 'active' };
    const { service } = harness({ org: row(), provider });
    const view = await service.methodsFor('acme');
    expect(view.methods).toEqual(expectedMethods(branchOrg({ provider })));
    expect(view.methods).toHaveLength(2);
  });

  it('active provider, SSO REQUIRED — no password branch is offered', async () => {
    const provider = { id: 'idp-1', displayName: 'Okta', status: 'active' };
    const { service } = harness({ org: row({ ssoRequired: true }), provider });
    const view = await service.methodsFor('acme');
    expect(view.methods).toEqual(expectedMethods(branchOrg({ ssoRequired: true, provider })));
    expect(view.methods.some((m) => m.kind === 'password')).toBe(false);
  });

  it('a provider that is not `active` falls back to password (resolver step 5)', async () => {
    const provider = { id: 'idp-1', displayName: 'Okta', status: 'draft' };
    const { service } = harness({ org: row(), provider });
    const view = await service.methodsFor('acme');
    expect(view.methods).toEqual(expectedMethods(branchOrg({ provider })));
    expect(view.methods).toEqual([{ kind: 'password' }]);
  });

  it('the PLATFORM SWITCH wins over an active provider (resolver step 2)', async () => {
    const provider = { id: 'idp-1', displayName: 'Okta', status: 'active' };
    const { service } = harness({ org: row(), provider, tenantIdpEnabled: false });
    const view = await service.methodsFor('acme');
    expect(view.methods).toEqual(
      expectedMethods(branchOrg({ provider }), { tenantIdpEnabled: false }),
    );
    expect(view.methods).toEqual([{ kind: 'password' }]);
  });

  it('an internal organization gets keycloak and ONLY keycloak', async () => {
    const { service } = harness({ org: row({ slug: 'landfall', isInternal: true }) });
    const view = await service.methodsFor('landfall');
    expect(view.methods).toEqual(
      expectedMethods(branchOrg({ slug: 'landfall', isInternal: true })),
    );
    expect(view.methods.some((m) => m.kind === 'password')).toBe(false);
  });

  it('a newly created organization defaults to password (US3 scenario 3)', async () => {
    // `is_internal` is operator-set via SQL only and a fresh org has no
    // provider, so this is structural rather than a code path anyone can get
    // wrong — asserted anyway, because "structural" is a claim worth checking.
    const { service } = harness({ org: row({ slug: 'brand-new' }) });
    expect((await service.methodsFor('brand-new')).methods).toEqual([{ kind: 'password' }]);
  });
});

describe('OrgSignInService — the response NEVER carries more than the methods (FR-008)', () => {
  it('drops the provider display name, provider id and issuer', async () => {
    const provider = { id: 'idp-secret-1', displayName: 'Acme Okta', status: 'active' };
    const { service } = harness({ org: row({ name: 'Acme Incorporated' }), provider });
    const body = JSON.stringify(await service.methodsFor('acme'));

    expect(body).not.toContain('Acme Incorporated'); // organization name
    expect(body).not.toContain('idp-secret-1'); // provider id
    expect(body).not.toContain('Acme Okta'); // provider display name
    expect(body).not.toContain('realms'); // the keycloak issuer
    expect(body).not.toContain('11111111-1111-4111-8111-111111111111'); // the organization id
  });
});

describe('OrgSignInService — an unknown slug is indistinguishable (SC-011)', () => {
  it('returns a BYTE-IDENTICAL body to a password-branch organization', async () => {
    const known = harness({ org: row() });
    const unknown = harness({ org: row() });

    const a = JSON.stringify(await known.service.methodsFor('acme'));
    const b = JSON.stringify(await unknown.service.methodsFor('no-such-org-9f2c'));

    expect(b).toBe(a);
    expect(b).toBe('{"methods":[{"kind":"password"}],"federationAvailable":true}');
  });

  it('does the SAME AMOUNT OF WORK — same query count, order and shape', async () => {
    const known = harness({ org: row() });
    const unknown = harness({ org: row() });

    await known.service.methodsFor('acme');
    await unknown.service.methodsFor('no-such-org-9f2c');

    // THREE queries either way: the SECURITY DEFINER slug->id resolve, the organization
    // row, and the provider row. A short-circuit that skipped the later ones for an
    // unknown slug is exactly the observable difference this asserts against.
    //
    // The count went 2 -> 3 when the lookup stopped using a plain
    // `organization.findUnique({ where: { slug } })`, which returns nothing under RLS on
    // this pre-authentication path. What matters is not the number but that the two
    // traces are IDENTICAL — that is the property, and it is asserted directly below.
    expect(known.calls).toHaveLength(3);
    expect(unknown.calls).toHaveLength(3);
    expect(known.calls.map((c) => c.model)).toEqual(unknown.calls.map((c) => c.model));
    expect(known.calls.map((c) => c.model)).toEqual([
      'resolveTenantBySlug',
      'organization',
      'tenantIdentityProvider',
    ]);

    // For an unknown slug the last two run against a value that cannot match — the same
    // index work, no result.
    expect(unknown.calls[1].where).toEqual({ id: UNMATCHABLE_TENANT_ID });
    expect(unknown.calls[2].where).toEqual({ tenantId: UNMATCHABLE_TENANT_ID });
    expect(known.calls[2].where).toEqual({ tenantId: '11111111-1111-4111-8111-111111111111' });
  });

  it('never 404s and never throws for an unknown slug', async () => {
    const { service } = harness({});
    await expect(service.methodsFor('whatever')).resolves.toEqual({
      methods: [{ kind: 'password' }],
      federationAvailable: true,
    });
  });
});

describe('OrgSignInService — fail closed (SC-003, FR-003)', () => {
  it('an internal org with NO Keycloak yields an empty list, never a password fallback', async () => {
    const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, audited } = harness({
      org: row({ slug: 'landfall', isInternal: true }),
      keycloak: undefined,
    });

    const view = await service.methodsFor('landfall');

    expect(view.methods).toEqual([]);
    expect(view.methods.some((m) => m.kind === 'password')).toBe(false);

    // The operator error is recorded where operators look...
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0][0])).toContain('landfall');
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({
      action: 'auth.branch_unavailable',
      outcome: 'denied',
    });

    // ...and nowhere the caller can see it.
    expect(JSON.stringify(view)).toBe('{"methods":[],"federationAvailable":true}');
    errors.mockRestore();
  });
});

describe('keycloakIssuerOf', () => {
  it('matches the expression the token verifier pins', () => {
    // Two spellings of one URL is how a relying party redirects to an issuer
    // its own verifier then rejects.
    expect(keycloakIssuerOf('https://api-dev.landfalls.ai/auth/', 'landfall')).toBe(
      'https://api-dev.landfalls.ai/auth/realms/landfall',
    );
  });
});
