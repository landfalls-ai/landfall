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
  user: UserSchema.optional(),
  memberships: z.array(MembershipSchema).optional(),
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
