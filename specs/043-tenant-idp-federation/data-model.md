# Data Model: Tenant IdP Federation (043)

**Date**: 2026-08-01 | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

Three new tables, four new `Organization` columns, two dropped `Organization` columns, one dropped
`User` column. Four migrations across two releases (expand/contract — research Decision 3).

---

## 1. `UserIdentity` — one person, many ways of proving it

**The record the isolation invariant is enforced on.** Replaces `User.keycloakSub`.

```prisma
/// One way a person proves who they are. A person may hold several: a native
/// password, their employer's OIDC provider, a SCIM connector, and — for
/// Landfall's own personnel — Keycloak.
///
/// ISOLATION (INV-1): a subject is only meaningful WITHIN the issuer that minted
/// it, so uniqueness is on the TRIPLE, never on `subject` alone. Lookups always
/// supply the tenant resolved from server-side sign-in state — never from a token.
model UserIdentity {
  id         String       @id @default(uuid(7)) @db.Uuid
  userId     String       @map("user_id") @db.Uuid
  provider   IdentityProviderKind
  /// The issuing authority. `landfall-core` for native, the Keycloak realm URL
  /// for staff, the org's OIDC issuer for tenant-oidc, `scim:<tenantId>` for SCIM.
  issuer     String
  /// The subject EXACTLY as the issuer stated it. Never parsed, never trusted as
  /// any Landfall identifier, never displayed to a human (024/031 guardrail).
  subject    String
  /// Set iff the identity is organization-scoped (tenant-oidc, scim). NULL for
  /// native and keycloak identities, which are not tenant-bound.
  tenantId   String?      @map("tenant_id") @db.Uuid
  /// The email this identity asserted at link time, and whether the issuer marked
  /// it verified. Drives the linking policy (research Decision 8); NOT an identifier.
  email          String?  @db.Citext
  emailVerified  Boolean  @default(false) @map("email_verified")
  linkedAt   DateTime     @default(now()) @map("linked_at") @db.Timestamptz(6)
  lastUsedAt DateTime?    @map("last_used_at") @db.Timestamptz(6)

  user         User          @relation(fields: [userId], references: [id], onDelete: Cascade)
  organization Organization? @relation(fields: [tenantId], references: [id])

  /// Global uniqueness of the TRIPLE. Two different providers may safely emit
  /// the same subject; the same provider may not emit it twice.
  @@unique([provider, issuer, subject])
  /// A tenant-scoped provider may not bind one subject to two people.
  @@unique([tenantId, provider, subject])
  @@index([userId])
  @@index([tenantId])
  @@map("user_identities")
}

enum IdentityProviderKind {
  native       // email + password (037), or a magic-link-era account
  tenant_oidc  // the organization's OWN provider — this feature
  keycloak     // Landfall personnel ONLY, after slice 6
  scim         // provisioned; carries the IdP's externalId when supplied
}
```

**Row-level security**: policy on `tenant_id` where non-null, matching the existing `withTenant` GUC
pattern. Rows with `tenant_id IS NULL` (native, keycloak) are not tenant-scoped and are readable only
through the identity resolver, never through a tenant-scoped query. **RLS is inert on `dev`** — this is
defence in depth, not the boundary (plan §"The isolation invariant").

**Why not unique on `subject`**: because two customer-controlled providers may legitimately emit the same
subject string, and a global unique constraint would let whichever registered first block or capture the
second. This is the crux of the model.

---

## 2. `TenantIdentityProvider` — an organization's own OIDC provider

```prisma
/// An organization's OWN OIDC identity provider. Landfall is the relying party;
/// this is the provider it relies on. Keycloak is NOT involved (feature 043).
model TenantIdentityProvider {
  id             String   @id @default(uuid(7)) @db.Uuid
  tenantId       String   @map("tenant_id") @db.Uuid
  displayName    String   @map("display_name")
  /// The issuer, exactly as the provider's discovery document states it. The
  /// discovery document is fetched from `<issuer>/.well-known/openid-configuration`
  /// unless `discoveryUrl` overrides it, and its `issuer` MUST equal this value.
  issuer         String
  discoveryUrl   String?  @map("discovery_url")
  clientId       String   @map("client_id")
  /// A REFERENCE into the SecretsBackend (feature 041). The secret VALUE is never
  /// in this table, in any column, in any form (FR-003).
  /// Shape: `landfall/tenants/<tenantId>/idp/<providerId>`.
  clientSecretRef String  @map("client_secret_ref")
  scopes         String[] @default(["openid", "email", "profile"])
  /// The endpoints + supported algorithms resolved from discovery at validation
  /// time, cached so sign-in START makes no network call (FR-023).
  /// Refreshed on re-validation, never on a request path.
  discoveredMetadata Json @map("discovered_metadata")
  status         TenantIdpStatus @default(draft)
  /// Slice 5: when true, this org's members must use this provider; password
  /// sign-in is refused for them. Settable only per FR-042.
  /// (lives on Organization — see §4 — so the policy survives provider deletion)
  lastVerifiedAt DateTime? @map("last_verified_at") @db.Timestamptz(6)
  /// The user id of the admin who completed the successful test sign-in that
  /// moved this from `verified` to `active`. Required by FR-005/FR-042.
  testedByUserId String?   @map("tested_by_user_id") @db.Uuid
  testedAt       DateTime? @map("tested_at") @db.Timestamptz(6)
  createdByUserId String   @map("created_by_user_id") @db.Uuid
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt      DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  /// FR-008: at most ONE provider per organization in this feature.
  @@unique([tenantId])
  @@map("tenant_identity_providers")
}

/// draft    — saved, discovery not yet validated. Unusable.
/// verified — discovery + JWKS validated. Usable ONLY for the admin test sign-in.
/// active   — an admin completed a test sign-in. Usable by everyone (FR-005).
/// disabled — retained but refused. Members fall back to whatever else they have.
enum TenantIdpStatus {
  draft
  verified
  active
  disabled
}
```

