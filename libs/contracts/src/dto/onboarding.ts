import { z } from 'zod';
import { UserSchema } from './organizations';
import { MembershipSchema } from './members';

/**
 * Result of a successful sign-in: tokens + the user's memberships. Shared by
 * every credential path that ends in "sign this caller into their account" —
 * native register/login (`auth.ts`), password-reset confirm, and (until
 * feature 037 narrowed it to incident-scoped invites only) the old
 * general-purpose magic-link verify.
 */
export const VerifyResultSchema = z.object({
  accessToken: z.string().optional(),
  /** feature 114: a companion, single-use, rotate-on-use credential the web
   * SPA exchanges (POST /auth/session-refresh) for a fresh access+refresh
   * pair BEFORE or immediately after `accessToken`'s own 1-hour expiry, with
   * no re-entered credentials and no visible interruption — the same
   * mechanism spec 104 already proved out for the CLI's own session. */
  refreshToken: z.string().optional(),
  user: UserSchema.optional(),
  memberships: z.array(MembershipSchema).optional(),
  /** Whether the account has a native password set. Populated by invitation
   * accept (an invited account starts password-less: the accept page uses this
   * to offer "create your password" — issue #1308's sibling UX gap — instead
   * of leaving the invitee with only a 1-hour session and no way back in). */
  passwordSet: z.boolean().optional(),
  /** Feature 099: whether THIS request created the account, as opposed to an
   * existing person accepting an invitation to an additional organization.
   *
   * It exists because the registration funnel was undercounting by ~3.5x:
   * completion was only recorded on the password-registration screen, so every
   * invited user was invisible. The obvious client-side proxy (`passwordSet ===
   * false`) is wrong: someone who signs in through their own identity provider
   * has no native password either, and counting them as a new registration
   * would trade an undercount for an overcount. Only the server knows which
   * branch of the upsert ran, so only the server can answer this. */
  created: z.boolean().optional(),
  /** specs/20261017-oncall-contact-details (plan.md S1): the organization an
   * invitation accept just joined, so the accept page can ask for on-call
   * contact details in it before sending the person on. Set by invitation
   * accept only. */
  organizationSlug: z.string().optional(),
});
export type VerifyResult = z.infer<typeof VerifyResultSchema>;

/**
 * Feature 031: the connected user's own profile (GET /me). Carries the human
 * display name + email so the chrome can render a user icon (initials derived
 * client-side) and a settings surface — never a raw id/subject (FR-013/FR-021).
 *
 * Feature 038: also carries `analyticsId`, a read-only, derived, non-reversible
 * usage-analytics pseudonym (`lf_<16 hex>`) — omitted entirely when
 * `ANALYTICS_ID_SALT` is unset. Never settable via PATCH (contracts/
 * analytics-events.md §4).
 */
export const MeProfileSchema = z.object({
  displayName: z.string().nullable(),
  email: z.string(),
  kind: z.enum(['member', 'guest']).optional(),
  analyticsId: z.string().optional(),
  /**
   * Feature 045 (FR-023): the organization THIS SESSION is pinned to, derived
   * from the token's `tid` and from nothing else.
   *
   * This is the whole server side of "a valid session goes straight into its
   * organization". The browser asks once and knows where to go, so the
   * destination is never decided by `localStorage` — which is an
   * unauthenticated convenience hint and must not place an authenticated
   * person. `null` for an unpinned (legacy native) session.
   *
   * It is also the ONLY source of an organization's display name for the
   * recall list: the anonymous lookup at `GET /o/:slug/auth/methods`
   * deliberately returns no name at all (FR-008/FR-012).
   */
  sessionOrganization: z
    .object({ slug: z.string(), name: z.string() })
    .nullable()
    .optional(),
});
export type MeProfile = z.infer<typeof MeProfileSchema>;

/**
 * Feature 031: self-service profile update (PATCH /me). Only the display name is
 * editable; the target is always the authenticated caller. The value is
 * sanitized + validated server-side (non-empty, ≥1 letter, capped) before
 * persist (FR-016) — the schema just bounds the raw input.
 */
export const UpdateProfileSchema = z.object({
  displayName: z.string().min(1).max(200),
});
export type UpdateProfile = z.infer<typeof UpdateProfileSchema>;
