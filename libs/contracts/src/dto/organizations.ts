import { z } from 'zod';

/** Organization workspace slug (path-based tenant address). */
export const slugPattern = /^[a-z0-9][a-z0-9-]{1,62}$/;
export const SlugSchema = z.string().regex(slugPattern);

/** Create an organization (provisions a dedicated tenant; caller becomes owner). */
export const CreateOrganizationSchema = z.object({
  name: z.string(),
  slug: SlugSchema,
});
export type CreateOrganization = z.infer<typeof CreateOrganizationSchema>;

export const OrganizationSchema = z.object({
  id: z.string().uuid().optional(),
  slug: z.string().optional(),
  name: z.string().optional(),
  ownerUserId: z.string().uuid().optional(),
  ssoEnabled: z.boolean().optional(),
  scimEnabled: z.boolean().optional(),
  /** e.g. https://situ.app/o/{slug} */
  workspaceUrl: z.string().url().optional(),
});
export type Organization = z.infer<typeof OrganizationSchema>;

export const UserSchema = z.object({
  id: z.string().uuid().optional(),
  email: z.string().email().optional(),
  emailVerified: z.boolean().optional(),
});
export type User = z.infer<typeof UserSchema>;
