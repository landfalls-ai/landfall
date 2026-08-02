# Phase 1 — Data Model: Org-First Sign-In

## There is no schema change, and no migration

Every fact this feature reads already exists. Stated as a read set so a reviewer can check the
claim rather than take it:

| Table | Columns read | Written? | Origin |
|---|---|---|---|
| `organizations` | `id`, `slug`, `name`, `is_internal`, `sso_required`, `owner_user_id`, `session_generation` | no | 043 `0020_org_sso_policy` (+ base) |
| `tenant_identity_providers` | `id`, `tenant_id`, `display_name`, `status` | no | 043 |
| `user_identities` | `provider`, `issuer`, `subject`, `user_id`, `last_used_at` | `last_used_at` only, on a Keycloak sign-in | 043 |
| `memberships` | `tenant_id`, `user_id`, `status` | no | base |
| `users` | `id`, `email`, `display_name`, `password_hash` | no | base / 037 |

A parallel agent owns migration `0022`. This feature adds none. If implementation had found one
necessary, the instruction was to stop and report — it did not.

---

## Entity 1 — Organization sign-in posture *(derived; never stored)*

The answer to "how does this organization authenticate". Computed by `resolveAuthBranch` from the
row above, at the moment of use, and thrown away.

```
BranchOrganization {           // libs/auth/src/branch-resolver.ts — NOT modified
  id, slug, isInternal, ssoRequired, ownerUserId,
  provider?: { id, displayName, status } | null
}
      │  + { tenantIdpEnabled, keycloakIssuer?, publicBaseUrl }   ← AppConfigService
      ▼
BranchResolution { branches: AuthBranch[], operatorError? }
```

### The projection to the wire — what is deliberately dropped

`AuthBranch` carries more than an anonymous caller may see. FR-008 admits only the *kind* and,
where a redirect is involved, a URL the caller could have constructed themselves from the slug they
typed:

| `AuthBranch` field | On the wire? | Why |
|---|---|---|
| `kind` | **yes** | the whole point; and unavoidable — redirecting to Keycloak *is* the disclosure |
| `tenant-oidc.startUrl` | **yes** | derived from the caller's own slug; discloses nothing new |
| `tenant-oidc.providerId` | **no** | an internal id (024/031: never expose raw identifiers) |
| `tenant-oidc.displayName` | **no** | FR-008: "no provider display name" |
| `keycloak.issuer` | **no** | replaced by a Landfall-side `startUrl`; the issuer is an operator fact |
| `operatorError` | **no** | operators only — logged and audited, never returned (FR-003) |

Wire shape (`OrgAuthMethodsView`):

```ts
{ methods: Array<
    | { kind: 'password' }
    | { kind: 'sso';      startUrl: string }
    | { kind: 'keycloak'; startUrl: string }
  > }
```

`{ methods: [] }` is the fail-closed state: sign-in is unavailable for this organization and **no
password fallback is offered** (FR-003, SC-003, SC-004).

### The unknown-slug row

A slug with no organization is resolved against this synthetic record — not a hand-written response
literal — so its output is the same object the same function produces for a real password org:

```ts
{ id: UNMATCHABLE_TENANT_ID, slug, isInternal: false, ssoRequired: false,
  ownerUserId: null, provider: null }
```

`UNMATCHABLE_TENANT_ID = '00000000-0000-0000-0000-000000000000'` — well-formed, never assigned, and
used as the `tenant_id` of the second (deliberately non-matching) query so the query *count* does
not vary with existence (FR-009, SC-011; research D4).

---

## Entity 2 — Pending sign-in *(ephemeral; Redis, ≤10 min)*

Reuses 043's `SignInStateStore` **unchanged**. The Keycloak round trip writes the same record shape:

| Field | Keycloak value |
|---|---|
| `organizationId` / `organizationSlug` | the chosen organization — **written before Keycloak is contacted** |
| `providerId` | the literal `'keycloak'` (there is no provider row; the callback never looks one up) |
| `pkceVerifier`, `nonce` | fresh 256-bit values |
| `returnTo` | already through `safeReturnTo` (FR-018) |
| `mode` | `'signin'` |

This is the isolation anchor, and it is also FR-019's answer: two tabs signing into two
organizations hold two independent, single-use, server-side handles. Neither can complete into the
other's organization, because the callback reads the organization from the state and cross-checks it
against the path slug — the same two checks 043's tenant-OIDC callback performs.

**State transitions**

```
(none) ──start──▶ pending ──callback (redeem: atomic read+delete)──▶ consumed
                    │
                    └── 10-minute TTL ──▶ expired  ⇒ generic refusal, land back on the picker
```

A replayed `state` finds nothing and is refused identically to an expired one.

---

## Entity 3 — Recalled organization *(browser `localStorage`; authoritative for nothing)*

Key `landfall.recentOrgs`. Value: a JSON array, newest first.

```ts
interface RecalledOrg {
  slug: string;          // the only identifier — already semi-public (spec, Assumptions)
  displayName: string;   // from a prior AUTHENTICATED session; never from the public lookup
  lastUsedAt: string;    // ISO-8601
}
```

**Invariants (FR-012, SC-008, SC-012), all enforced in `orgRecall.ts` and asserted in its test:**

| Invariant | Enforcement |
|---|---|
| never an email | the type has no such field; the writer takes `(slug, displayName)` and nothing else |
| never a user id, org id, token, or credential | same — there is no field to put one in |
| at most 5 entries | `slice(0, 5)` on write, after de-duplicating by slug |
| nothing older than 90 days | filtered **on read**, so a device that is never written to still forgets |
| removable, leaving nothing | `forgetOrg(slug)` rewrites the array; removing the last entry deletes the key entirely |
| a malformed/tampered value is not trusted | any parse failure or non-conforming entry yields `[]` |

**What it is not.** Not a credential, not a membership claim, and never an input to the branch
decision (FR-014): selecting a recalled organization performs the *same* fresh `GET /o/:slug/auth/methods`
as typing the slug (FR-005, SC-009). And per FR-023 it is never consulted to place an *authenticated*
person — the session decides that, always.

---

## Entity 4 — The session, as this feature changes it *(no storage; a JWT claim set)*

No new claim is invented. This feature only starts *populating*, on the password branch, the two
claims 043 already defined and already enforces:

| Claim | Before | After |
|---|---|---|
| `amr` | set only by tenant-OIDC / CLI paths | also `'pwd'` when sign-in named an organization |
| `tid` | tenant-OIDC only | also the password branch, when sign-in named an organization |
| `sgen` | tenant-OIDC only | likewise |

`POST /auth/login` **without** `orgSlug` is unchanged and still mints an unpinned session, so no
existing session or caller is affected (FR-020, FR-021, SC-010).

Consequences that come for free from 043's existing machinery:

- `assertOrgPin` already refuses a pinned session on another organization's route → SC-014.
- `sgen` already makes an org-wide revocation immediate → part of SC-015.
- `GET /me` can now answer "which organization is this session for?" from `tid` alone, which is what
  makes FR-023 implementable without consulting browser storage.
