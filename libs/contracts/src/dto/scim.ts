// scim.ts — 594-scim-onboarding contracts (contracts/scim-admin.md).
//
// The group→role mapping's mutating routes deliberately carry NO `:groupName` path
// segment (senior design review R17/S8): a raw path segment cannot safely carry a
// group name containing `/`, `.`, or spaces. `PUT` takes the name in the body;
// `DELETE` takes it as a query parameter. Both normalize (trim + lowercase) before
// matching or storing.

import { z } from 'zod';

export const SetScimGroupRoleMappingSchema = z.object({
  /** Required, non-empty after trim. Matched case-insensitively (stored lowercased). */
  groupName: z.string().trim().min(1).max(255),
  /**
   * NOT validated against the tenant's seeded Role keys — `resolveRole`'s existing
   * fallback-to-default behavior applies symmetrically to a manually configured
   * mapping (spec.md Edge Cases), so this table should not be stricter than the code
   * path that reads it.
   */
  roleKey: z.string().trim().min(1).max(100),
});
export type SetScimGroupRoleMapping = z.infer<typeof SetScimGroupRoleMappingSchema>;

export const ScimGroupRoleMappingViewSchema = z.object({
  /** As stored — lowercased, trimmed. */
  groupName: z.string(),
  roleKey: z.string(),
  updatedAt: z.string().datetime(),
  /**
   * The acting admin's DISPLAY NAME, never their id (024/031 convention) —
   * resolved server-side. `null` only defensively; every row in practice was
   * written through the admin route (senior design review M1 — the IdP-facing
   * Groups push never writes this table).
   */
  updatedBy: z.string().nullable(),
});
export type ScimGroupRoleMappingView = z.infer<typeof ScimGroupRoleMappingViewSchema>;
