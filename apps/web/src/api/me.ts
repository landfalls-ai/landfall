// Feature 031 US3 — the connected user's own profile (self-scoped GET/PATCH /me).
import { API_BASE, fetchJson } from './client';

export interface MeProfile {
  displayName: string | null;
  email: string;
  kind?: 'member' | 'guest';
}

export interface UpdateProfileInput {
  displayName: string;
}

/** Read the caller's own profile. */
export async function getMe(): Promise<MeProfile> {
  return fetchJson(`${API_BASE}/me`);
}

/** Update the caller's own display name. */
export async function updateProfile(input: UpdateProfileInput): Promise<MeProfile> {
  return fetchJson(`${API_BASE}/me`, { method: 'PATCH', body: input });
}
