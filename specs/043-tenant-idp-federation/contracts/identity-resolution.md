# Contract: identity resolution and the branch resolver

**Feature**: 043 | **Home**: `libs/auth/src/branch-resolver.ts` + `identity-resolver.service.ts`
**Consumers**: `apps/core-api` (web), `libs/edge-bridge` (CLI), feature **042** (the hosted connector)

There is **exactly one** implementation of the logic below. That is a requirement (FR-056), a success
criterion (SC-010), and the reason this contract exists as its own document.

---

## 1. The branch resolver

The function feature 042's `authorize()` delegates to. Given an organization, it says how that
organization's people authenticate — and nothing else. It performs no I/O beyond a single indexed read.

```ts
export type AuthBranch =
  | { kind: 'password' }
  | { kind: 'tenant-oidc'; providerId: string; displayName: string; startUrl: string }
  | { kind: 'keycloak'; issuer: string };

export interface BranchContext {
  organizationId: string;
  /** Set when the caller is a known user — enables the owner break-glass check. */
  userId?: string;
}

/**
 * The ONE place the three branches are chosen. Order is significant and
 * fail-closed at every step.
 */
export async function resolveAuthBranch(ctx: BranchContext): Promise<AuthBranch[]>;
```

**Resolution order**

1. **Internal organization** (`Organization.isInternal === true`) → `[{ kind: 'keycloak' }]`, and *only*
   that. Landfall personnel do not have a customer path. If Keycloak is not configured in this
   environment (as on `dev`), the branch list is **empty** and sign-in fails closed with a clear operator
   error — not a fallback to password. An internal org silently falling back would be the exact
   privilege confusion this feature exists to remove.
2. **Platform switch off** (`TENANT_IDP_ENABLED !== true`) → `[{ kind: 'password' }]`.
3. **An `active` `TenantIdentityProvider` exists** → `[{ kind: 'tenant-oidc', … }]`, plus
   `{ kind: 'password' }` **unless** `Organization.ssoRequired`.
4. **`ssoRequired` and the caller is the organization owner** → the password branch is re-added
   (FR-043, break-glass, undisableable). Every use is audited as `auth.break_glass`.
5. **Otherwise** → `[{ kind: 'password' }]`.

**Never**: a Keycloak branch for a non-internal organization (FR-050). After slice 6 this is not a policy
check but a structural property — step 1 is the only place `keycloak` is produced.

---

## 2. Identity resolution — the isolation enforcement point

```ts
export interface ResolveIdentityInput {
  /** From the SERVER-SIDE sign-in state record. NEVER from a token claim.
   *  This parameter is the isolation invariant. */
  organizationId: string;
  provider: 'tenant_oidc';
  /** The provider's issuer, as configured and validated — not as claimed. */
  issuer: string;
  /** The subject EXACTLY as the IdP stated it. Opaque. Never parsed. */
  subject: string;
  email?: string;
  emailVerified: boolean;
  displayName?: string;
}

export type ResolveIdentityResult =
  | { outcome: 'matched';       userId: string }
  | { outcome: 'linked';        userId: string }   // attached to an existing account
  | { outcome: 'provisioned';   userId: string }   // JIT — org opted in
  | { outcome: 'refused';       reason: RefusalReason };

export type RefusalReason =
  | 'no_membership'            // authenticated, but not a member; JIT off
  | 'subject_conflict'         // this subject is already linked to a DIFFERENT person
  | 'email_unverified'         // auto-link requires the IdP to assert verification
  | 'domain_unclaimed'         // auto-link requires a VERIFIED domain claim
  | 'jit_domain_mismatch'
  | 'jit_no_default_role';
```

### The algorithm

```
 1. LOOKUP — the only lookup that exists:
       user_identities WHERE tenant_id = :organizationId
                         AND provider  = 'tenant_oidc'
                         AND issuer    = :issuer
                         AND subject   = :subject
    A lookup by `subject` alone does not exist anywhere in the codebase.
    A lookup that treats `subject` as a `User.id` does not exist anywhere.
    Both absences are asserted by a test (T031).
    Hit → { matched }.

 2. CONFLICT — the same subject, same issuer, DIFFERENT tenant, or bound to a
    different person: this is NOT a match. Refuse `subject_conflict`, audit,
    require an administrator. NEVER silently relink (FR-028).

 3. LINK to an existing account — requires BOTH (research Decision 8):
       (a) emailVerified === true, as asserted by the IdP, AND
       (b) the email's domain has a `verified` TenantDomainClaim FOR THIS ORG.
    Both → find the User by email, insert a UserIdentity, → { linked }.
    (a) only  → refuse `email_unverified`.
    (b) only  → refuse `domain_unclaimed`.
    ── Requiring only (a) would be an account-takeover primitive: any IdP can
       assert email_verified about any address, including someone else's.

 4. MEMBERSHIP — the resolved user must have an `active` Membership in
    :organizationId. Absent → step 5.

 5. JIT — only if Organization.jitProvisioningEnabled AND defaultRoleId is set AND
    emailVerified AND the domain is a verified claim for this org. Create the User
    (if new), the UserIdentity, and the Membership with defaultRoleId, all inside
    one `withTenant` transaction. → { provisioned }. Otherwise refuse
    `no_membership` (FR-021, FR-022 — default-deny).
```

