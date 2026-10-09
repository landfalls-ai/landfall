// tenant-idp.ts — feature 043 contracts (contracts/tenant-idp-admin.md).
//
// The single most important property of this file is a NEGATIVE one:
// `TenantIdpViewSchema` has no `clientSecret` field, at any level, in any form
// of redaction (FR-004). A "redacted" secret field is still a place a secret
// can end up, and still a field a future change can un-redact.

import { z } from 'zod';

// ── Provider configuration ────────────────────────────────────────────────

export const SetTenantIdpSchema = z.object({
  displayName: z.string().min(1).max(80),
  /** The provider's issuer. Discovery is fetched from
   *  `<issuer>/.well-known/openid-configuration` unless `discoveryUrl` is given. */
  issuer: z.string().url().max(512),
  /** Optional override for providers that publish discovery off-issuer. */
  discoveryUrl: z.string().url().max(512).optional(),
  clientId: z.string().min(1).max(255),
  /** WRITE-ONLY. Goes straight to the SecretsBackend; never persisted to a
   *  column, never echoed, never logged, never audited (FR-003, FR-004). */
  clientSecret: z.string().min(1).max(2048),
  scopes: z.array(z.string().min(1).max(64)).max(20).default(['openid', 'email', 'profile']),
});
export type SetTenantIdp = z.infer<typeof SetTenantIdpSchema>;

export const RotateTenantIdpSecretSchema = z.object({
  clientSecret: z.string().min(1).max(2048),
});
export type RotateTenantIdpSecret = z.infer<typeof RotateTenantIdpSecretSchema>;

export const TenantIdpStatusSchema = z.enum(['draft', 'verified', 'active', 'disabled']);
export type TenantIdpStatusValue = z.infer<typeof TenantIdpStatusSchema>;

export const TenantIdpViewSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  issuer: z.string(),
  clientId: z.string(),
  scopes: z.array(z.string()),
  status: TenantIdpStatusSchema,
  lastVerifiedAt: z.string().datetime().nullable(),
  testedAt: z.string().datetime().nullable(),
  /** DISPLAY NAME of the admin who completed the test sign-in — never their id
   *  (the 024/031 identity guardrail: no raw identifier reaches a human). */
  testedBy: z.string().nullable(),
  endpoints: z.object({
    authorization: z.string(),
    token: z.string(),
    jwks: z.string(),
    userinfo: z.string().nullable(),
  }),
});
// NOTE: there is NO clientSecret field here, in any form. See the header.
export type TenantIdpView = z.infer<typeof TenantIdpViewSchema>;

export const TenantIdpTestStartViewSchema = z.object({
  redirectUrl: z.string(),
  /** Opaque; the admin's browser carries it. Single-use, 10-minute TTL. */
  state: z.string(),
});
export type TenantIdpTestStartView = z.infer<typeof TenantIdpTestStartViewSchema>;

// ── Domain claims ─────────────────────────────────────────────────────────

export const ClaimDomainSchema = z.object({
  /** Normalized server-side: lowercased, IDNA/punycode, trailing dot stripped.
   *  Public-suffix and consumer-mail domains are refused outright — nobody
   *  owns `gmail.com` in the sense a domain claim means. */
  domain: z.string().min(3).max(253),
});
export type ClaimDomain = z.infer<typeof ClaimDomainSchema>;

export const DomainClaimStatusSchema = z.enum(['pending', 'verified', 'lapsed']);

export const DomainClaimViewSchema = z.object({
  domain: z.string(),
  status: DomainClaimStatusSchema,
  /** What to publish, and where. */
  recordName: z.string(),
  recordType: z.literal('TXT'),
  recordValue: z.string(),
  verifiedAt: z.string().datetime().nullable(),
  lastCheckedAt: z.string().datetime().nullable(),
});
export type DomainClaimView = z.infer<typeof DomainClaimViewSchema>;

// ── Organization SSO policy ───────────────────────────────────────────────

export const SetSsoPolicySchema = z.object({
  ssoRequired: z.boolean().optional(),
  jitProvisioningEnabled: z.boolean().optional(),
  defaultRoleId: z.string().uuid().nullable().optional(),
});
// NOTE: `isInternal` is deliberately ABSENT. It is operator-set via SQL or a
// Terraform-managed seed, never admin-settable — setting it wrongly would hand
// a customer the Landfall personnel authentication branch.
export type SetSsoPolicy = z.infer<typeof SetSsoPolicySchema>;

