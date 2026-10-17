// model.ts — pure helpers and copy for the on-call contact details
// (specs/20261017-oncall-contact-details). No React, no network.
import { isValidContactPhone } from '@landfall/contracts/src/dto/member-contact';
import type { ContactFieldErrors, ContactInput, ContactMethod, ContactStatusItem, MyContact } from '../../api/contact';

export const CONTACT_QUESTION = "How should we reach you when you're on call?";
export const PRIVACY_LINE = "Only you and your organization's admins can see your phone number.";
export const SECOND_EMAIL_NOTE =
  'A second email is used like your account email. When a page goes to it, the address is recorded as the destination.';
export const PHONE_NOT_YET_NOTE = 'Calls and texts are not sent yet. Your number is kept for when they are, and pages follow the next method in your list.';

export const DEFAULT_ORDER: readonly ContactMethod[] = ['slack', 'email', 'phone'];
export const METHOD_LABEL: Record<ContactMethod, string> = {
  slack: 'Slack message',
  email: 'Email',
  phone: 'Phone',
};

export const NO_CONTACT_BADGE = 'No contact details';
export const PHONE_FIRST_BADGE = 'Prefers phone, no number';

/** The editable draft; every field a string so inputs stay controlled. */
export interface ContactDraft {
  phone: string;
  timeZone: string;
  order: ContactMethod[];
  secondEmail: string;
}

export function draftFrom(contact: Pick<MyContact, 'phone' | 'timeZone' | 'order' | 'secondEmail'> | null | undefined, zoneSuggestion: string): ContactDraft {
  return {
    phone: contact?.phone ?? '',
    timeZone: contact?.timeZone ?? zoneSuggestion,
    order: contact?.order && contact.order.length > 0 ? [...contact.order] : [...DEFAULT_ORDER],
    secondEmail: contact?.secondEmail ?? '',
  };
}

/** Empty strings clear the phone or second email; the draft always carries a zone. */
export function toInput(draft: ContactDraft): ContactInput {
  const phone = draft.phone.trim();
  const secondEmail = draft.secondEmail.trim();
  return {
    phone: phone === '' ? null : phone,
    timeZone: draft.timeZone.trim(),
    order: [...draft.order],
    secondEmail: secondEmail === '' ? null : secondEmail,
  };
}

export const PHONE_FIELD_MESSAGE = 'Enter a mobile number with its country code, starting with +, for example +1 415 555 0100.';

/** Quick checks before the round trip, per field. The phone uses the SAME
 *  rule as the server (`isValidContactPhone` from the contracts: a leading +
 *  and libphonenumber's validity check), so a number the form accepts is a
 *  number the server accepts. Messages never repeat what was typed. */
export function draftFieldErrors(draft: ContactDraft): ContactFieldErrors {
  const out: ContactFieldErrors = {};
  const phone = draft.phone.trim();
  if (phone !== '' && !isValidContactPhone(phone)) out.phone = PHONE_FIELD_MESSAGE;
  if (draft.timeZone.trim() === '') out.timeZone = 'Choose your time zone.';
  if (draft.order.length === 0) out.order = 'Choose at least one way to reach you.';
  const email = draft.secondEmail.trim();
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out.secondEmail = 'That second email does not look right.';
  return out;
}

export function draftErrors(draft: ContactDraft): string[] {
  return Object.values(draftFieldErrors(draft));
}

/** True when the first choice is a phone the person has not given. */
export function phoneFirstWithoutNumber(draft: ContactDraft): boolean {
  return draft.order[0] === 'phone' && draft.phone.trim() === '';
}

/** A short line describing the saved order, for the admin reveal. */
export function orderSentence(order: readonly ContactMethod[]): string {
  return order.map((m) => METHOD_LABEL[m]).join(', then ');
}

/** What the admin lists show next to a name; null when there is nothing to flag. */
export function badgeFor(item: Pick<ContactStatusItem, 'state' | 'phoneFirstNoPhone'> | undefined): string | null {
  if (!item) return null;
  if (item.state !== 'configured') return NO_CONTACT_BADGE;
  return item.phoneFirstNoPhone ? PHONE_FIRST_BADGE : null;
}

export function statusByUser(items: readonly ContactStatusItem[] | undefined): Map<string, ContactStatusItem> {
  return new Map((items ?? []).map((i) => [i.userId, i]));
}

/** The note a page record carries about the method it used (kinds only). */
export function contactChoiceNote(choice: { preferred: string; used: string; note?: string } | undefined): string | null {
  if (!choice) return null;
  if (choice.note === 'phone-unsupported') {
    return `Phone was their first choice but is not supported yet, so this went by ${choice.used === 'slack' ? 'Slack' : 'email'}.`;
  }
  if (choice.preferred !== choice.used) {
    return `Sent by ${choice.used === 'slack' ? 'Slack' : 'email'}, the first method they could be reached on.`;
  }
  return `Sent by ${choice.used === 'slack' ? 'Slack' : 'email'}, their first choice.`;
}
