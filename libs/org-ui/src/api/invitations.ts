// Org invitations: list / send / revoke / accept.
import {  apiBase, fetchJson, fetchVoid, orgPath } from '@landfall/warroom-ui';
import type { Membership, User } from './organizations';

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface Invitation {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
}

export interface AcceptInvitationResponse {
  accessToken: string;
  /** feature 114: silent-refresh companion — see `setSession` in `client.ts`. */
  refreshToken?: string;
  user: User;
  memberships: Membership[];
  /** False when the invited account has no native password yet — the accept
   * page offers "create your password" so the invitee isn't left with only a
   * 1-hour session and no way to sign back in. */
  passwordSet?: boolean;
  /** Feature 099: true when this acceptance created the account. Only the
   * server can answer it (see the contract's own note on why the client-side
   * proxy is wrong), and the funnel needs it so an existing person joining a
   * second organization is not counted as a new registration. */
  created?: boolean;
}

export async function listInvitations(slug: string): Promise<Invitation[]> {
  return fetchJson(`${orgPath(slug)}/invitations`);
}

export async function sendInvitation(slug: string, email: string, role: string): Promise<Invitation> {
  return fetchJson(`${orgPath(slug)}/invitations`, {
    method: 'POST',
    body: { email, role },
    mapError: (status, message) =>
      status === 402 && message.startsWith('Request failed')
        ? "You've reached your plan's seat limit — upgrade to invite more people."
        : message,
  });
}

export async function revokeInvitation(slug: string, id: string): Promise<void> {
  await fetchVoid(`${orgPath(slug)}/invitations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function acceptInvitation(token: string): Promise<AcceptInvitationResponse> {
  return fetchJson(`${apiBase()}/invitations/accept`, { method: 'POST', body: { token } });
}
