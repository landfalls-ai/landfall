// Native email+password auth (feature 037, US1/US2) — the default sign-in
// method. Both calls resolve with the same VerifyResponse shape the old
// magic-link verify step used, so the rest of the onboarding flow (create
// org, workspace) is unchanged.
import { API_BASE, fetchJson, fetchVoid } from './client';
import type { VerifyResponse } from './onboarding';
import type { CampaignCodes } from '../analytics/posture';

/**
 * Registers a native account. `campaign` is the visit's validated campaign
 * codes (analytics/campaign.ts), sent only when the visit carried some; core-api
 * validates them again, stores them with the account and stamps them on the
 * server-side `signup.completed` and `org.created` (paid-test measurement,
 * 2026-10-06). An older core-api ignores the field.
 */
export async function register(
  email: string,
  password: string,
  campaign?: CampaignCodes | null,
): Promise<VerifyResponse> {
  return fetchJson(`${API_BASE}/auth/register`, {
    method: 'POST',
    body: { email, password, ...(campaign ? { campaign } : {}) },
  });
}

/**
 * Sets the FIRST password on the caller's own, already-authenticated
 * account (2026-10-10) — e.g. right after accepting an invitation, while the
 * minted accept session is still in storage. Authenticated by that stored
 * session (see `authHeaders()`), not by the email: this replaces the old
 * `register()`-against-an-existing-email call, which a security fix closed
 * because it trusted a bare email match rather than a session.
 */
export async function setInitialPassword(password: string): Promise<void> {
  await fetchVoid(`${API_BASE}/auth/set-initial-password`, {
    method: 'POST',
    body: { password },
  });
}

/**
 * Feature 045: `orgSlug` is optional. When supplied, the server re-resolves
 * that organization's branch and refuses if it does not offer password (with
 * the same body a wrong password produces), and the session it mints is pinned
 * to that organization — which is what lets a later visit land there without
 * consulting browser storage (FR-023).
 */
export async function login(
  email: string,
  password: string,
  orgSlug?: string,
): Promise<VerifyResponse> {
  return fetchJson(`${API_BASE}/auth/login`, {
    method: 'POST',
    body: { email, password, ...(orgSlug ? { orgSlug } : {}) },
  });
}

export async function requestPasswordReset(email: string): Promise<void> {
  await fetchVoid(`${API_BASE}/auth/password-reset`, { method: 'POST', body: { email } });
}

export async function confirmPasswordReset(
  token: string,
  password: string,
): Promise<VerifyResponse> {
  return fetchJson(`${API_BASE}/auth/password-reset/confirm`, {
    method: 'POST',
    body: { token, password },
  });
}

/**
 * specs/20261010-cost-guardrails: confirm an email address from the emailed link. No session needed: the
 * link's token is the credential. Rejects with the server's message when the link is used or expired.
 */
export async function confirmEmailVerification(token: string): Promise<{ verified: true }> {
  return fetchJson(`${API_BASE}/auth/verify-email`, { method: 'POST', body: { token } });
}

/**
 * specs/20261010-cost-guardrails: ask for another confirmation link. Needs a signed-in session (the request
 * carries it); the server limits this to a few an hour and answers 429 with a message a person can read.
 */
export async function resendEmailVerification(): Promise<void> {
  await fetchVoid(`${API_BASE}/auth/verify-email/resend`, { method: 'POST' });
}

/**
 * feature 114: revoke the stored refresh chain server-side, so a stray copy
 * of the refresh token elsewhere (another tab, a second device) can't keep
 * silently refreshing after an explicit sign-out. Silent on an unknown/
 * already-revoked token (RFC 7009 convention, matches `landfall logout`) —
 * never throws, so a sign-out never gets stuck on a network blip.
 */
export async function revokeSession(refreshToken: string): Promise<void> {
  try {
    await fetchVoid(`${API_BASE}/auth/session-revoke`, { method: 'POST', body: { refreshToken } });
  } catch {
    /* best-effort — the local tokens are cleared regardless (see callers) */
  }
}
