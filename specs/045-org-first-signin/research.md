# Phase 0 — Research: Org-First Sign-In

The spec has **zero open questions** (all three were resolved by the operator on 2026-08-02). What
remains are implementation decisions the spec deliberately left to planning. Six of them matter.

---

## D1 — Where the new routes live: `/o/:slug/auth/…`, never `/auth/…`

**Decision.** Every new sign-in route is under `/o/:slug/auth/…`:

| Route | Purpose |
|---|---|
| `GET /o/:slug/auth/methods` | the pre-auth branch lookup (FR-001) |
| `GET /o/:slug/auth/keycloak/start` | begin the personnel round trip |
| `GET /o/:slug/auth/keycloak/callback` | complete it |

The two routes that are *not* org-scoped (`POST /auth/login`, `POST /auth/switch-organization`)
stay on the existing `/auth` prefix, which core-api already owns.

**Rationale.** Caddy proxies exactly four prefixes to Keycloak — `/auth/realms/*`,
`/auth/admin/*`, `/auth/resources/*`, `/auth/js/*`. A blanket `/auth/*` rule previously swallowed
core-api's own `/auth/login` and broke native sign-in for every organization (fixed in commit
`8aac84d`). A new route under `/auth/` is one careless Caddy edit away from being silently proxied
to Keycloak — and "silently proxied" on the *sign-in* path is the failure mode with the worst blast
radius. `/o/:slug/…` is already core-api's org prefix and collides with nothing.

**Bonus property.** Because the slug is in the path, `SessionAuthGuard`'s pin assertion resolves the
route tenant for free on any of these routes that later become authenticated.

**Alternatives rejected.** `/auth/org/:slug/methods` (inside the hazardous prefix);
`POST /auth/discover`-style body-carried slug (a POST for a pure read, and it re-uses the endpoint
whose 404 the spec cites as the reason this feature exists).

---

## D2 — Keycloak's endpoints are **constructed**, not discovered

**Decision.** Build `DiscoveredMetadata` for Keycloak from the configured issuer using Keycloak's
fixed OIDC paths:

```
issuer                 = ${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}
authorization_endpoint = ${issuer}/protocol/openid-connect/auth
token_endpoint         = ${issuer}/protocol/openid-connect/token
jwks_uri               = ${issuer}/protocol/openid-connect/certs
userinfo_endpoint      = ${issuer}/protocol/openid-connect/userinfo
```

The issuer string is produced by the **same** expression `libs/auth/src/token-verifier.ts` already
uses (`${url}/realms/${realm}`), so the value this feature redirects to and the value the verifier
pins are the same value by construction.

**Rationale.** Three reasons, in order of weight:

1. **Starting a sign-in must not depend on a network call.** 043 made this an explicit property of
   its own start path (FR-023 there: authorization URLs are built from *cached* metadata). A
   discovery fetch at start time would make sign-in fail whenever Keycloak's metadata endpoint is
   momentarily slow, and would turn an unauthenticated endpoint into an outbound-request trigger.
2. **There is nowhere to cache it.** 043 caches discovery in `tenant_identity_providers.discovered_metadata`.
   Keycloak is *not* a tenant provider and has no row — and adding one is a schema change this
   feature is forbidden from making.
3. **Keycloak's paths are not a guess.** They are fixed by Keycloak's own OIDC endpoint layout and
   are stable across every version this repo has ever deployed; the realm export in
   `deploy/docker/keycloak/landfall-realm.json` is served at exactly these paths, and the spec
   records the live `dev` JWKS responding 200 at the `/certs` path.

The **token exchange and ID-token validation are still `openid-client`'s** — issuer pinned exactly,
audience, `exp`/`iat`/`nbf`, nonce, and the signing algorithm. Only the endpoint *addresses* are
constructed. Nothing about the verification is hand-rolled.

