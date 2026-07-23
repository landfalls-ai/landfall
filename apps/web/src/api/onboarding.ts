// Onboarding: magic-link auth + organization creation.
import { API_BASE, fetchJson, fetchVoid } from './client';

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

export async function requestMagicLink(email: string): Promise<void> {
  await fetchVoid(`${API_BASE}/onboarding/magic-link`, { method: 'POST', body: { email } });
}

export async function verifyToken(token: string): Promise<VerifyResponse> {
  return fetchJson(`${API_BASE}/onboarding/verify`, { method: 'POST', body: { token } });
}

export async function createOrganization(name: string, slug: string): Promise<Organization> {
  return fetchJson(`${API_BASE}/onboarding/organizations`, { method: 'POST', body: { name, slug } });
}
