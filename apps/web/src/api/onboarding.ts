// Onboarding: organization creation. Sign-in itself is native register/login
// (see api/auth.ts) — the default path since feature 037.
import { API_BASE, fetchJson } from './client';

export type { Membership, User } from '@landfall/org-ui/src/api/organizations';
import type { Membership, Organization, User } from '@landfall/org-ui/src/api/organizations';

export interface VerifyResponse {
  accessToken: string;
  /** feature 114: silent-refresh companion — see `setSession` in `client.ts`. */
  refreshToken?: string;
  user: User;
  memberships: Membership[];
}

export type { Organization } from '@landfall/org-ui/src/api/organizations';

export async function createOrganization(name: string, slug: string): Promise<Organization> {
  return fetchJson(`${API_BASE}/onboarding/organizations`, { method: 'POST', body: { name, slug } });
}

export { getOrganization } from '@landfall/org-ui/src/api/organizations';