**Alternatives rejected.** (a) Fetch `.well-known/openid-configuration` at start — rejected per
reason 1. (b) Fetch it at boot and hold it in memory — a boot-time dependency on Keycloak in an
environment (`dev`, historically) that may not have one, for a branch that may never be used. (c) A
new `keycloak_metadata` table — forbidden (no migration) and unnecessary.

---

## D3 — The new controllers mount on `TenantIdpModule`, **outside** its `TENANT_IDP_ENABLED` gate

**Decision.** `TenantIdpModule.register()` becomes:

```ts
controllers: [
  OrgSignInController,      // always
  KeycloakAuthController,   // always
  ...(enabled ? [TenantIdpAdminController, DomainClaimController, TenantAuthController, SsoPolicyController] : []),
]
```

**Rationale.** The branch lookup must answer for **every** organization, including the ones that
have nothing to do with tenant IdP — a password-branch org and an internal org both need it, and
`TENANT_IDP_ENABLED` is `false` by default. If the lookup were behind that flag, the org-first
screen would 404 on every deployment that has not opted into tenant federation, i.e. the default
one. The Keycloak branch is likewise orthogonal: it is Landfall's *own* personnel path and has no
relationship to whether customers may federate.

The module was chosen (rather than a new one, or `PasswordAuthModule`) because it already provides
every collaborator: `SignInStateStore`, `OidcClientFactory`, `IdentityResolverService`, and — via
its existing `OnboardingModule` and `AuditModule` imports — `SessionIssuer` and `AuditService`.
Creating a second module to import `TenantIdpModule` would mean importing a `DynamicModule` twice
and relying on Nest's structural dedup of `.register()` results, which is a fragile thing to depend
on for the sign-in path.

The resolver still short-circuits correctly when the platform switch is off: `tenantIdpEnabled` is
passed straight through from `AppConfigService`, so step 2 yields password regardless of what the
database says — which is exactly the edge case the spec calls out.

**Alternative rejected.** Mounting on `PasswordAuthModule` (would need `SignInStateStore` and
`OidcClientFactory` re-provided, creating a second Redis client for the same keyspace).

---

## D4 — Indistinguishability is enforced by a **fixed query plan**, and asserted as a query trace

**Decision.** `OrgSignInService.methodsFor(slug)` always executes exactly two Prisma reads, in the
same order, whatever the slug:

1. `organization.findUnique({ where: { slug } })`
2. `tenantIdentityProvider.findUnique({ where: { tenantId: <org.id ?? UNMATCHABLE_TENANT_ID> } })`

`UNMATCHABLE_TENANT_ID` is a fixed, well-formed UUID that is never assigned (all-zero). The second
read therefore runs against the same index with the same shape whether the organization exists or
not, and returns nothing.

`resolveAuthBranch` is then called even for a non-existent organization, against a synthetic
`BranchOrganization` whose fields are the defaults a plain password organization has
(`isInternal: false, ssoRequired: false, ownerUserId: null, provider: null`). Step 5 yields
`[{ kind: 'password' }]`, which is *the same object graph* a real password organization produces —
so the identical body is a consequence of running the same function, not of a hand-copied literal
that could drift.

**Rationale.** A wall-clock timing assertion in a unit test is flaky and proves little on a shared
CI runner. What is actually assertable, and what actually causes the timing difference, is the
*work done*: a short-circuit that skips a query is the leak. So the test asserts (a) the two
serialized bodies are byte-identical and (b) the recorded sequence of Prisma calls is identical in
count, order, and shape. That is a stronger and more stable check than a stopwatch, and it fails
the moment someone adds an early `return` for the unknown-slug case.

**Recorded limitation, stated plainly.** This does not prove the *absence* of a timing channel — a
row that exists and one that does not can differ by microseconds inside Postgres. It proves that
the application contributes none. The spec's requirement is that the response "MUST do the same
amount of work (the same number of queries, the second against a value that cannot match)", which
is exactly what is implemented and exactly what is asserted.

