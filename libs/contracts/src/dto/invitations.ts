import { z } from 'zod';

export const InvitationStatusSchema = z.enum([
  'pending',
  'accepted',
  'revoked',
  'expired',
]);
export type InvitationStatus = z.infer<typeof InvitationStatusSchema>;

/** Invite a teammate by email with a role (FR-012, FR-013). */
export const CreateInvitationSchema = z.object({
  email: z.string().email(),
  role: z.string(),
  /** 2026-09-13: an invitation sent FROM a war room carries the incident, so
   * the accept link lands the new member in that room, not on the overview. */
  incidentId: z.string().uuid().optional(),
});
export type CreateInvitation = z.infer<typeof CreateInvitationSchema>;

/** Accept an invitation (joins only the inviting tenant). */
export const AcceptInvitationSchema = z.object({
  token: z.string(),
});
export type AcceptInvitation = z.infer<typeof AcceptInvitationSchema>;

export const InvitationSchema = z.object({
  id: z.string().uuid().optional(),
  email: z.string().email().optional(),
  role: z.string().optional(),
  status: InvitationStatusSchema.optional(),
  expiresAt: z.string().datetime().optional(),
});
export type Invitation = z.infer<typeof InvitationSchema>;
