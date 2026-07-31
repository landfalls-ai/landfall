// branch-resolver.ts — feature 043, FR-056 / SC-010.
//
// THE ONE PLACE the three authentication branches are chosen. Web sign-in, the
// `landfall` CLI, and feature 042's hosted connector all delegate here. A
// second implementation must not exist: SC-010 is verified by there being
// exactly one call-deciding site in the codebase, and this is it.
//
// The function performs no I/O of its own — the caller supplies an already-read
// organization record. That keeps it pure, exhaustively unit-testable, and
// usable from a Nest service, a WebSocket handshake, or a test with equal ease.

/** How an organization's people may authenticate. */
export type AuthBranch =
  | { kind: 'password' }
  | { kind: 'tenant-oidc'; providerId: string; displayName: string; startUrl: string }
  | { kind: 'keycloak'; issuer: string };

/** The organization facts the decision depends on. Read once by the caller. */
export interface BranchOrganization {
  id: string;
  slug: string;
  /** Landfall's OWN personnel organization. Operator-set, never admin-settable. */
  isInternal: boolean;
  /** FR-041: members must use the org's provider; password sign-in is refused. */
  ssoRequired: boolean;
  /** The organization owner, who always retains break-glass (FR-043). */
  ownerUserId: string | null;
  /** The org's provider, when one exists in a usable state. */
  provider?: { id: string; displayName: string; status: string } | null;
}

export interface BranchContext {
  organization: BranchOrganization;
  /** Set when the caller is a known user — enables the owner break-glass check. */
  userId?: string;
  /** The platform-level switch (`TENANT_IDP_ENABLED`). */
  tenantIdpEnabled: boolean;
  /**
   * The Keycloak issuer URL, or `undefined` when this environment has no
   * Keycloak at all. `dev` is deployed without one, and that must yield "there
   * is no personnel branch" rather than a boot failure or a silent fallback.
   */
  keycloakIssuer?: string;
  /** Base URL used to build the tenant-OIDC start URL. */
  publicBaseUrl: string;
}

/** Result of {@link resolveAuthBranch}, with the reason an empty list is empty. */
export interface BranchResolution {
  branches: AuthBranch[];
  /**
   * Set only when `branches` is empty. An empty list is always an operator
   * problem, never a user one, so it carries an explanation for the log rather
   * than being silently indistinguishable from "no methods configured".
   */
  operatorError?: string;
}

/**
 * The ONE place the three branches are chosen. The order is significant and
 * fail-closed at every step.
 *
 *  1. An **internal** organization gets `keycloak` and ONLY `keycloak`. Landfall
 *     personnel do not have a customer path. If this environment has no
 *     Keycloak, the list is EMPTY and sign-in fails closed with an operator
 *     error — never a fallback to password. An internal org silently falling
 *     back to a password would be exactly the privilege confusion this feature
 *     exists to remove.
 *  2. Platform switch off → password.
 *  3. An `active` provider exists → tenant-oidc, plus password unless the org
 *     requires SSO.
 *  4. `ssoRequired` and the caller is the OWNER → password is re-added
 *     (FR-043, break-glass, undisableable, audited on every use).
 *  5. Otherwise → password.
 *
 * **Never**: a `keycloak` branch for a non-internal organization (FR-050).
 * After slice 6 that is not a policy check but a structural property — step 1
 * is the only place a `keycloak` branch is produced anywhere in the codebase.
 */
export function resolveAuthBranch(ctx: BranchContext): BranchResolution {
  const { organization: org } = ctx;

  // 1. Landfall personnel.
  if (org.isInternal) {
    if (!ctx.keycloakIssuer) {
      return {
        branches: [],
        operatorError:
          `Organization "${org.slug}" is marked internal, but this environment has no Keycloak ` +
          `configured. Internal organizations authenticate through Keycloak only; there is ` +
          `deliberately no password fallback for them.`,
      };
    }
    return { branches: [{ kind: 'keycloak', issuer: ctx.keycloakIssuer }] };
  }

  const password: AuthBranch = { kind: 'password' };

  // 2. Platform switch off — today's behaviour, and the default.
  if (!ctx.tenantIdpEnabled) {
    return { branches: [password] };
  }

  // 3. An active provider.
  const provider = org.provider;
  if (provider && provider.status === 'active') {
    const branches: AuthBranch[] = [
      {
        kind: 'tenant-oidc',
        providerId: provider.id,
        displayName: provider.displayName,
        startUrl: `${ctx.publicBaseUrl.replace(/\/$/, '')}/o/${org.slug}/auth/sso/start`,
      },
    ];
    // 4. Break-glass: the owner keeps a password path even under `ssoRequired`.
    //    This cannot be disabled — an organization that misconfigures its IdP
    //    after requiring SSO must always be recoverable by its owner without
    //    operator intervention (FR-043, SC-009).
    if (!org.ssoRequired || (ctx.userId !== undefined && ctx.userId === org.ownerUserId)) {
      branches.push(password);
    }
    return { branches };
  }

  // 5. No usable provider — password, exactly as before this feature.
  return { branches: [password] };
}

/** True when {@link resolveAuthBranch} offers the password branch. */
export function allowsPassword(resolution: BranchResolution): boolean {
  return resolution.branches.some((b) => b.kind === 'password');
}

/** The tenant-OIDC branch, when one is offered. */
export function tenantOidcBranch(
  resolution: BranchResolution,
): Extract<AuthBranch, { kind: 'tenant-oidc' }> | undefined {
  return resolution.branches.find(
    (b): b is Extract<AuthBranch, { kind: 'tenant-oidc' }> => b.kind === 'tenant-oidc',
  );
}