export const SsoPolicyViewSchema = z.object({
  ssoRequired: z.boolean(),
  jitProvisioningEnabled: z.boolean(),
  defaultRoleId: z.string().uuid().nullable(),
  /** Always present, always true: the owner's password path cannot be removed
   *  (FR-043). Echoed on every policy read so an admin about to require SSO
   *  can see that they have not locked themselves out. */
  ownerBreakGlassAvailable: z.literal(true),
});
export type SsoPolicyView = z.infer<typeof SsoPolicyViewSchema>;

export const RevokeAllSessionsViewSchema = z.object({
  revokedAt: z.string().datetime(),
  sessionGeneration: z.number().int(),
});
export type RevokeAllSessionsView = z.infer<typeof RevokeAllSessionsViewSchema>;

// ── Sign-in discovery ─────────────────────────────────────────────────────

export const DiscoverIdpSchema = z.object({ email: z.string().email().max(320) });
export type DiscoverIdp = z.infer<typeof DiscoverIdpSchema>;

export const DiscoverIdpViewSchema = z.object({
  /** 'password' — use the existing email+password form.
   *  'sso'      — redirect to `redirectUrl`. */
  method: z.enum(['password', 'sso']),
  redirectUrl: z.string().optional(),
  /** The PROVIDER's display name, e.g. "Okta". NEVER the organization's name
   *  or slug — that would disclose membership to anyone who can guess an email. */
  providerDisplayName: z.string().optional(),
});
export type DiscoverIdpView = z.infer<typeof DiscoverIdpViewSchema>;

// ── Org-first sign-in (feature 045) ───────────────────────────────────────

/**
 * The wire projection of `resolveAuthBranch`'s output (feature 045, FR-008).
 *
 * ⚠️ WHAT IS DELIBERATELY ABSENT is the point of this type. `AuthBranch`
 * carries `providerId`, the provider's `displayName`, and the Keycloak
 * `issuer`. None of them is here, because this endpoint answers an
 * ANONYMOUS caller: the response is "how does this organization
 * authenticate", never "which organization is this" or "who is its IdP".
 *
 * The picker can therefore only ever display the slug the person typed. A
 * friendlier name is available only to a browser that has held an
 * authenticated session (see `MeProfile.sessionOrganization`).
 *
 * `startUrl` is exempt from that rule because it is derived entirely from the
 * slug the caller already supplied — it discloses nothing they did not bring.
 */
export const OrgAuthMethodViewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('password') }),
  z.object({ kind: z.literal('sso'), startUrl: z.string() }),
  z.object({ kind: z.literal('keycloak'), startUrl: z.string() }),
]);
export type OrgAuthMethodView = z.infer<typeof OrgAuthMethodViewSchema>;

/**
 * `GET /o/:slug/auth/methods`.
 *
 * An EMPTY `methods` array is the fail-closed state (FR-003): sign-in is
 * unavailable for this organization and no password fallback is offered. The
 * resolver's `operatorError` is logged and audited, never returned.
 *
 * A slug that does not exist returns `{ methods: [{ kind: 'password' }] }` —
 * byte-identical to a password-branch organization (FR-009).
 */
export const OrgAuthMethodsViewSchema = z.object({
  methods: z.array(OrgAuthMethodViewSchema),
  /**
   * Whether this deployment mounts customer federation at all
   * (`TENANT_IDP_ENABLED`). The admin Security tab reads it to show "not
   * enabled on this deployment" instead of an identity-provider form whose
   * routes answer a routing 404 (2026-09-03 error sweep on dev). A platform
   * fact, not an organization secret: the same flag already decides which
   * `methods` appear above.
   */
  federationAvailable: z.boolean(),
});
export type OrgAuthMethodsView = z.infer<typeof OrgAuthMethodsViewSchema>;

// ── Errors ────────────────────────────────────────────────────────────────

/**
 * The premium-gating refusal (FR-061, operator decision 2026-08-01).
 *
 * Deliberately specific and deliberately NOT a `401`: the caller is an
 * authenticated organization administrator, and telling them "your plan does
 * not include this" is both useful and harmless. An authentication-shaped
 * refusal here would be actively misleading, and a 5xx would look like an
 * outage.
 */
export const PlanUpgradeRequiredSchema = z.object({
  error: z.literal('plan_upgrade_required'),
  /** The entitlement key that is missing: `sso` or `scim`. */
  feature: z.string(),
  message: z.string(),
});
export type PlanUpgradeRequired = z.infer<typeof PlanUpgradeRequiredSchema>;