### What this makes impossible

| Attack | Why it fails |
|---|---|
| Org A and org B emit the same `sub` | Step 1 keys on `tenant_id`. Two rows, two users, no interaction. |
| Org A and org B share an issuer URL (Google Workspace; two Entra tenants) | Same — `tenant_id` is in the key, and it comes from server-side state, not from `iss`. |
| An IdP emits a `sub` equal to a Landfall `User.id` | A subject is never matched against a primary key. The `me.service` code path that does this today is removed in slice 1. |
| An IdP emits a `sub` equal to another org's `keycloak_sub` | Different `provider` and different `tenant_id` in the key. |
| An IdP asserts `email_verified` for `ceo@othercompany.com` | Step 3(b) — the org has not proven it owns `othercompany.com`. |
| A valid org-A assertion redeemed at org-B's callback | The state record was deleted on first use and carried org A; the path slug cross-check also fails. |

---

## 3. What 042 consumes, precisely

Feature 042 (`specs/042-manager-incident-companion/`) makes Landfall its own OAuth authorization server
for the hosted connector. Its `authorize()` step **authenticates nobody itself** — it delegates.

**042 calls**: `resolveAuthBranch({ organizationId })` (§1), then redirects the manager into the branch it
returns. On return it receives a Landfall session (`auth-flows.md` §4) and mints its own narrower,
connector-scoped credential from it.

**042 must not**: verify a tenant IdP's assertion itself, read `TenantIdentityProvider`, fetch a JWKS, or
reimplement the linking policy. All of that is behind this contract.

**The seam, stated as an invariant**: the connector-scoped credential 042 mints inherits `tid` from the
Landfall session that authorized it, and is strictly narrower — never wider — in scope. A connector
credential can therefore never reach an organization the authorizing session could not.

**Until 043's slice 3 ships**, `resolveAuthBranch` returns `[{ kind: 'password' }]` for every non-internal
organization, which is exactly today's behaviour on `dev`. So 042 can build and verify against it
immediately, and gains the tenant-OIDC branch for free when this feature lands. That is why 042's
amendment says its US1–US5 are verifiable on `dev` against native auth alone.

---

## 4. The `Principal`, after this feature

```ts
export interface Principal {
  /** For every credential LANDFALL issues (native, tenant-oidc, CLI), this is the
   *  Landfall `User.id` — never an IdP subject. The one exception is a Keycloak
   *  access token, which is a third-party token presented directly and whose `sub`
   *  is the Keycloak subject; it is resolved to a user through `UserIdentity`
   *  (provider `keycloak`) exactly like any other external subject, and is
   *  reachable only for `isInternal` organizations after slice 6. */
  sub: string;
  email?: string;
  displayName?: string;
  kind: 'member' | 'guest';
  edge?: EdgeScope;
  roles?: string[];
  issuer: 'native' | 'keycloak' | 'tenant-oidc';   // ← third value added
  tid?: string;                // ← the org pin; MANDATORY when issuer === 'tenant-oidc'
  amr?: 'pwd' | 'tenant_oidc' | 'keycloak';        // ← how they proved it
  sgen?: number;               // ← session generation, for revoke-all
}
```

**Two changes to existing behaviour, both required:**

1. `SessionAuthGuard` currently **drops `principal.issuer`** when constructing `SessionUser`. It must
   propagate `issuer`, `tid`, `amr`, and `sgen`. That dropped field is precisely why identity resolution
   downstream is issuer-blind today.
2. The Keycloak branch of `verifyLandfallToken` must additionally require that the resolved organization
   is `isInternal` (FR-050). Today it is accepted for anyone.

---

## 5. SCIM interoperation

`apps/core-api/src/scim/scim.service.ts` is already Keycloak-independent and does not change structurally.
Two additions:

- **On create/update**: if the SCIM payload carries `externalId`, write a `UserIdentity` with
  `provider: 'tenant_oidc'`, `tenant_id` = the SCIM org, `issuer` = that org's configured provider issuer,
  `subject` = `externalId`. A later sign-in then hits step 1 (`matched`) **deterministically by subject**,
  which is strictly safer than the email-based linking of step 3.
- **On deprovision** (`active: false` or `DELETE`): end the membership **and** delete the tenant-scoped
  `UserIdentity` rows for that org (FR-047), so a re-provisioned person cannot inherit a stale link.

SCIM's current `keycloakSub: 'scim:<uuid>'` write becomes a `UserIdentity` with `provider: 'scim'`,
`issuer: 'scim:<tenantId>'`. The column write remains during slices 1–2 (dual-write) and stops in slice 3.

SCIM is also what makes research Decision 1's revocation tradeoff acceptable: it is the real-time
deprovisioning channel, and membership is re-checked on every request.