---

## D5 — Password sign-in that names an organization mints a **pinned** session

**Decision.** `POST /auth/login` gains an **optional** `orgSlug`. When present *and* the slug
resolves to a real organization:

1. the branch is re-resolved server-side for that organization (FR-005), with no `userId` — the
   caller is not authenticated yet;
2. if the resolution does **not** include `password`, the request is refused with the *same*
   `401 Invalid email or password` a wrong password produces (no new refusal shape, no oracle);
3. otherwise credentials are verified as before, and the session is minted with
   `{ amr: 'pwd', tid: org.id, sgen: org.sessionGeneration }`.

When `orgSlug` is absent, or names an organization that does not exist, behaviour is **byte-for-byte
today's**: an unpinned native session (FR-020, SC-010). That is also what keeps an unknown slug
indistinguishable on this route.

**Rationale.** FR-023 says "the session already carries the organization, so nothing needs to be
inferred" — but that is only true today for tenant-OIDC sessions. Password sessions are unpinned,
which is precisely why `OnboardingFlow` currently reads `localStorage` to decide where a signed-in
person lands: the thing FR-023 explicitly forbids. Pinning at sign-in is what removes the need to
infer, and it is the same mechanism 043 already ships and already asserts on every route and socket.

It is also a **narrowing**, never a widening: a pinned session reaches strictly fewer organizations
than the unpinned one it replaces, and membership is still enforced downstream. Refusing password
for an org whose branch excludes it discloses org *posture*, which the lookup already discloses to
anyone who knows the slug — it is not a membership oracle, because it does not depend on who is
asking.

**Alternatives rejected.** (a) Leave password sessions unpinned and have the web ask `/me/organizations`
and pick — that is inference, and with 2+ memberships there is no server-side answer, so it collapses
back into localStorage. (b) Pin *all* password sessions by making `orgSlug` required — breaks FR-020
and every existing caller, including the CLI handoff and the connector.

---

## D6 — Switching organization is a **re-mint**, not a sign-out

**Decision.** `POST /auth/switch-organization { slug }`, authenticated by `SessionAuthGuard`:

- refuse unless the caller holds an **active membership** in the target;
- re-resolve the target's branch;
- if the caller's current `amr` is `pwd` (or absent — a legacy native session) **and** the target's
  branch includes `password`, mint a **new** session pinned to the target and return it;
- otherwise return `{ accessToken: null, startUrl }` — the browser re-authenticates through the
  target's own branch, because a password-authenticated person must not walk into an SSO-required
  or internal organization by re-minting.

The old session is **not** modified. It remains valid, and remains valid only for its own
organization — which is the point of SC-014.

**Rationale.** FR-025 requires switching to be reachable without signing out, and to not weaken the
pin. A re-mint under these conditions grants exactly what a fresh password sign-in naming the target
would grant, so it widens nothing; and because it produces a *differently pinned* credential rather
than relaxing the existing one, the invariant "a session pinned to A never grants access to B" is
untouched.

**Alternative rejected.** Issuing an unpinned session on switch — that is the privilege widening
FR-025 forbids, dressed as convenience.

---

## Non-decisions (recorded so they are not re-derived)

- **`resolveAuthBranch` is not modified.** FR-016. Verified by `git diff` on the file being empty
  and by 043's SC-010 (one definition) continuing to hold, now with a non-test caller (SC-005).
- **No Prisma migration.** Every field is from 043's `0020_org_sso_policy`. `data-model.md` records
  the read set explicitly.
- **No new dependency.** `openid-client`, `jose`, `ioredis`, `zod`, `@nestjs/throttler` are all
  already present.
- **The email-blur `POST /auth/discover` probe stays.** It is 043's domain-routing convenience and
  is unrelated to the org-first path; the org-first path simply never reaches it, because
  `LoginForm` skips the probe when it is given an `orgSlug`.
