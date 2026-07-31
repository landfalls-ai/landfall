import { z } from 'zod';

export const MembershipStatusSchema = z.enum([
  'active',
  'invited',
  'suspended',
  'deprovisioned',
]);
export type MembershipStatus = z.infer<typeof MembershipStatusSchema>;

// `sso` added by feature 043: a membership created by just-in-time
// provisioning on a tenant-OIDC sign-in, distinct from SCIM provisioning so an
// organization can see how each member arrived.
export const MembershipSourceSchema = z.enum(['owner', 'invite', 'scim', 'sso']);
export type MembershipSource = z.infer<typeof MembershipSourceSchema>;

export const MembershipSchema = z.object({
  id: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  role: z.string().optional(),
  status: MembershipStatusSchema.optional(),
  source: MembershipSourceSchema.optional(),
});
export type Membership = z.infer<typeof MembershipSchema>;

/** Change a member's role or status (deprovision revokes access promptly, FR-025). */
export const UpdateMembershipStatusSchema = z.enum([
  'active',
  'suspended',
  'deprovisioned',
]);
export type UpdateMembershipStatus = z.infer<typeof UpdateMembershipStatusSchema>;

export const UpdateMembershipSchema = z.object({
  role: z.string().optional(),
  status: UpdateMembershipStatusSchema.optional(),
});
export type UpdateMembership = z.infer<typeof UpdateMembershipSchema>;
