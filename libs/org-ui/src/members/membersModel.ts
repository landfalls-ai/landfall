// membersModel: the people table's rows (specs/20261018-ui-overhaul, FR-028, T061).
// The Members section lists people first. `GET /o/:slug/members` returns active
// members only (user id, display name, role; the email is deliberately left out
// of that response), and invitations come from their own route, so the table is
// one list built from both: members as "Active", pending invitations as "Invited",
// an invitation past its date as "Invite expired". Accepted and revoked
// invitations are history, not people, and are dropped. Pure, so it is unit tested.
import type { Invitation, OrgMember } from '../api';
import type { ContactStatusItem } from '../api/contact';
import { NO_CONTACT_BADGE, PHONE_FIRST_BADGE } from '../features/contact/model';

export type PersonStatus = 'active' | 'invited' | 'expired';

export interface PersonRow {
  /** Unique within the table. */
  key: string;
  /** A member's display name, or an invitee's email (all there is to call them). */
  name: string;
  /** The role key (`admin`, `responder`, ...). */
  role: string;
  status: PersonStatus;
  userId?: string;
  /** Set on an invited row: what revoking acts on. */
  invitationId?: string;
}

/** Said at the Role field and nowhere else. */
export const ROLE_HELP = 'Admin manages settings. Responder joins incidents. Viewer reads.';

export const INVITE_ROLES = ['admin', 'responder', 'viewer'] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

/** Said at the Email field when an address cannot be one. */
export const INVITE_EMAIL_ERROR = 'Enter a full email address, like teammate@company.com.';

/**
 * Whether `value` could be an email address: something, an @, something with a dot after it, no
 * spaces. Deliberately loose: the server is the judge of a real address, this only stops a typo
 * from becoming a request now that the form is no longer submitted natively (`type="email"` only
 * validates a native submit, and the footer button is not one).
 */
export function isPlausibleEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/** An invitation's role as an invite-form role: a role the form does not offer falls back to the default. */
export function inviteRoleOf(role: string): InviteRole {
  return (INVITE_ROLES as readonly string[]).includes(role) ? (role as InviteRole) : 'responder';
}

export function buildPeopleRows(members: readonly OrgMember[], invitations: readonly Invitation[]): PersonRow[] {
  const people: PersonRow[] = members
    .map((m) => ({ key: `member:${m.userId}`, name: m.displayName, role: m.role, status: 'active' as const, userId: m.userId }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const invited: PersonRow[] = [];
  for (const inv of invitations) {
    const status = inv.status === 'pending' ? 'invited' : inv.status === 'expired' ? 'expired' : null;
    if (!status) continue;
    invited.push({ key: `invite:${inv.id}`, name: inv.email, role: inv.role, status, invitationId: inv.id });
  }
  invited.sort((a, b) => a.name.localeCompare(b.name));
  return [...people, ...invited];
}

/**
 * What the heading's count leaves out: "Members (1)" counts the people who have joined, and the table
 * also lists those invited. "2 invited", "1 invite expired", or both; empty when there are none.
 */
export function invitationsMeta(rows: readonly PersonRow[]): string {
  const invited = rows.filter((r) => r.status === 'invited').length;
  const expired = rows.filter((r) => r.status === 'expired').length;
  const parts: string[] = [];
  if (invited > 0) parts.push(`${invited} invited`);
  if (expired > 0) parts.push(`${expired} ${expired === 1 ? 'invite' : 'invites'} expired`);
  return parts.join(', ');
}

export function statusLabel(status: PersonStatus): string {
  if (status === 'active') return 'Active';
  if (status === 'invited') return 'Invited';
  return 'Invite expired';
}

/** The On-call contact cell: what an admin may know without revealing anything. Empty for a row with no account yet. */
export function contactLabel(row: PersonRow, status: ReadonlyMap<string, ContactStatusItem>): string {
  if (!row.userId) return '';
  const item = status.get(row.userId);
  if (!item) return '';
  if (item.state !== 'configured') return NO_CONTACT_BADGE;
  return item.phoneFirstNoPhone ? PHONE_FIRST_BADGE : 'Set';
}
