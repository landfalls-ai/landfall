# Contract: Tenant IdP administration

**Feature**: 043 | **Slice**: 2 (provider), 2+5 (domains) | **Guards**: `SessionAuthGuard` →
`PoliciesGuard` with `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })`

All routes are org-admin-only, audited, and rate-limited via `@nestjs/throttler` (research Decision 4:
10/hour/org for configure+test, 20/hour/org for domain operations).

`SetSsoConfig` / `SsoConfigView` in `libs/contracts/src/dto/organizations.ts` are **superseded** by the
contracts below and are deleted in slice 6 along with `apps/core-api/src/sso/`.

---

## Provider configuration

### `PUT /o/:slug/identity-provider`

Create or replace the organization's identity provider. **Always lands in `draft` or `verified`; never in
`active`.** Activation requires a completed test sign-in (FR-005).

```ts
// libs/contracts/src/dto/tenant-idp.ts
export const SetTenantIdpSchema = z.object({
  displayName: z.string().min(1).max(80),
  /** The provider's issuer. Discovery is fetched from
   *  `<issuer>/.well-known/openid-configuration` unless `discoveryUrl` is given. */
  issuer: z.string().url(),
  /** Optional override for providers that publish discovery off-issuer. */
  discoveryUrl: z.string().url().optional(),
  clientId: z.string().min(1).max(255),
  /** Write-only. Goes straight to the SecretsBackend; never persisted to a column,
   *  never echoed, never logged, never audited (FR-003, FR-004). */
  clientSecret: z.string().min(1).max(2048),
  scopes: z.array(z.string().min(1)).max(20).default(['openid', 'email', 'profile']),
});
```

**Behaviour**

1. Validate the request shape.
2. **Fetch discovery through the SSRF-guarded fetch** (`contracts/auth-flows.md` §"Outbound fetch policy").
3. Assert `discovery.issuer === issuer` exactly (no trailing-slash tolerance — a mismatch is a real
   misconfiguration or an attack).
4. Assert the provider advertises `code` response type, `S256` PKCE, and at least one acceptable signing
   algorithm.
5. **Fetch and validate the JWKS** (`jwks-policy`: no `alg: none`, no `oct` keys, RSA ≥ 2048, ≤ 20 keys).
6. Write `clientSecret` to `SecretsBackend` at `landfall/tenants/<tenantId>/idp/<providerId>`.
7. Persist the row with `discoveredMetadata` and `status: 'verified'`.
8. Audit `tenant_idp.configured` — actor, org, issuer, clientId, outcome. **Never the secret.**

Any failure in 2–5 → the row is **not** persisted (or the previous row is left untouched) and the secret
is **not** written. `400` with a specific, actionable message — this is the one place specificity helps an
admin more than it helps an attacker, because the caller is already an authenticated org admin.

**Responses**: `200` `TenantIdpView` · `400` validation/discovery/JWKS failure (specific reason) ·
`403` not an admin · `409` an active provider exists and `?replace=true` was not given · `429` rate-limited
· `502` provider unreachable within the timeout budget.

### `GET /o/:slug/identity-provider`

```ts
export const TenantIdpViewSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  issuer: z.string().url(),
  clientId: z.string(),
  scopes: z.array(z.string()),
  status: z.enum(['draft', 'verified', 'active', 'disabled']),
  lastVerifiedAt: z.string().datetime().nullable(),
  testedAt: z.string().datetime().nullable(),
  /** Display name of the admin who completed the test sign-in — never their id. */
  testedBy: z.string().nullable(),
  endpoints: z.object({
    authorization: z.string().url(),
    token: z.string().url(),
    jwks: z.string().url(),
    userinfo: z.string().url().nullable(),
  }),
});
// NOTE: there is NO clientSecret field, in any form, at any level of redaction (FR-004).
```

### `POST /o/:slug/identity-provider/test`

Begin an admin test sign-in. Returns a redirect URL; the admin completes a **real** round trip.

```ts
export const TenantIdpTestStartViewSchema = z.object({
  redirectUrl: z.string().url(),
  /** Opaque; the admin's browser carries it. Single-use, 10-minute TTL. */
  state: z.string(),
});
```

