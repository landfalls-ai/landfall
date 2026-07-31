// Feature 043, task T058 — the ONE place the three branches are chosen.
//
// The behaviour that matters most here is the one that looks like a bug: an
// internal organization in an environment with no Keycloak gets an EMPTY branch
// list and an operator error, NOT a password fallback. A silent fallback would
// be exactly the privilege confusion this feature exists to remove — Landfall
// personnel would quietly gain a credential path the design says they must not
// have.

import { allowsPassword, resolveAuthBranch, tenantOidcBranch } from '../src/branch-resolver';
import type { BranchOrganization } from '../src/branch-resolver';

const BASE = {
  tenantIdpEnabled: true,
  keycloakIssuer: 'https://kc.landfall.test/realms/landfall',
  publicBaseUrl: 'https://api.landfalls.ai',
};

function org(overrides: Partial<BranchOrganization> = {}): BranchOrganization {
  return {
    id: 'org-a',
    slug: 'acme',
    isInternal: false,
    ssoRequired: false,
    ownerUserId: 'owner-1',
    provider: null,
    ...overrides,
  };
}

const ACTIVE = { id: 'idp-1', displayName: 'Okta', status: 'active' };

describe('resolveAuthBranch — internal organizations', () => {
  it('yields ONLY keycloak, never a password branch', () => {
    const result = resolveAuthBranch({ ...BASE, organization: org({ isInternal: true }) });
    expect(result.branches).toEqual([{ kind: 'keycloak', issuer: BASE.keycloakIssuer }]);
    expect(allowsPassword(result)).toBe(false);
  });

  it('yields an EMPTY list and an operator error when the environment has no Keycloak', () => {
    // This is `dev`, which is deployed without Keycloak entirely.
    const result = resolveAuthBranch({
      ...BASE,
      keycloakIssuer: undefined,
      organization: org({ isInternal: true }),
    });
    expect(result.branches).toEqual([]);
    expect(result.operatorError).toMatch(/internal/i);
    // The assertion that matters: NOT a password fallback.
    expect(allowsPassword(result)).toBe(false);
  });

  it('keeps keycloak even when the org would otherwise have a tenant provider', () => {
    const result = resolveAuthBranch({
      ...BASE,
      organization: org({ isInternal: true, provider: ACTIVE }),
    });
    expect(result.branches.map((b) => b.kind)).toEqual(['keycloak']);
  });
});

describe('resolveAuthBranch — customer organizations', () => {
  it('NEVER yields a keycloak branch for a non-internal organization (FR-050)', () => {
    for (const o of [
      org(),
      org({ provider: ACTIVE }),
      org({ provider: ACTIVE, ssoRequired: true }),
      org({ provider: { ...ACTIVE, status: 'disabled' } }),
    ]) {
      const result = resolveAuthBranch({ ...BASE, organization: o });
      expect(result.branches.some((b) => b.kind === 'keycloak')).toBe(false);
    }
  });

  it('yields password when the platform switch is off — today’s behaviour', () => {
    const result = resolveAuthBranch({
      ...BASE,
      tenantIdpEnabled: false,
      organization: org({ provider: ACTIVE }),
    });
    expect(result.branches).toEqual([{ kind: 'password' }]);
  });

  it('yields tenant-oidc PLUS password when a provider is active and SSO is not required', () => {
    const result = resolveAuthBranch({ ...BASE, organization: org({ provider: ACTIVE }) });
    expect(result.branches.map((b) => b.kind)).toEqual(['tenant-oidc', 'password']);
    expect(tenantOidcBranch(result)?.startUrl).toBe(
      'https://api.landfalls.ai/o/acme/auth/sso/start',
    );
  });

  it('drops password when SSO is required', () => {
    const result = resolveAuthBranch({
      ...BASE,
      organization: org({ provider: ACTIVE, ssoRequired: true }),
      userId: 'member-9',
    });
    expect(result.branches.map((b) => b.kind)).toEqual(['tenant-oidc']);
  });

  // FR-043. The single most common way this feature fails in the field is
  // "we misconfigured our IdP and now nobody, including the person who could
  // fix it, can get in". This is the line that prevents it.
  it('RE-ADDS password for the organization OWNER even when SSO is required (break-glass)', () => {
    const result = resolveAuthBranch({
      ...BASE,
      organization: org({ provider: ACTIVE, ssoRequired: true }),
      userId: 'owner-1',
    });
    expect(result.branches.map((b) => b.kind)).toEqual(['tenant-oidc', 'password']);
    expect(allowsPassword(result)).toBe(true);
  });

  it('does not treat an unknown caller as the owner', () => {
    const result = resolveAuthBranch({
      ...BASE,
      organization: org({ provider: ACTIVE, ssoRequired: true, ownerUserId: null }),
      userId: undefined,
    });
    expect(allowsPassword(result)).toBe(false);
  });

  it.each([['draft'], ['verified'], ['disabled']])(
    'falls back to password for a %s provider — only `active` is usable',
    (status) => {
      const result = resolveAuthBranch({
        ...BASE,
        organization: org({ provider: { ...ACTIVE, status } }),
      });
      expect(result.branches).toEqual([{ kind: 'password' }]);
    },
  );
});
