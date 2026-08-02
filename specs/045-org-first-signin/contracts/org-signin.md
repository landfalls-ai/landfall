# Contract — Org-First Sign-In

Four HTTP surfaces. Two are new and unauthenticated; one is an additive change to an existing
unauthenticated route; one is new and authenticated.

Route placement is deliberate and is a security property, not a style choice: Caddy proxies
`/auth/realms/*`, `/auth/admin/*`, `/auth/resources/*` and `/auth/js/*` to Keycloak. Everything
org-scoped here lives under `/o/:slug/auth/…`, well clear of that prefix (research D1).

---

## §1 `GET /o/:slug/auth/methods` — the pre-auth branch lookup

**Auth**: none (by necessity). **Throttle**: 20 / 60 s per IP — the same order as `/auth/discover`
(20/min) and stricter than nothing; `/auth/login` is 10/min and `/auth/password-reset` is 5/15min
(FR-010).

### Response — always `200`

```json
{ "methods": [ { "kind": "password" } ] }
```

```ts
type OrgAuthMethodsView = {
  methods: Array<
    | { kind: 'password' }
    | { kind: 'sso';      startUrl: string }   // /o/:slug/auth/sso/start
    | { kind: 'keycloak'; startUrl: string }   // /o/:slug/auth/keycloak/start
  >;
};
```

### The rules that make this endpoint safe

1. **`methods` is `resolveAuthBranch`'s output and nothing else** (FR-002). No name, no id, no
   provider display name, no issuer (FR-008). The picker can only ever show the slug the person
   typed.
2. **An unknown slug is `{"methods":[{"kind":"password"}]}` — byte-identical to a password-branch
   organization**, with the same status, and produced by *running the same function* over a
   synthetic default record rather than by a copied literal (FR-009, SC-011).
3. **Constant work.** Exactly two queries, always, in the same order; for an unknown slug the second
   runs against `00000000-0000-0000-0000-000000000000`, which matches nothing (research D4).
4. **`{"methods":[]}` is fail-closed, never a fallback.** The resolver's `operatorError` is logged
   **and** audited (`auth.branch_unavailable`); it is never in the response (FR-003).
5. **Never a 404 for an unknown slug.** A 404 would be the oracle this endpoint exists to avoid.

### Worked examples

| Organization | Response |
|---|---|
| plain password org | `{"methods":[{"kind":"password"}]}` |
| **slug that does not exist** | `{"methods":[{"kind":"password"}]}` — *identical* |
| active provider, `sso_required=false` | `{"methods":[{"kind":"sso","startUrl":"…/o/acme/auth/sso/start"},{"kind":"password"}]}` |
| active provider, `sso_required=true` | `{"methods":[{"kind":"sso","startUrl":"…"}]}` — **no password field is rendered** |
| provider `status != 'active'` | `{"methods":[{"kind":"password"}]}` (resolver step 5) |
| `TENANT_IDP_ENABLED=false`, active provider | `{"methods":[{"kind":"password"}]}` (resolver step 2 — the platform switch wins) |
| `is_internal=true`, Keycloak configured | `{"methods":[{"kind":"keycloak","startUrl":"…/o/landfall/auth/keycloak/start"}]}` |
| `is_internal=true`, **no** Keycloak | `{"methods":[]}` + audit + operator log (SC-003) |

---

## §2 `GET /o/:slug/auth/keycloak/start` — begin the personnel round trip

**Auth**: none. **Throttle**: 30 / 60 s per IP. **Query**: `returnTo?` (optional).

1. Re-resolve the branch **server-side** (FR-005). If it does not contain `keycloak`, respond
   `404 {"error":"not_found"}` — the same generic 404 043's `/sso/start` uses for an unknown org, a
   draft provider and a disabled platform switch alike.
2. Mint `state`, `nonce`, PKCE S256.
3. **Write the sign-in state before contacting Keycloak** — organization id and slug included. This
   is the isolation anchor and FR-019's two-tab answer.
4. `302` to `${issuer}/protocol/openid-connect/auth` with `response_type=code`, `client_id`,
   `redirect_uri=${PUBLIC_BASE_URL}/o/:slug/auth/keycloak/callback`, `scope=openid email profile`,
   `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`.

No network call is made on this path (research D2).

---

## §3 `GET /o/:slug/auth/keycloak/callback` — complete it

**Auth**: none (the credential *is* the code). **Throttle**: 30 / 60 s per IP.
**Query**: `code`, `state`.

Fail-closed at every step; **every** refusal is 043's single uniform
`401 {"error":"authentication_failed"}` (FR-029 there), and the reason exists only in the audit
record and the debug log.

