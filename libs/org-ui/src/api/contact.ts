// contact.ts — specs/20261017-oncall-contact-details. Browser-side mirror of
// the member-contact routes (this lib cannot import `@landfall/contracts`).
// The self routes carry no user id: the server keys them by the signed-in
// person. Phone, time zone and order are personal data: they are read and
// written here and never logged, tracked or put in a query key.
import { fetchJson, fetchVoid, orgPath } from '@landfall/warroom-ui';

export type ContactMethod = 'slack' | 'email' | 'phone';

/** One member's details as the server returns them (the contract's flat
 * `MemberContactView`): nulls for what is not saved, an empty order before any
 * save. */
export interface MyContact {
  /** Details have been saved: the reminder ends. */
  configured: boolean;
  /** The member chose "Not now" and has not saved since. */
  skipped: boolean;
  phone: string | null;
  timeZone: string | null;
  order: ContactMethod[];
  secondEmail: string | null;
  updatedAt: string | null;
}

/** What the form sends. `null` clears the phone or the second email; the time
 * zone and a non-empty order are required. */
export interface ContactInput {
  phone?: string | null;
  timeZone: string;
  order: ContactMethod[];
  secondEmail?: string | null;
}

export type ContactState = 'configured' | 'skipped' | 'none';

export interface ContactStatusItem {
  userId: string;
  state: ContactState;
  phoneFirstNoPhone: boolean;
}

/** One person's details, as an admin sees them after asking to reveal them. */
export type MemberContactView = MyContact;

const me = (slug: string): string => `${orgPath(slug)}/me/contact`;

export async function getMyContact(slug: string): Promise<MyContact> {
  return fetchJson(me(slug));
}
export async function saveMyContact(slug: string, input: ContactInput): Promise<MyContact> {
  return fetchJson(me(slug), { method: 'PUT', body: input });
}
/** "Not now" on the invitation step: stops the reminder without saving anything. */
export async function skipMyContact(slug: string): Promise<void> {
  return fetchVoid(`${me(slug)}/skip`, { method: 'POST' });
}

/** Admin only. States and reasons, never values. */
export async function listContactStatus(slug: string): Promise<ContactStatusItem[]> {
  const res = await fetchJson<{ items: ContactStatusItem[] }>(`${orgPath(slug)}/members/contact-status`);
  return res.items;
}
/** Admin only. Every call is an audited read, so it is made on demand and never cached by a list. */
export async function revealMemberContact(slug: string, userId: string): Promise<MemberContactView> {
  return fetchJson(`${orgPath(slug)}/members/${encodeURIComponent(userId)}/contact`);
}
