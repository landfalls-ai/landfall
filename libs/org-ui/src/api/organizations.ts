// organizations.ts — organization-level reads that are not settings (feature
// 20260904-091743): the admins list any member may read, for the
// "organization settings are managed by your admins" page.
import { apiBase, fetchJson, orgPath } from '@landfall/warroom-ui';

export interface OrgAdmin {
  displayName: string;
}

export async function listAdmins(slug: string): Promise<OrgAdmin[]> {
  return fetchJson<OrgAdmin[]>(`${orgPath(slug)}/admins`);
}

/** `GET /o/:slug/organization` — any active member (moved here from the
 * web's onboarding api with the settings surface, specs/20260914-090029-
 * edge-desktop-parity P3a; the onboarding module stays web-only). */
export interface Organization {
  id: string;
  slug: string;
  name: string;
  workspaceUrl: string;
  scimEnabled?: boolean;
  scimBaseUrl?: string;
}

export async function getOrganization(slug: string): Promise<Organization> {
  return fetchJson(`${apiBase()}/o/${encodeURIComponent(slug)}/organization`);
}

/** The member and membership shapes the invitations and onboarding apis
 * share (moved with `invitations.ts`; the web's onboarding api re-exports). */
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