1. Redeem `state` atomically (read + delete). Missing / replayed / expired → refuse.
2. Cross-check `state.organizationSlug` against the path `:slug`. The **state** is authoritative.
3. Re-assert that the organization is *still* on the Keycloak branch, and that this environment
   *still* has a Keycloak. A branch that changed mid-flight must not complete.
4. Exchange the code and validate the ID token with `openid-client` — issuer pinned exactly,
   audience, `exp`/`iat`/`nbf`, nonce, asymmetric alg.
5. Resolve the subject through `UserIdentity(provider='keycloak', issuer, subject)` **only**. There
   is no bare-subject lookup and no comparison against `users.id` (043's two forbidden lookups).
   **No JIT provisioning** on this branch: an unknown personnel subject is refused, because
   auto-creating Landfall staff from an IdP assertion is not a thing this feature should be able to
   do.
6. Require an **active membership** in the organization from the state.
7. Mint a Landfall session pinned to it: `{ amr: 'keycloak', tid, sgen }`.
8. Audit `auth.keycloak_signin` (allowed) — subject recorded here, never in a response or the UI.
9. `302` to `${WEB_BASE_URL}/auth/sso/complete?token=…&org=…&returnTo=…`, reusing 043's landing page
   unchanged. `returnTo` has been through `safeReturnTo` on both legs (FR-018).

A **failed or cancelled** authentication at Keycloak returns without a usable `code`; step 1 refuses
and the browser is redirected to the picker with `?signin=unavailable`, not left on a raw error
(spec Edge Cases).

---

## §4 `POST /auth/login` — additive change

Request gains **one optional field**:

```ts
LoginSchema = { email: string /* email */, password: string, orgSlug?: string /* ≤128 */ }
```

| `orgSlug` | Behaviour |
|---|---|
| absent | **exactly today's** — verify, mint an *unpinned* session (FR-020, FR-021, SC-010) |
| names a real org whose branch includes `password` | verify, mint a session pinned `{ amr:'pwd', tid, sgen }` |
| names a real org whose branch **excludes** `password` | `401 "Invalid email or password"` — the *same* body a wrong password returns; no new refusal shape |
| names an org that does not exist | as if absent — an unpinned session; an unknown slug must not be distinguishable here either |

The branch is re-resolved on **this** request (FR-005). The resolution runs with **no `userId`** —
the caller is not authenticated yet, which is exactly the FR-006 tension the operator resolved:
there is no pre-auth owner break-glass, so an `sso_required` organization offers no password path at
all, and the screen says "sign-in unavailable, contact support".

Response shape is unchanged (`VerifyResult`).

---

## §5 `POST /auth/switch-organization` — new, authenticated

**Auth**: `SessionAuthGuard`. **Throttle**: 10 / 60 s. **Body**: `{ slug: string }`.

Distinct from signing out (FR-025). A pinned session may reach this route: it has no `:slug`, so the
pin assertion checks only the generation.

```ts
type SwitchOrganizationView =
  | { accessToken: string; orgSlug: string }        // re-minted, pinned to the target
  | { accessToken: null;   orgSlug: string; startUrl: string };  // re-authenticate there
```

| Condition | Result |
|---|---|
| no active membership in the target | `401 {"error":"authentication_failed"}` — the uniform refusal; never "you are not a member" |
| target unknown | same uniform refusal |
| current `amr` is `pwd`/absent **and** target's branch includes `password` | new session pinned to the target |
| target's branch is `sso` or `keycloak`, or current `amr` is `tenant_oidc`/`keycloak` | `{ accessToken: null, startUrl }` — the browser goes through that branch |

The **old session is not modified** and stays valid only for its own organization. That is SC-014:
switching yields a *differently pinned* credential; nothing is relaxed.

---

## §6 `GET /me` — additive change

`MeProfile` gains one optional field:

```ts
sessionOrganization?: { slug: string; name: string } | null;
```

Derived from the session's `tid` **only** — never from a client-supplied value and never from
browser storage. `null` for an unpinned (legacy native) session.

This is the whole server side of FR-023: a browser holding a valid session asks `/me` once and is
sent to `sessionOrganization.slug` with no interaction (SC-007). It is also where the recall list
gets its `displayName` (`name`) — from an **authenticated** session, as FR-012 requires, never from
§1, which returns no name at all.

An expired, revoked or org-inaccessible session makes this call fail; the web treats **any** failure
here as "signed out" and shows the picker rather than an error (FR-026, SC-015).
