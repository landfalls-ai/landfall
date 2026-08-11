// Per-tenant OIDC federation (feature 043) — the web client.
//
// Note what is NOT here: any way to read a client secret. The server's view
// type has no such field, so there is nothing to render and nothing to
// accidentally log to the console (FR-004).

import { API_BASE, fetchJson, fetchVoid } from './client';

export type TenantIdpStatus = 'draft' | 'verified' | 'active' | 'disabled';

export interface TenantIdpView {
  id: string;
  displayName: string;
  issuer: string;
  clientId: string;
  scopes: string[];
  status: TenantIdpStatus;
  lastVerifiedAt: string | null;
  testedAt: string | null;
  /** The DISPLAY NAME of the admin who tested — never their id (024/031). */
  testedBy: string | null;
  endpoints: {
    authorization: string;
    token: string;
    jwks: string;
    userinfo: string | null;
  };
}

export interface SetTenantIdpInput {
  displayName: string;
  issuer: string;
  discoveryUrl?: string;
  clientId: string;
  /** Write-only. Sent once, straight to the platform's secret store. */
  clientSecret: string;
  scopes?: string[];
}

export type DomainClaimStatus = 'pending' | 'verified' | 'lapsed';

export interface DomainClaimView {
  domain: string;
  status: DomainClaimStatus;
  recordName: string;
  recordType: 'TXT';
  recordValue: string;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
}

export interface SsoPolicyView {
  ssoRequired: boolean;
  jitProvisioningEnabled: boolean;
  defaultRoleId: string | null;
  ownerBreakGlassAvailable: true;
}

/** Domain routing at the generic sign-in page (unauthenticated). */
export interface DiscoverIdpView {
  method: 'password' | 'sso';
  redirectUrl?: string;
  /** The PROVIDER's name ("Okta") — never the organization's. */
  providerDisplayName?: string;
}

export async function discoverIdp(email: string): Promise<DiscoverIdpView> {
  return fetchJson(`${API_BASE}/auth/discover`, { method: 'POST', body: { email } });
}

export async function getIdentityProvider(slug: string): Promise<TenantIdpView> {
  return fetchJson(`${API_BASE}/o/${slug}/identity-provider`);
}

export async function setIdentityProvider(
  slug: string,
  input: SetTenantIdpInput,
  replace = false,
): Promise<TenantIdpView> {
  return fetchJson(`${API_BASE}/o/${slug}/identity-provider${replace ? '?replace=true' : ''}`, {
    method: 'PUT',
    body: input,
  });
}

export async function startProviderTest(slug: string): Promise<{ redirectUrl: string }> {
  return fetchJson(`${API_BASE}/o/${slug}/identity-provider/test`, { method: 'POST' });
}

export async function activateProvider(slug: string): Promise<TenantIdpView> {
  return fetchJson(`${API_BASE}/o/${slug}/identity-provider/activate`, { method: 'POST' });
}

export async function revalidateProvider(slug: string): Promise<TenantIdpView> {
  return fetchJson(`${API_BASE}/o/${slug}/identity-provider/revalidate`, { method: 'POST' });
}

export async function disableProvider(slug: string): Promise<TenantIdpView> {
  return fetchJson(`${API_BASE}/o/${slug}/identity-provider/disable`, { method: 'POST' });
}

export async function rotateProviderSecret(slug: string, clientSecret: string): Promise<void> {
  await fetchVoid(`${API_BASE}/o/${slug}/identity-provider/rotate-secret`, {
    method: 'POST',
    body: { clientSecret },
  });
}

export async function deleteProvider(slug: string): Promise<void> {
  await fetchVoid(`${API_BASE}/o/${slug}/identity-provider`, { method: 'DELETE' });
}

export async function listDomainClaims(slug: string): Promise<DomainClaimView[]> {
  return fetchJson(`${API_BASE}/o/${slug}/domains`);
}

export async function claimDomain(slug: string, domain: string): Promise<DomainClaimView> {
  return fetchJson(`${API_BASE}/o/${slug}/domains`, { method: 'POST', body: { domain } });
}

export async function verifyDomain(slug: string, domain: string): Promise<DomainClaimView> {
  return fetchJson(`${API_BASE}/o/${slug}/domains/${encodeURIComponent(domain)}/verify`, {
    method: 'POST',
  });
}

export async function revokeDomain(slug: string, domain: string): Promise<void> {
  await fetchVoid(`${API_BASE}/o/${slug}/domains/${encodeURIComponent(domain)}`, {
    method: 'DELETE',
  });
}

export async function getSsoPolicy(slug: string): Promise<SsoPolicyView> {
  return fetchJson(`${API_BASE}/o/${slug}/sso-policy`);
}

export async function setSsoPolicy(
  slug: string,
  input: Partial<Pick<SsoPolicyView, 'ssoRequired' | 'jitProvisioningEnabled' | 'defaultRoleId'>>,
): Promise<SsoPolicyView> {
  return fetchJson(`${API_BASE}/o/${slug}/sso-policy`, { method: 'PATCH', body: input });
}

/**
 * Mint a CLI-audience session from the current browser session.
 *
 * Feature 105: `nonce`, when given, also stores a redeemable poll grant
 * server-side — the CLI's fallback for browsers (Safari) that block the
 * push below. `port` stays REQUIRED here: it is what this page still uses
 * to attempt the (best-effort, no-longer-fatal-if-it-fails) local push.
 */
export async function cliHandoff(
  port: number,
  orgSlug?: string,
  nonce?: string,
): Promise<{ accessToken: string; expiresAt: string; orgSlug: string | null }> {
  return fetchJson(`${API_BASE}/auth/cli-handoff`, {
    method: 'POST',
    body: { port, orgSlug, nonce },
  });
}