**Notably absent**: `clientSecret`. Research Decision 6. The current `Organization.ssoConfig` holds it in
plaintext JSON; this table replaces that column and the secret moves to the `SecretsBackend` under a
tenant-scoped name that embeds the tenant id, so resolving org A's credentials cannot address org B's.

**`discoveredMetadata`** holds `{ authorization_endpoint, token_endpoint, jwks_uri, userinfo_endpoint,
id_token_signing_alg_values_supported, code_challenge_methods_supported, resolvedAt }` — everything the
sign-in *start* needs, so starting a sign-in performs no network call. It is refreshed only by an explicit
re-validation.

---

## 3. `TenantDomainClaim` — proven ownership of an email domain

Exists for exactly two reasons: to make domain-based discovery safe (research Decision 2) and to be the
trust anchor for automatic account linking (research Decision 8). It is not decorative.

```prisma
/// An organization's PROVEN claim to an email domain. Globally unique: one
/// domain belongs to at most one organization, first-verified-wins.
model TenantDomainClaim {
  id           String   @id @default(uuid(7)) @db.Uuid
  tenantId     String   @map("tenant_id") @db.Uuid
  /// Normalized: lowercase, IDNA/punycode-encoded, no trailing dot.
  domain       String   @db.Citext
  /// The 256-bit value the org must publish at `_landfall-verification.<domain>`.
  /// Regenerated on every re-claim so a stale record cannot be reused.
  verificationToken String @map("verification_token")
  status       DomainClaimStatus @default(pending)
  verifiedAt   DateTime? @map("verified_at") @db.Timestamptz(6)
  /// Last time the scheduled job confirmed the TXT record still exists.
  lastCheckedAt DateTime? @map("last_checked_at") @db.Timestamptz(6)
  createdByUserId String @map("created_by_user_id") @db.Uuid
  createdAt    DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  /// GLOBALLY unique — the whole point. A second org claiming a verified domain
  /// is refused WITHOUT disclosing the holder (FR-012).
  @@unique([domain])
  @@index([tenantId])
  @@map("tenant_domain_claims")
}

/// pending  — token issued, TXT record not yet seen. No routing, no linking.
/// verified — TXT record confirmed. Routing + auto-linking permitted.
/// lapsed   — was verified, TXT record has since disappeared. Routing STOPS;
///            auto-linking stops; organization-explicit sign-in is UNAFFECTED.
enum DomainClaimStatus {
  pending
  verified
  lapsed
}
```

**Global uniqueness is a security control, not a convenience.** Without it, an attacker registers a free
organization, claims `victim.com`, and harvests every redirect and every auto-link for that domain.

---

## 4. `Organization` — changes

```prisma
model Organization {
  // ... existing fields ...

  // ── ADDED (043) ──────────────────────────────────────────────────────────
  /// Slice 5. When true, members of this org MUST authenticate through its
  /// provider; password sign-in is refused for them. Settable ONLY when the
  /// provider is `active` AND the admin setting it has themselves completed a
  /// test sign-in (FR-042). The OWNER always retains a password path (FR-043).
  ssoRequired            Boolean @default(false) @map("sso_required")
  /// Default OFF (FR-022, Principle II default-deny). When true, a successful
  /// tenant-OIDC sign-in by a non-member whose VERIFIED email is in one of this
  /// org's VERIFIED domains creates a membership with `defaultRoleId`.
  jitProvisioningEnabled Boolean @default(false) @map("jit_provisioning_enabled")
  /// The role granted by JIT provisioning. NULL ⇒ JIT is inert regardless of the flag.
  defaultRoleId          String? @map("default_role_id") @db.Uuid
  /// TRUE only for Landfall's OWN personnel organization(s). Keycloak credentials
  /// are accepted ONLY for these (FR-050). Operator-set; NOT admin-settable.
  isInternal             Boolean @default(false) @map("is_internal")
  /// Bumped by the org-wide "revoke all sessions" action (FR-044). A session whose
  /// `sgen` claim is below this is refused. Cheap, stateless revocation.
  sessionGeneration      Int     @default(0) @map("session_generation")

  // ── DEPRECATED then DROPPED (043 slice 6) ────────────────────────────────
  // keycloakOrgId  String?  — the brokering identifier. Never read anywhere today.
  // ssoConfig      Json?    — write-only, and held the client secret in PLAINTEXT.
  // ssoEnabled     Boolean  — superseded by TenantIdentityProvider.status

  identityProvider TenantIdentityProvider?
  domainClaims     TenantDomainClaim[]
  userIdentities   UserIdentity[]
}
```

