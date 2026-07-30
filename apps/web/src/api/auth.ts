// Native email+password auth (feature 037, US1/US2) — the default sign-in
// method. Both calls resolve with the same VerifyResponse shape the old
// magic-link verify step used, so the rest of the onboarding flow (create
// org, workspace) is unchanged.
import { API_BASE, fetchJson, fetchVoid } from './client';
import type { VerifyResponse } from './onboarding';

export async function register(email: string, password: string): Promise<VerifyResponse> {
  return fetchJson(`${API_BASE}/auth/register`, { method: 'POST', body: { email, password } });
}

export async function login(email: string, password: string): Promise<VerifyResponse> {
  return fetchJson(`${API_BASE}/auth/login`, { method: 'POST', body: { email, password } });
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
