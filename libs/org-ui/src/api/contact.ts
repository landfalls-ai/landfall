// contact.ts — specs/20261017-oncall-contact-details. Browser-side mirror of
// the member-contact routes (this lib cannot import `@landfall/contracts`).
// The self routes carry no user id: the server keys them by the signed-in
// person. Phone, time zone and order are personal data: they are read and
// written here and never logged, tracked or put in a query key.
import { fetchJson, fetchResponse, fetchVoid, orgPath } from '@landfall/warroom-ui';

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
export type ContactField = 'phone' | 'timeZone' | 'order' | 'secondEmail';
export type ContactFieldErrors = Partial<Record<ContactField, string>>;

/** A 400 whose `issues[]` named fields: each message belongs next to its field.
 * The server's messages are fixed strings that never repeat what was sent. */
export class ContactValidationError extends Error {
  constructor(readonly fields: ContactFieldErrors) {
    super('Some details need another look.');
    this.name = 'ContactValidationError';
  }
}

const FIELDS: readonly string[] = ['phone', 'timeZone', 'order', 'secondEmail'];

/** Pure: map a validation body's `issues[]` (`{path, message}`) to fields. */
export function fieldErrorsFromIssues(issues: unknown): ContactFieldErrors {
  const out: ContactFieldErrors = {};
  if (!Array.isArray(issues)) return out;
  for (const raw of issues) {
    const issue = raw as { path?: unknown; message?: unknown };
    if (typeof issue.path !== 'string' || typeof issue.message !== 'string') continue;
    const field = issue.path.split('.')[0] ?? '';
    if (FIELDS.includes(field) && !out[field as ContactField]) out[field as ContactField] = issue.message;
  }
  return out;
}

export async function saveMyContact(slug: string, input: ContactInput): Promise<MyContact> {
  const res = await fetchResponse(me(slug), { method: 'PUT', body: input });
  if (res.ok) return (await res.json()) as MyContact;
  let body: { message?: unknown; error?: unknown; issues?: unknown } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* no body */
  }
  if (res.status === 400) {
    const fields = fieldErrorsFromIssues(body.issues);
    if (Object.keys(fields).length > 0) throw new ContactValidationError(fields);
  }
  const msg = typeof body.message === 'string' && body.message ? body.message : typeof body.error === 'string' && body.error ? body.error : `Request failed (${res.status})`;
  throw new Error(msg);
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