`ssoEnabled` is retained through slices 1–5 as a read-only mirror of `identityProvider.status == active`
so nothing that reads it breaks mid-rollout, and is dropped in slice 6.

---

## 5. `User` — changes

```prisma
model User {
  // ... existing fields ...

  // keycloakSub String @unique @map("keycloak_sub")
  //   DEPRECATED in slice 1 (still written, still read as a fallback).
  //   READS STOP in slice 3.
  //   DROPPED in slice 6, in its OWN migration (0021), one release after reads stop —
  //   so a rollback of slice 3 has somewhere to roll back to (research Decision 3).

  identities UserIdentity[]
}
```

---

## 6. Sign-in request state (Redis — not a table)

Not persisted in Postgres: high-churn, 10-minute lifetime, natural TTL, and a Redis outage failing sign-in
closed is the correct behaviour anyway (research Decision 7).

```
KEY   landfall:idp:state:<state>          // 256-bit URL-safe random
TTL   600s, deleted on first redemption (single-use — FR-016)
VALUE {
  organizationId: string   // ← THE ISOLATION ANCHOR. Written before the IdP is
                           //   ever contacted; read back at the callback. Nothing
                           //   the provider returns can change it.
  providerId: string
  pkceVerifier: string     // PKCE S256
  nonce: string            // replay binding, checked in the ID token
  returnTo: string         // validated against a same-origin path allow-list
  mode: 'test' | 'signin' | 'cli'
  cliCallbackPort?: number // loopback port, `mode === 'cli'` only
  createdAt: number
  sourceIpHash: string     // hashed; a mismatch is logged, not enforced (mobile
                           //   networks change addresses mid-flow)
}
```

---

## 7. Migrations

| # | Name | Slice | Contents | Reversible |
|---|---|---|---|---|
| `0018` | `user_identities` | 1 | Create `user_identities` + `IdentityProviderKind`; **backfill one row per `users` row**, deriving the provider from the existing prefix (`native:` → `native`, `scim:` → `scim`, else `keycloak`); RLS policy on `tenant_id`. `users.keycloak_sub` untouched. | Yes — drop the table |
| `0019` | `tenant_identity_providers` | 2 | Create `tenant_identity_providers` + `TenantIdpStatus`, `tenant_domain_claims` + `DomainClaimStatus`; RLS policies. | Yes |
| `0020` | `org_sso_policy` | 5 | Add `sso_required`, `jit_provisioning_enabled`, `default_role_id`, `is_internal`, `session_generation` to `organizations`. | Yes |
| `0021` | `drop_keycloak_broker` | 6 | Drop `organizations.keycloak_org_id`, `organizations.sso_config`, `organizations.sso_enabled`, `users.keycloak_sub`. **Separate release from 0018–0020.** | **No** — forward-only. Preceded by a mandatory reconciliation check (below). |

**The backfill in 0018 is the load-bearing one.** It must produce exactly one `user_identities` row per
`users` row with no NULL subjects and no unique-constraint violations. `0021` is gated on a reconciliation
query returning zero rows:

```sql
-- MUST return 0 before 0021 is applied.
SELECT count(*) FROM users u
WHERE NOT EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id);
```

---

## 8. Where each spec requirement lands

| Requirement | Enforced by |
|---|---|
| FR-003, FR-004 (secret never in the DB) | `TenantIdentityProvider.clientSecretRef` + `SecretsBackend` |
| FR-005 (test before activation) | `TenantIdpStatus` + `testedByUserId`/`testedAt` |
| FR-008 (one provider per org) | `@@unique([tenantId])` on `TenantIdentityProvider` |
| FR-011, FR-012 (domain proof, global uniqueness) | `TenantDomainClaim.verificationToken` + `@@unique([domain])` |
| FR-014 (lapse stops routing, not auth) | `DomainClaimStatus.lapsed` |
| FR-015, FR-016 (org fixed server-side, single-use state) | the Redis state record |
| FR-019 (org-pinned session) | `tid` claim + `Organization.sessionGeneration` |
| **FR-024, FR-025 (INV-1)** | **`UserIdentity`'s two composite unique constraints, and the total absence of a bare-subject lookup** |
| FR-022 (JIT off by default) | `jitProvisioningEnabled @default(false)` + `defaultRoleId` nullable |
| FR-041..044 (require SSO, break-glass, revoke) | `ssoRequired`, owner exemption in the resolver, `sessionGeneration` |
| FR-046 (SCIM subject capture) | `UserIdentity` with `provider: scim` carrying `externalId` |
| FR-048 (no lockout during migration) | the 0018 → 0021 expand/contract sequence |
| FR-050, FR-051 (Keycloak narrows, brokering removed) | `Organization.isInternal`; `0021` drops `keycloak_org_id` |
