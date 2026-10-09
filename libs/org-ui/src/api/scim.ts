// scim.ts — 594-scim-onboarding, the web client for SCIM admin (contracts/scim-admin.md).
//
// Mirrors tenant-idp.ts's conventions. Note what the mutating group routes do
// NOT do: neither PUT nor DELETE carries the group name in the path (senior
// design review R17/S8) — a raw path segment cannot safely carry a name
// containing `/`, `.`, or spaces.

import { apiBase, fetchJson, fetchVoid } from '@landfall/warroom-ui';

/** Returned once, at enable/rotate time — never re-fetchable. */
export interface EnabledScim {
  token: string;
}

export interface ScimGroupRoleMappingView {
  /** As stored — lowercased, trimmed. */
  groupName: string;
  roleKey: string;
  updatedAt: string;
  /** Display name, or `null`. Never a raw user id (024/031). */
  updatedBy: string | null;
}

/** Enables SCIM (or rotates, if already enabled). The raw token is shown once. */
export async function enableScim(slug: string): Promise<EnabledScim> {
  return fetchJson(`${apiBase()}/o/${slug}/scim/enable`, { method: 'POST' });
}

export async function disableScim(slug: string): Promise<void> {
  await fetchVoid(`${apiBase()}/o/${slug}/scim/disable`, { method: 'POST' });
}

export async function listGroupMappings(slug: string): Promise<ScimGroupRoleMappingView[]> {
  return fetchJson(`${apiBase()}/o/${slug}/scim/groups`);
}

/** Create-or-update. `groupName` travels in the body, never a path segment. */
export async function setGroupMapping(
  slug: string,
  groupName: string,
  roleKey: string,
): Promise<ScimGroupRoleMappingView> {
  return fetchJson(`${apiBase()}/o/${slug}/scim/groups`, {
    method: 'PUT',
    body: { groupName, roleKey },
  });
}

/** `groupName` travels as a query parameter, never a path segment. */
export async function removeGroupMapping(slug: string, groupName: string): Promise<void> {
  await fetchVoid(
    `${apiBase()}/o/${slug}/scim/groups?groupName=${encodeURIComponent(groupName)}`,
    { method: 'DELETE' },
  );
}
