// Onboarding: organization creation. Sign-in itself is native register/login
// (see api/auth.ts) — the default path since feature 037.
import { API_BASE, fetchJson } from './client';

export interface User {
  id: string;
  email: string;
  [key: string]: unknown;
}

export interface Membership {
  organizationId: string;
  role: string;
  [key: string]: unknown;
}

export interface VerifyResponse {
  accessToken: string;
  /** feature 114: silent-refresh companion — see `setSession` in `client.ts`. */
  refreshToken?: string;
  user: User;
  memberships: Membership[];
}

export interface Organization {
  id: string;
  slug: string;
  name: string;
  workspaceUrl: string;
  [key: string]: unknown;
}

export async function createOrganization(name: string, slug: string): Promise<Organization> {
  return fetchJson(`${API_BASE}/onboarding/organizations`, { method: 'POST', body: { name, slug } });
}
