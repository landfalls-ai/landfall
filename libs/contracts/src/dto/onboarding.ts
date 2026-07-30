import { z } from 'zod';
import { UserSchema } from './organizations';
import { MembershipSchema } from './members';

/**
 * Request a single-use, time-limited magic link (FR-011). As of feature 037
 * this endpoint is narrowed: it no longer signs a user into their account
 * generally — see `auth.ts`'s RegisterSchema/LoginSchema for that, now the
 * default sign-in method. Magic-link's job going forward is minting the
 * incident-scoped invite (see `IncidentShareService`'s
 * `landfall-incident-invite-ticket`).
 */
export const MagicLinkRequestSchema = z.object({
  email: z.string().email(),
});
export type MagicLinkRequest = z.infer<typeof MagicLinkRequestSchema>;

/** Verify a magic link and establish a verified session. */
export const MagicLinkVerifySchema = z.object({
  token: z.string(),
});
export type MagicLinkVerify = z.infer<typeof MagicLinkVerifySchema>;

/** Result of a successful verification: tokens + the user's memberships. */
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
 */
export const MeProfileSchema = z.object({
  displayName: z.string().nullable(),
  email: z.string(),
  kind: z.enum(['member', 'guest']).optional(),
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
