// member-contact.ts — how a member wants to be reached when they are on call
// (specs/20261017-oncall-contact-details, FR-001, plan.md S6/S7).
//
// One row per member per organization. The phone is parsed with
// `libphonenumber-js` (adopted, plan.md R2), never a hand-written pattern, and
// stored in E.164. The time zone reuses native on-call's validator.
//
// PRIVACY (FR-006, S7): every validation message here is a fixed string. None
// of them repeats what was sent, because a rejected phone number would
// otherwise travel back through error bodies and request logs.
import { isValidPhoneNumber, parsePhoneNumber } from 'libphonenumber-js/min';
import { z } from 'zod';
import { isSupportedTimeZone } from './native-oncall';

/** The ways a member can ask to be reached, in the order they choose. */
export const CONTACT_METHODS = ['slack', 'email', 'phone'] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];

export const PHONE_MESSAGE = 'enter a mobile number with its country code, starting with +';

/** Whether `raw` is a valid international number. A leading `+` is required:
 * without a country code a number cannot be checked against a numbering plan. */
export function isValidContactPhone(raw: string): boolean {
  const v = raw.trim();
  if (!v.startsWith('+')) return false;
  try {
    return isValidPhoneNumber(v);
  } catch {
    return false;
  }
}

/** The single stored form of a valid number (E.164). Call only after
 * {@link isValidContactPhone} returned true. */
export function normalizeContactPhone(raw: string): string {
  return parsePhoneNumber(raw.trim()).number;
}

export const ContactPhoneSchema = z
  .string({ invalid_type_error: PHONE_MESSAGE })
  .max(40, { message: PHONE_MESSAGE })
  .refine(isValidContactPhone, { message: PHONE_MESSAGE })
  .transform(normalizeContactPhone);

const ContactMethodSchema = z.enum(CONTACT_METHODS, {
  // zod's default enum message repeats the received value (S7).
  errorMap: () => ({ message: 'expected slack, email or phone' }),
});

export const ContactOrderSchema = z
  .array(ContactMethodSchema)
  .min(1, { message: 'choose at least one way to reach you' })
  .max(CONTACT_METHODS.length, { message: 'each way may appear once' })
  .refine((order) => new Set(order).size === order.length, { message: 'each way may appear once' });

const ContactTimeZoneSchema = z
  .string({ invalid_type_error: 'unknown time zone' })
  .max(64, { message: 'unknown time zone' })
  .refine(isSupportedTimeZone, { message: 'unknown time zone' });

const SecondEmailSchema = z
  .string({ invalid_type_error: 'enter a valid email address' })
  .trim()
  .max(254, { message: 'enter a valid email address' })
  .email({ message: 'enter a valid email address' })
  .transform((v) => v.toLowerCase());

/** `PUT /o/:slug/me/contact`. `null` or an absent phone/second email clears it. */
export const MemberContactPutSchema = z
  .object({
    phone: ContactPhoneSchema.nullable().optional(),
    timeZone: ContactTimeZoneSchema,
    order: ContactOrderSchema,
    secondEmail: SecondEmailSchema.nullable().optional(),
  })
  .strict();
export type MemberContactPut = z.infer<typeof MemberContactPutSchema>;

/** One member's details, as the member (or an admin, audited) reads them. */
export interface MemberContactView {
  /** Details have been saved: prompting ends. */
  configured: boolean;
  /** The member chose "Not now" and has not saved since. */
  skipped: boolean;
  phone: string | null;
  timeZone: string | null;
  order: ContactMethod[];
  secondEmail: string | null;
  updatedAt: string | null;
}

export type MemberContactState = 'configured' | 'skipped' | 'none';

/** `GET /o/:slug/members/contact-status` (admin). States only, never values. */
export interface MemberContactStatusItem {
  userId: string;
  state: MemberContactState;
  /** Their first choice is phone and no number is saved (FR-008). */
  phoneFirstNoPhone: boolean;
}
export interface MemberContactStatusResponse {
  items: MemberContactStatusItem[];
}
