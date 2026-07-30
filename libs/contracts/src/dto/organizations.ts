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
  guestJoinEnabled: z.boolean().optional(),
  /** e.g. https://landfall.app/o/{slug} */
  workspaceUrl: z.string().url().optional(),
});
export type Organization = z.infer<typeof OrganizationSchema>;

/**
 * One organization the caller belongs to (GET /me/organizations, feature
 * 037). A deliberately small projection — just enough to list/select from,
 * never the full Organization shape (e.g. no ssoEnabled/scimEnabled).
 */
export const MyOrganizationSchema = z.object({
  slug: z.string(),
  name: z.string(),
  role: z.string().nullable(),
});
export type MyOrganization = z.infer<typeof MyOrganizationSchema>;
export const MyOrganizationsSchema = z.array(MyOrganizationSchema);

/**
 * Org-wide "guest join" setting (feature 024). When on, unauthenticated people
 * may join a war room as named guests; when off, only authenticated members can.
 * Admin-only to change; default off (secure-by-default).
 */
export const GuestJoinViewSchema = z.object({ guestJoinEnabled: z.boolean() });
export type GuestJoinView = z.infer<typeof GuestJoinViewSchema>;
export const SetGuestJoinSchema = z.object({ guestJoinEnabled: z.boolean() });
export type SetGuestJoin = z.infer<typeof SetGuestJoinSchema>;

/**
 * Per-org enterprise OIDC SSO configuration (US4/T048). The `clientSecret` is
 * accepted on write and persisted server-side but is never echoed back.
 */
export const SetSsoConfigSchema = z.object({
  issuer: z.string().url(),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
});
export type SetSsoConfig = z.infer<typeof SetSsoConfigSchema>;

/** SSO configuration as returned to clients (secret redacted). */
export const SsoConfigViewSchema = z.object({
  ssoEnabled: z.boolean(),
  issuer: z.string().url().optional(),
  clientId: z.string().optional(),
});
export type SsoConfigView = z.infer<typeof SsoConfigViewSchema>;

export const UserSchema = z.object({
  id: z.string().uuid().optional(),
  email: z.string().email().optional(),
  emailVerified: z.boolean().optional(),
});
export type User = z.infer<typeof UserSchema>;
