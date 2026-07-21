import { z } from 'zod';
import { UserSchema } from './organizations';
import { MembershipSchema } from './members';

/** Request a single-use, time-limited magic link (FR-011). */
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
