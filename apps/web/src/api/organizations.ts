// organizations.ts — organization-level reads that are not settings (feature
// 20260904-091743): the admins list any member may read, for the
// "organization settings are managed by your admins" page.
import { fetchJson, orgPath } from './client';

export interface OrgAdmin {
  displayName: string;
}

export async function listAdmins(slug: string): Promise<OrgAdmin[]> {
  return fetchJson<OrgAdmin[]>(`${orgPath(slug)}/admins`);
}
