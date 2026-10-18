// Org invitations: list / send / revoke / accept.
import { apiBase, fetchJson, fetchVoid, orgPath } from '@landfall/warroom-ui';
import type { Membership, User } from './organizations';
import { LANDFALL_CONTACT_EMAIL } from '@landfall/contracts';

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
  /** specs/20261017-oncall-contact-details (S1): the organization just joined,
   * so the contact step can call its self routes. */
  organizationSlug?: string;
}

export async function listInvitations(slug: string): Promise<Invitation[]> {
  return fetchJson(`${orgPath(slug)}/invitations`);
}

/**
 * Shown when an invitation is refused for the member limit (HTTP 402) and the
 * response carries no message of its own. The server sends the same sentence
 * (`MEMBER_LIMIT_REACHED_MESSAGE` in core-api's invitations service). No plan,
 * price or upgrade is offered, because none can be bought (operator decision
 * 2026-10-06, plan language D4).
 */
export const MEMBER_LIMIT_REACHED_MESSAGE = `Your organization has reached its member limit. Write to ${LANDFALL_CONTACT_EMAIL} and we will raise it.`;

/** The `mapError` `sendInvitation` uses, exported so the 402 fallback is testable. */
export function invitationErrorMessage(status: number, message: string): string {
  return status === 402 && message.startsWith('Request failed') ? MEMBER_LIMIT_REACHED_MESSAGE : message;
}

export async function sendInvitation(slug: string, email: string, role: string): Promise<Invitation> {
  return fetchJson(`${orgPath(slug)}/invitations`, {
    method: 'POST',
    body: { email, role },
    mapError: invitationErrorMessage,
  });
}

export async function revokeInvitation(slug: string, id: string): Promise<void> {
  await fetchVoid(`${orgPath(slug)}/invitations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function acceptInvitation(token: string): Promise<AcceptInvitationResponse> {
  return fetchJson(`${apiBase()}/invitations/accept`, { method: 'POST', body: { token } });
}