On successful completion the callback (`auth-flows.md`) records `testedByUserId`/`testedAt` and reports
which identity was seen — display name and email only, **never the subject** (024/031 guardrail). The
subject is recorded in the audit entry, which is not a human-facing surface.

### `POST /o/:slug/identity-provider/activate`

`verified` + a completed test → `active`. Rejected with `409` if `testedAt` is null or if the test was
completed by a different user than the caller (FR-042's "the admin has themselves completed a sign-in").

### `POST /o/:slug/identity-provider/revalidate`

Re-runs steps 2–5 above against the live provider and refreshes `discoveredMetadata` + `lastVerifiedAt`.
Idempotent. A failure moves an `active` provider to `disabled` **only** if the operator has opted into
that; the default is to leave it active and alert, because a transient discovery failure must not sign an
organization out (FR-039 — fail closed on *new* sign-ins, not on existing sessions).

### `POST /o/:slug/identity-provider/rotate-secret`

Body `{ clientSecret }`. Writes to the same `SecretsBackend` reference. No DB write, no downtime. Audited
as `tenant_idp.secret_rotated` without the value.

### `DELETE /o/:slug/identity-provider`

Deletes the row and the secret-store entry. **Refused with `409` if `Organization.ssoRequired` is true** —
otherwise this is a one-request self-lockout. The admin must clear `ssoRequired` first.

---

## Domain claims

### `POST /o/:slug/domains`

```ts
export const ClaimDomainSchema = z.object({
  /** Normalized server-side: lowercased, IDNA/punycode, trailing dot stripped.
   *  Public-suffix domains (`com`, `co.uk`) and free-mail domains on the
   *  operator's block-list are refused outright — nobody owns `gmail.com`. */
  domain: z.string().min(3).max(253),
});

export const DomainClaimViewSchema = z.object({
  domain: z.string(),
  status: z.enum(['pending', 'verified', 'lapsed']),
  /** What to publish, and where. */
  recordName: z.string(),   // `_landfall-verification.<domain>`
  recordType: z.literal('TXT'),
  recordValue: z.string(),  // the 256-bit token
  verifiedAt: z.string().datetime().nullable(),
  lastCheckedAt: z.string().datetime().nullable(),
});
```

`409` if the domain is already **verified** by another organization — **without naming the holder**
(FR-012). A domain merely `pending` elsewhere does not block: whoever verifies first wins, and the loser's
claim is invalidated.

### `POST /o/:slug/domains/:domain/verify`

Performs the DNS TXT lookup now. `200` with `status: 'verified'`, or `400` with what was found versus what
was expected. Rate-limited to 10/hour/org — DNS lookups are cheap for us and this is an amplification
surface otherwise.

### `GET /o/:slug/domains` · `DELETE /o/:slug/domains/:domain`

List; revoke. Revoking a verified domain stops routing and auto-linking for it; it does **not** unlink
identities already established, and it does not affect authentication (FR-014).

### Scheduled re-verification

Daily, jittered, via `@nestjs/schedule`. A `verified` claim whose TXT record has disappeared moves to
`lapsed`, notifies the organization's admins, and stops appearing in domain routing. A `lapsed` claim whose
record reappears returns to `verified`.

---

## Organization SSO policy (slice 5)

### `PATCH /o/:slug/sso-policy`

```ts
export const SetSsoPolicySchema = z.object({
  ssoRequired: z.boolean().optional(),
  jitProvisioningEnabled: z.boolean().optional(),
  defaultRoleId: z.string().uuid().nullable().optional(),
});
```

**Preconditions, enforced server-side and each returning a distinct `409`:**

- `ssoRequired: true` requires the provider to be `active` **and** `testedByUserId === caller` (FR-042).
- `jitProvisioningEnabled: true` requires at least one `verified` domain claim **and** a non-null
  `defaultRoleId` (FR-022).
- Neither can be set by a non-admin, and `isInternal` is **not** in this contract at all — it is
  operator-set, not admin-settable.

The response always echoes the resulting policy plus an explicit reminder that the owner retains a
password path (FR-043).

### `POST /o/:slug/sessions/revoke-all`

Increments `Organization.sessionGeneration`. Every session for the org whose `sgen` claim is now stale is
refused on its next request. Audited. Returns `{ revokedAt, sessionGeneration }`.
