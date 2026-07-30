// Native email+password auth (feature 037, US1/US2) — the default sign-in
// method. Both calls resolve with the same VerifyResponse shape the old
// magic-link verify step used, so the rest of the onboarding flow (create
// org, workspace) is unchanged.
import { API_BASE, fetchJson } from './client';
import type { VerifyResponse } from './onboarding';

export async function register(email: string, password: string): Promise<VerifyResponse> {
  return fetchJson(`${API_BASE}/auth/register`, { method: 'POST', body: { email, password } });
}

export async function login(email: string, password: string): Promise<VerifyResponse> {
  return fetchJson(`${API_BASE}/auth/login`, { method: 'POST', body: { email, password } });
}
