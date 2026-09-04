// orgSignin.ts — feature 045. The typed client for the org-first sign-in
// surfaces (contracts/org-signin.md).
//
// Note what `getOrgAuthMethods` does NOT return: an organization name, id,
// provider name or issuer. The server will not give an anonymous caller any of
// those (FR-008), so the picker can only ever display the slug the person
// typed. A friendlier name for a RECALLED organization comes from a previous
// authenticated session (`GET /me` → `sessionOrganization`), never from here.

// Types are declared locally rather than imported from `@landfall/contracts` —
// the web app has no path alias for it and every other module here does the
// same (see `api/slo.ts`). They mirror `libs/contracts/src/dto/tenant-idp.ts`
// and `dto/auth.ts`.

import { API_BASE, fetchJson, orgPath } from './client';

export type OrgAuthMethodView =
  | { kind: 'password' }
  | { kind: 'sso'; startUrl: string }
  | { kind: 'keycloak'; startUrl: string };

export interface OrgAuthMethodsView {
  /** Whether this deployment mounts customer federation (`TENANT_IDP_ENABLED`). */
  federationAvailable?: boolean;
  /** Empty ⇒ sign-in is unavailable for this organization (FR-003). */
  methods: OrgAuthMethodView[];
}

export interface SwitchOrganizationView {
  accessToken: string | null;
  /** feature 114: present exactly when accessToken is (a re-mint). */
  refreshToken?: string;
  orgSlug: string;
  startUrl?: string;
}

/**
 * How does this organization authenticate? Unauthenticated, and always `200` —
 * a slug that does not exist answers identically to a password-branch
 * organization, so a failure here is a genuine network/server failure and
 * nothing else.
 *
 * ALWAYS call this fresh. Never cache the answer and never derive it from the
 * recall list: an organization that has enabled SSO since the last visit must
 * not get a password form (FR-005, SC-009).
 */
export async function getOrgAuthMethods(slug: string): Promise<OrgAuthMethodsView> {
  return fetchJson(`${orgPath(slug)}/auth/methods`);
}

/**
 * Move this session to another organization (FR-025). Distinct from signing
 * out: the current session is left untouched and stays valid only for its own
 * organization.
 *
 * `accessToken: null` is not a failure — it means re-minting would have been a
 * privilege widening, and `startUrl` is where the browser should authenticate
 * instead.
 */
export async function switchOrganization(slug: string): Promise<SwitchOrganizationView> {
  return fetchJson(`${API_BASE}/auth/switch-organization`, {
    method: 'POST',
    body: { slug },
  });
}
