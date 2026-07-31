# Research: Tenant IdP Federation (043)

**Date**: 2026-08-01 | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

Every decision below is **agent-made pending human review**. Constitution Principle II (security &
multi-tenant isolation) governs; Principle I (buy/adopt over build) forces the library evaluations in
Decisions 1 and 5.

---

## Decision 1 — Landfall is an OIDC **relying party**; a customer IdP's token is never a Landfall bearer token

**Chosen**: verify the customer IdP's assertion **once**, at the sign-in callback, and exchange it for
a Landfall-issued session credential pinned to one organization. The Landfall session remains the only
credential any Landfall interface accepts.

**Alternatives evaluated**

| Option | Verdict |
|---|---|
| **(A) Direct bearer** — accept the customer IdP's access/ID token on every API request; resolve issuer → org → JWKS per request | **Rejected.** See the three failures below. |
| **(B) Relying party (chosen)** — verify once at the callback, issue a Landfall session | Chosen. |
| **(C) Token exchange (RFC 8693)** — customer token in, Landfall token out, on demand | Rejected as (B) with extra protocol surface and no additional property; revisit only if a customer needs machine-to-machine federation, which nothing asks for. |

**Why (A) fails, concretely.**

1. **It cannot keep tenants apart when two organizations share an issuer.** Under (A) the tenant must be
   derived from the token, and the only tenant-ish signal in a token is `iss` (plus `tid`-style vendor
   claims). Two Entra ID tenants both present `https://login.microsoftonline.com/{tid}/v2.0` — distinct,
   fine — but Google Workspace presents `https://accounts.google.com` for **every** customer, and Okta
   org-level issuers can be reconfigured by the customer. The instant two organizations legitimately or
   maliciously share an issuer, `(iss, sub)` no longer identifies a tenant, and organization A's user
   authenticates into organization B. Under (B) the tenant is fixed by server-side state created before
   the IdP is ever contacted, so no claim can influence it. This is the single strongest argument and it
   is decisive on its own.
2. **It puts every customer's IdP on Landfall's request path.** An Okta outage would turn into a
   Landfall outage for that customer, and a slow IdP into slow Landfall API calls. Under (B) an IdP
   outage prevents new sign-ins for one organization and nothing else (spec FR-039, SC-004).
3. **It would rewrite ~140 call sites.** `SessionAuthGuard` is used in 140 places across `apps/core-api`
   and the realtime gateway also verifies tokens. Every one of them would have to become tenant-aware in
   a new way in a single change. Under (B) the guard's contract is unchanged and the change is contained
   to the sign-in path plus one pin check.

**What we give up**: revocation is not instant. A session issued a moment before an IdP-side
deactivation survives for the remainder of its 1-hour lifetime. Mitigations, in order of strength:
SCIM deprovisioning ends **membership**, and membership is re-checked per request by the existing
authorization layer, so a deprovisioned person is refused on their *next* request regardless of token
validity; plus an explicit org-wide "revoke all sessions" action (FR-044); plus the short lifetime.
Back-channel logout is recorded as out of scope.

**Note on the feature request's wording.** The request says "add a third issuer family — per-tenant OIDC,
with issuer and JWKS resolved from that org's config at verification time". Everything in that sentence
is delivered — per-tenant OIDC, issuer and JWKS resolved from the organization's own configuration, at
the moment of verification. What this decision changes is **where** verification happens: at the front
door instead of on every request. Flagged prominently as the largest reviewable decision.

---

## Decision 2 — Identity discovery: organization-explicit by default, domain-based only with proven ownership

**Chosen**: two entry points.

- `/o/:slug/login` — the organization is in the URL. Zero guessing, zero enumeration.
- `/login` with an email — routed by domain **only** if some organization has a **verified** claim on it.

**Domain ownership proof**: a DNS `TXT` record at `_landfall-verification.<domain>` containing a
per-organization, per-domain 256-bit random value that Landfall issues. Re-verified on a schedule
(daily, jittered). A claim whose record disappears goes to `lapsed`: domain routing stops, admins are
notified, organization-explicit sign-in keeps working. Domain is globally unique (`@@unique([domain])`),
first-verified-wins, conflicts refused without naming the holder.

**Alternatives evaluated**

| Option | Verdict |
|---|---|
| Email domain, unverified | **Rejected outright.** Claim `victim.com`, receive their redirects. This is the enumeration/takeover surface the feature request warns about, and it is entirely avoidable. |
| Email domain, verified by DNS TXT (chosen, as the *optional* layer) | Chosen. Same mechanism Google Workspace, Okta, Slack and Stripe use; operationally familiar to every admin who would configure SSO. |
| Email domain, verified by a well-known HTTPS path | Rejected: weaker (any path-controlling app on the domain can forge it) and it is a *second* SSRF surface, which Decision 4 is already working to bound. |
| Org slug in URL only (chosen as the *default*) | Chosen as the authoritative path. Its only cost is that a person must know their organization's slug; mitigated by the invitation email, the password-reset email, and browser history all carrying it. |
| Explicit "choose your organization" dropdown after email | Rejected: it either enumerates organizations or requires the same domain lookup anyway. |

**Residual, accepted**: submitting an email at `/login` reveals *that* the domain has SSO, and the
redirect reveals the IdP host. This is inherent to every domain-based discovery implementation in the
industry. Bounded by: never disclosing the organization's name/slug/membership; a per-source rate limit;
and an identical response shape for "no match" and "not a member".

---

## Decision 3 — Identity model: a `UserIdentity` table keyed `(provider, issuer, subject)`, replacing `User.keycloakSub`

**Chosen**: a new table; one person → many identities. `User.keycloakSub` is retired by
**expand/contract**, not renamed.

**Why not rename.** The defect is not the name. `keycloakSub` is `@unique` on a bare subject string,
and today it holds four different kinds of value (`native:<uuid>`, `scim:<uuid>`, `kc-<...>` in the test
factory, and real Keycloak subjects). A subject is only meaningful within the issuer that minted it;
a single global namespace across issuers is a collision waiting for a customer-controlled IdP to walk
into it. Renaming the column preserves that. It also cannot represent "this person has a password *and*
signs in through their employer" — the ordinary state during any SSO rollout.

**Uniqueness**: `@@unique([provider, issuer, subject])` — global uniqueness of the *triple*, so two
providers may safely emit the same subject — plus `@@unique([tenantId, provider, subject])` for
tenant-scoped identities. Never unique on `subject` alone.

**Migration (expand/contract, four steps across two releases)**

1. **Expand** — create `user_identities`; backfill one row per existing `users` row, deriving the
   provider from the existing prefix (`native:` → `native`, `scim:` → `scim`, anything else →
   `keycloak`). `users.keycloak_sub` still present and still authoritative.
2. **Dual-write** — every path that creates a user writes both. Reads still prefer the old column,
   falling back to the new table. Verified by a reconciliation query returning zero divergences.
3. **Flip reads** — resolution goes through `user_identities` only. The old column is written but never
   read. This is the release that must be soaked; rolling back is a one-line revert of the read path.
4. **Contract** — a separate, later migration drops `users.keycloak_sub`. Deliberately not in the same
   release as step 3, so a rollback in step 3 has somewhere to roll back to.

At no point is either store the sole authority while the other is stale, so no release can lock anyone out
(FR-048).

**A defect this closes.** `apps/core-api/src/onboarding/me.service.ts:findUser` resolves a token subject
by `User.id === sub` **first**, then `keycloakSub === sub`. `apps/core-api/src/edge/edge.service.ts` is
noted in that file's comment as doing the same. Today the only external issuer is Landfall's own
Keycloak, so the exposure is theoretical. The moment a customer configures an IdP they control, an IdP
emitting a subject equal to some Landfall `User.id` (a v7 UUID — guessable in structure, and *visible*
to anyone who has seen an internal id) impersonates that user. Under this decision an external subject
is **never** matched against a primary key; it is matched only through `user_identities`, keyed by
provider and issuer. This is a prerequisite, not a nice-to-have, and it is sequenced before any customer
IdP can be configured.

---

## Decision 4 — SSRF and availability controls on organization-supplied URLs

**Chosen**: one shared, hardened outbound fetch used for *every* organization-supplied URL (discovery
document, JWKS, token endpoint, userinfo), applied identically on every redirect hop.

| Control | Value | Why |
|---|---|---|
| Scheme | `https` only | Plain-text override exists only when `NODE_ENV !== 'production'` **and** an explicit `TENANT_IDP_ALLOW_INSECURE=true`; both required, and the deployed config never sets either. |
| Address ranges refused | loopback (`127/8`, `::1`), private (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local (`169.254/16` — **includes `169.254.169.254`**), IPv6 ULA (`fc00::/7`), IPv6 link-local (`fe80::/10`), multicast, reserved, and IPv4-mapped IPv6 forms of all of the above | Cloud instance metadata is the highest-value target reachable from an app server; the IPv4-mapped form is the classic bypass. |
| Hostname | `.local`, `.internal`, `.localhost`, and bare single-label hostnames refused | Blocks split-horizon internal names before DNS is even consulted. |
| DNS rebinding | Resolve once; connect to the **resolved IP** with `Host`/SNI preserved; validate that IP. Refuse if a name resolves to a mix of permitted and forbidden addresses. | Check-then-connect is the entire bug class; this is the only reliable fix. |
| Redirects | Max 3 hops, every hop re-validated against all the above; cross-origin redirect to a forbidden address refused | A permitted host redirecting to `169.254.169.254` is the standard bypass. |
| Timeouts | 3 s connect, 5 s total per fetch, 10 s for the whole discovery+JWKS validation sequence | Bounds the availability surface of a hostile or dead IdP. |
| Response cap | discovery ≤ 64 KiB, JWKS ≤ 256 KiB, token response ≤ 64 KiB; read is aborted at the cap, not after | An unbounded body is a trivial memory-exhaustion DoS. |
| Content type | `application/json` (or `application/jwk-set+json` for JWKS) required | Cheap, and stops a lot of accidental nonsense. |
| Key material | Reject `alg: none`, reject symmetric (`oct`) keys, reject RSA `< 2048` bits, reject > 20 keys per set; accept RS256/384/512, PS256/384/512, ES256/384/512, EdDSA | Symmetric keys in a *published* key set are an alg-confusion primitive. |
| JWKS cache | Per provider. Min TTL 300 s, max 24 h. An unknown `kid` triggers **at most one** refetch per provider per 300 s (cooldown). | Without the cooldown, a stream of forged unknown-`kid` assertions becomes a request flood against the customer's IdP *and* against Landfall. |
| Rate limits | Configure/test: 10/hour/org. Discovery lookup (`/login` by email): 20/min/source. Sign-in start: 30/min/org. Via the existing `@nestjs/throttler`. | Principle VI — use the framework's building block. |
| Failure mode | **Fail closed.** IdP unreachable ⇒ that organization's sign-ins fail with a generic message; already-issued sessions unaffected; other organizations unaffected. | FR-039, SC-004. |

**Where fetches happen** — and, as importantly, where they do not:

| Path | Fetches? |
|---|---|
| Admin saves/validates/tests a provider | Yes (discovery + JWKS + a full round trip) |
| `/login` domain lookup | No (DNS only, and only against the claim table) |
| Sign-in start (build the authorize redirect) | No (endpoints come from the stored, validated discovery result) |
| Sign-in callback (verify the assertion) | JWKS only, from cache; a cold or `kid`-miss cache fetches once |
| **Any authenticated API request** | **No. Ever.** (FR-023) |

**Rejected alternative**: an egress allow-list of known IdP hostnames (`*.okta.com`, `*.microsoftonline.com`,
`accounts.google.com`, …). Rejected because it silently excludes self-hosted Keycloak/Authentik/Zitadel
customers — a real and growing population — while providing no protection the IP-range rules do not
already provide. Recorded as an *optional, opt-in* hardening an operator may enable per deployment.

---

## Decision 5 — OIDC library: `openid-client` v6 (buy-over-build, Principle I)

**Chosen**: `openid-client` v6 for the relying-party protocol machinery; `jose` (already a dependency at
`^5.9.0` in `libs/auth` and `apps/core-api`) retained for Landfall's own session JWTs.

**Evaluated**

| Candidate | Assessment |
|---|---|
| **`openid-client` v6** (panva) | **Chosen.** OpenID-certified relying party. Implements discovery, PKCE, `state`/`nonce`, authorization-URL construction, code exchange, client authentication, and — the part we most want not to write — full ID-token validation (`iss`, `aud`, `azp`, `exp`, `iat`, `nonce`, `at_hash`). Built on `jose`, so it introduces no second crypto stack. **Decisive property**: it exposes a `customFetch` hook, so Decision 4's hardened fetch is injected *into* the library rather than bolted around it. A library that did its own networking would force us to choose between the library and the SSRF controls. |
| `jose` alone (no new dependency) | Rejected. It would leave us hand-writing ID-token validation and the code-exchange flow. Those are exactly the "infrastructure plumbing" Principle I forbids building, and `at_hash`/`nonce`/`azp` handling is a well-known source of subtle relying-party bugs. |
| `openid-client` v5 | Fallback only. CommonJS-native (see the risk below) but its HTTP layer is not injectable in the same way, which would compromise Decision 4. |
| `passport-openidconnect` / `@nestjs/passport` OIDC strategies | Rejected. Passport strategies are constructed per-configuration at module init; per-tenant, runtime-configured, dynamically-added providers fit them badly, and the popular strategies lag the spec. The repo's own auth is already guard-based, not Passport-based. |
| `node-oidc-provider` | Not applicable — it is an OpenID **Provider** (the server side). It is the right candidate for feature 042's authorization-server work, and is noted there, not here. |
| Keep Keycloak as the broker (the status quo) | Rejected — it is the thing this feature exists to remove. Recorded for completeness: it *is* a legitimate architecture, it is simply the wrong one for a product whose customers must not have credentials in the vendor's identity system. |

**Risk, and how it is de-risked.** `openid-client` v6 is **ESM-only**. `apps/core-api` compiles to
CommonJS (`tsconfig.base.json`: `"module": "commonjs"`) and `apps/core-api/webpack.config.js` externalizes
every bare import as `commonjs <request>`, so a naive `import` becomes a `require()` of an ESM package.
Node 22 (the engine floor, `"node": ">=22"`) supports `require(esm)` for modules without top-level await,
which `openid-client` v6 does not use — so this is expected to work, but it is *expected*, not verified.
**T003 is a spike that verifies it inside the built webpack bundle, not just under ts-node**, because the
bundle is where it would fail. If the spike fails, the contained fallback is a dynamic `await import()`
inside one Nest async factory provider (`TenantOidcClientFactory`), which keeps CommonJS interop to a
single file. If *that* fails, the documented second fallback is `openid-client` v5 plus a hardened fetch
wrapper around its HTTP layer. No other design decision depends on which of the three lands.

### T003 spike — OUTCOME (executed 2026-08-01, `impl/043-tenant-idp-federation`)

**Result: resolved. `openid-client` v6.8.4 is usable from the built CommonJS bundle, and both the primary
and the fallback path are verified *in that bundle*, not under ts-jest.**

*Confirmations of the premise.* `openid-client@6.8.4` declares `"type": "module"` and an `exports` map
offering only `types` and `default` — **no `require` condition**. `apps/core-api/webpack.config.js`'s
`ExternalizeThirdPartyDeps` emits `commonjs openid-client`, so the bundled call site is a literal
`require("openid-client")`. Both halves of the risk are real as written.

*Method.* `apps/core-api/project.json`'s build `main` was temporarily pointed at a probe module (the
executor option overrides the plugin's `main` in `webpack.config.js` — worth knowing, it silently
defeated the first attempt), `pnpm nx build core-api --skip-nx-cache` was run, and the resulting
`dist/apps/core-api/main.js` was executed with `node_modules` adjacent, i.e. the deployment's own
resolution shape. The generated `package.json` correctly carries `"openid-client": "^6.8.4"`.

*Measured.*

| Path | Command | Result |
|---|---|---|
| Primary (`require(esm)`) | `node dist/.../main.js` on Node 22.23.1 | `SPIKE OK exports=51 discovery=function Configuration=function`, exit 0 |
| Fallback (dynamic `import()`) | `node --no-experimental-require-module dist/.../main.js` | identical output, exit 0 |

The `--no-experimental-require-module` run is the important one: it turns Node 22.23 into a faithful
stand-in for Node 22.0–22.11, where `require(esm)` is flagged off. `require()` throws `ERR_REQUIRE_ESM`,
the loader catches it, and the dynamic import succeeds.

*What shipped.* `apps/core-api/src/tenant-idp/openid-client.loader.ts` — the single module permitted to
load `openid-client`. It tries `require()` first and falls back to a genuine dynamic `import()`. **The
fallback import is constructed with `new Function('specifier', 'return import(specifier);')`
deliberately**: TypeScript's CommonJS emit downlevels a literal `import()` into `require()`, and webpack
rewrites any `import()` it can statically see — neither can see through the `Function` constructor. The
built bundle was inspected to confirm it contains *both* `require("openid-client")` and a surviving
`import(specifier)`. The bare specifier is resolved to an absolute `file://` URL via `require.resolve`
before the dynamic import, because an `import()` in a `Function` body has no well-defined referrer and
Node would otherwise resolve it against `process.cwd()`.

*Why the fallback was kept even though the primary works.* `package.json` declares
`engines.node: ">=22"`, which admits 22.0–22.11. The deployed image is `node:22-alpine`, a floating tag.
Relying on a floating base-image tag for a hard correctness property is the kind of assumption that fails
silently and at the worst time. The fallback costs one file and no runtime overhead on the happy path.

**Neither documented fallback (v5, or a wrapper) was needed.** Phase 4 is unblocked.

---

## Decision 6 — Where the client secret lives

**Chosen**: the platform's `SecretsBackend` (feature 041), under a tenant-scoped name; the database
stores only the reference.

`apps/core-api/src/integrations/secrets-backend.port.ts` already defines the port and
`secretRef(tenantId, integrationId)` already embeds the tenant id **in the secret name**, so a caller
resolving organization A's credentials cannot address organization B's entry. This feature reuses both
verbatim with a new prefix: `landfall/tenants/<tenantId>/idp/<providerId>`.

Today `Organization.ssoConfig` stores `clientSecret` as plaintext JSON in Postgres. That is a live
violation of Principle II ("secrets MUST live in a dedicated secret store — never in source or plaintext
config"), it predates this feature, and this feature is where it is fixed. Rotation is a `put` on the
same reference; no database write is needed and no downtime occurs.

**Rejected**: application-level envelope encryption of the column. It moves the problem to key
management, which is what the secret store is for, and the store already exists and is already wired.

---

## Decision 7 — Sign-in request state: server-side, single-use, organization-bound

**Chosen**: a short-lived server-side record (Redis, 10-minute TTL, deleted on first redemption)
holding `{ organizationId, providerId, pkceVerifier, nonce, returnTo, createdAt, sourceIpHash }`,
addressed by an unguessable `state` value.

This record is *the* enforcement point for the isolation invariant: the organization is written into it
before the customer's IdP is ever contacted, and it is read back out at the callback. Nothing the IdP
returns can change it.

**Rejected alternatives**

- **Signed stateless `state` (a JWT carrying the org id).** Tempting — no store. Rejected because
  single-use redemption then has to be tracked somewhere anyway, and replay protection is the point.
- **A Postgres table.** Works, but this is high-churn, short-lived data with a natural TTL; Redis is
  already a required component (Principle III, the realtime adapter already depends on it) and gives
  expiry for free. A Redis outage fails sign-in closed, which is the correct behaviour anyway.
- **Deriving the organization from the callback URL path** (`/o/:slug/auth/callback`). Rejected as the
  *sole* mechanism — it is attacker-supplied. It is retained as a **cross-check**: the slug in the path
  must match the organization in the state record, and a mismatch is refused and audited. Defence in
  depth, not the boundary.

`returnTo` is validated against an allow-list of same-origin paths; an absolute URL or a path escaping
the app is refused (open-redirect prevention).

---

## Decision 8 — Account linking policy

**Chosen**: automatic linking requires **both** (a) the IdP asserts `email_verified: true`, and (b) the
email's domain is one the organization has a **verified** claim on. Otherwise the person completes a
deliberate, authenticated link step.

**Why both.** (a) alone is insufficient: any IdP can assert `email_verified: true` about any address,
including `ceo@some-other-company.com`. That is a one-request account-takeover primitive against every
existing Landfall account. (b) is what makes the assertion trustworthy — the organization has proven it
controls the domain, so its IdP is entitled to speak for addresses in it. Requiring both is the
industry-standard safe rule and it is *why* Decision 2's domain verification is load-bearing rather than
cosmetic: it is not only a discovery convenience, it is the trust anchor for linking.

A subject already linked to a **different** person is a hard conflict: refuse, audit, require an
administrator. Never silently relink (FR-028).

---

## Decision 9 — Migrating organizations brokered through Keycloak

**Chosen**: a bounded dual-accept window, an admin-driven re-configuration, and a hard removal task —
with the expected population being **zero**.

**Evidence the population is empty**, re-verified 2026-08-01:
`deploy/aws/envs/dev` sets `deploy_keycloak = false` (feature 035 — dev is native-auth only), and
`envs/prod` — the only environment that would run Keycloak — **has never been applied** (`specs/OPEN-WORK.md`
§5.1 lists this as a known, unowned gap). There is therefore no environment in which any organization
has ever been brokered.

The procedure is specified anyway, because correctness must not rest on that staying true:

1. **Window opens.** A Keycloak-issued credential presented for a previously-brokered organization is
   still accepted, is audited with `outcome: allowed, reason: deprecated-broker-path` on **every** use,
   and triggers a persistent banner for that organization's administrators.
2. **Re-configure.** The admin re-runs the SSO wizard, which now points at their IdP directly and
   performs the live discovery + test round trip of FR-002/FR-005. Nothing activates until it passes.
3. **Link users.** Existing people are matched to their new identities by **verified email** — the one
   claim stable across the brokered and direct worlds — subject to Decision 8's rules. A non-matching
   email is an explicit conflict for an administrator, not a silent new account.
4. **Window closes** on a dated task in `tasks.md` (not a promise in prose). After it, Keycloak
   credentials are accepted only for organizations flagged as internal Landfall personnel (FR-050).

**Nobody is locked out at any point** because native email+password remains available to every external
organization throughout, and an organization cannot remove it until FR-042's conditions are met.

---

## Decision 10 — What survives of Keycloak, and what is deleted

| Thing | Fate |
|---|---|
| Keycloak as the IdP for **Landfall personnel** | **Survives.** `prod` only. Reachable only by organizations flagged `isInternal`. |
| `libs/auth/src/token-verifier.ts` Keycloak branch | **Survives, narrowed.** Accepted only when the resolved organization is internal. Today it is accepted for anyone. |
| `apps/core-api/src/sso/keycloak-admin.service.ts` → `upsertOrgIdentityProvider` | **Deleted.** This is the brokering. |
| `KeycloakAdminService` (the file) | **Deleted.** `upsertOrgIdentityProvider` is its only public method. |
| `Organization.keycloakOrgId` | **Dropped** (migration, contract step). Never read anywhere today. |
| `Organization.ssoConfig` | **Dropped.** Replaced by `tenant_identity_providers` + the secret store. |
| `libs/auth/src/jwt-auth.guard.ts` (Keycloak-only guard) | **Deprecated.** Its single consumer is `apps/gateway/src/whoami.controller.ts`. Repointed at the unified verifier or removed with that controller; it must not remain as a second, divergent verification path (SC-010). |
| `libs/mcp-gateway/src/oauth.ts` DCR proxy → Keycloak | **Declared dead.** Feature 030's gateway is `MCP_GATEWAY_ENABLED=false` and has never been enabled in any environment, so there is no client and no compatibility obligation. Its replacement is feature 042 (Landfall as its own authorization server). This feature marks it, names the successor, and does not build one. |
| `libs/edge-bridge/src/auth.mjs` (CLI, hard-coded Keycloak) | **Rewritten** to Decision 11's flow. |
| `KEYCLOAK_*` configuration | **Survives, becomes optional.** Absent config must degrade to "no personnel branch", not to a boot failure — `dev` has no Keycloak and must run the whole feature. |

---

## Decision 11 — How the CLI and the connector authenticate

**Chosen**: the CLI opens the user's browser at a Landfall web route
(`/cli-auth?callback=http://127.0.0.1:<port>/…`), the web app authenticates the person through
**whichever of the three branches their organization uses**, and posts the resulting Landfall session
back to the CLI's loopback listener. The CLI never speaks OIDC to anyone.

**Why**: it reuses the *entire* branch resolver with zero duplication (FR-056, SC-010), it works
identically for all three org types, and it removes the CLI's hard-coded Keycloak dependency without the
CLI needing to know that per-tenant providers exist. The loopback-listener + browser-handoff machinery
already exists in `libs/edge-bridge/src/auth.mjs`; only its target changes.

**Rejected**: making the CLI a full OAuth client against Landfall-as-authorization-server. That is real
work, it duplicates what feature 042 is already specified to build, and building it twice is exactly the
divergence SC-010 forbids. When 042's authorization server lands, the CLI can move onto it as a clean
follow-up — the loopback flow above is a superset-compatible stepping stone, not a dead end.

**Existing cached CLI credentials** (Keycloak tokens with `iss` recorded in
`~/.config/landfall/credentials.json`) keep working until they expire; on expiry the refresh fails and the
CLI prints an explicit re-authentication instruction rather than failing silently (FR-055, US5 §6).

**The connector (042)**: its `authorize()` delegates to the same shared resolver. This feature exports it;
042 consumes it. Neither implements the other's half.

---

## Decision 12 — Rollout sequencing, so no surface is ever left unauthenticated

Six slices, each independently shippable and independently revertible. Nothing is removed before its
replacement is demonstrated.

| # | Slice | Default | Reversible by |
|---|---|---|---|
| 1 | `user_identities` + issuer-scoped resolution, **behind dual-read** (old column still authoritative). No behaviour change. Closes the `User.id`-as-subject defect. | n/a — pure addition | reverting the read path |
| 2 | Provider configuration + validation + test round trip. Admins can configure and test; **no one's sign-in changes**. | `TENANT_IDP_ENABLED=false` | the flag |
| 3 | Web sign-in through a tenant provider, per-organization opt-in. | flag + per-org `status=active` | the flag, or deactivating the org's provider |
| 4 | CLI + connector delegate to the same resolver. | inherits slice 3 | reverting the CLI target |
| 5 | `ssoRequired` (an organization may switch off passwords for its members). | per-org, off | the org setting; owner break-glass always remains |
| 6 | Remove the Keycloak brokering path, `keycloak_org_id`, `sso_config`; contract `keycloak_sub`. | n/a — removal | a schema revert; nothing depends on the removed code by this point |

Every slice is additive until slice 6, so at no intermediate point is any interface reachable without
authentication (FR-055, SC-008).

---

## Decision 13 — Testing the isolation invariant

The invariant (spec US2, SC-002) is stated as:

> For any two organizations A ≠ B and any subject value `s`: a credential or assertion originating with
> A's configured identity provider MUST NOT yield a principal that can read or write any resource whose
> tenant is B — **including** when A's and B's providers emit the same `sub`, the same `email`, or share
> an issuer URL, and **including** when the database is enforcing no row-level security.

**Enforced in four independent layers** (any one failing must not breach it):

1. **Composite-keyed lookup.** `user_identities` is queried by `(tenantId, provider, subject)`. The
   tenant comes from the sign-in state record, never from the token. A bare-subject lookup does not exist
   in the code and is asserted absent by a lint-style test.
2. **Tenant fixed before the token is trusted.** Decision 7's state record. The callback's path slug is a
   cross-check, not the source.
3. **Session pin.** A tenant-OIDC session carries a mandatory, single-valued `tid`. Every tenant-scoped
   route asserts `tid` equals the route's resolved tenant, fail-closed. This is an **application-layer**
   assertion precisely because RLS is inert on `dev`.
4. **Membership + policy.** Session issuance requires an active membership in that tenant; the existing
   OpenFGA `PoliciesGuard` still runs on every protected route.

Row-level security is layer 5 — real in any environment using the `landfall_app` role, and **inert on
`dev`**, which connects as the bootstrap superuser (`deploy/aws/envs/dev/main.tf`; migration
`0006_app_role`'s own comment says the policies are inert without it). Every isolation test therefore
runs with RLS disabled, so a pass means the application layer alone holds.

**The battery** (`tenant-isolation.integration-spec.ts`), all of which must fail closed:

| # | Case |
|---|---|
| 1 | A and B emit the **identical `sub`** for different people |
| 2 | A and B configured with the **identical issuer URL** |
| 3 | A and B assert the **identical email** |
| 4 | A's `state` replayed against **B's callback** |
| 5 | A's `state` **replayed twice** against A's callback |
| 6 | An expired `state` |
| 7 | A's session presented to **B's resources** (REST, WebSocket, and MCP) |
| 8 | An assertion whose **`aud` names a different client** in the same IdP |
| 9 | An assertion signed by a key from **B's JWKS** but claiming A's issuer |
| 10 | A `sub` equal to an existing Landfall `User.id` (the Decision 3 defect) |
| 11 | A `sub` equal to another org's `keycloak_sub` value |
| 12 | Sign-in for an org whose provider is `draft`/`disabled` |

Cases 1–3 and 9–11 are the ones that would pass under a naive implementation, which is why they are
enumerated rather than left to the implementer's imagination.

---

## Decision 14 — Just-in-time provisioning defaults to off

Default-deny (Principle II). An IdP that authenticates a wide population — a shared corporate directory,
a consumer-federated tenant, a Google Workspace covering contractors — would otherwise silently grant
Landfall membership to everyone in it. When enabled it is bounded by the organization's verified domains
and grants only the organization's configured default role.

**Cost, accepted**: an SSO rollout needs SCIM or invitations to seed membership. That is the correct
default for a product that holds other companies' incident data.

---

## Decision 15 — SCIM

Survives, essentially unchanged, and becomes *more* load-bearing.

SCIM here is already Keycloak-independent: `apps/core-api/src/scim/scim.service.ts` is a hand-rolled
adapter authenticated by a per-organization bearer token (`Organization.scimTokenHash`), writing directly
to `User`/`Membership`/`Role` under `withTenant`. Nothing about it needs Keycloak and nothing about it
changes.

Two additions:

1. **Subject capture.** SCIM's `externalId` — which every major provider populates with the IdP's own
   subject — is recorded as a `provider: 'tenant-oidc'` `UserIdentity` for that organization. A later
   sign-in then matches **deterministically by subject** rather than heuristically by email, which is
   strictly safer than Decision 8's fallback.
2. **Deprovisioning removes the link.** A SCIM `active: false` / `DELETE` ends membership *and* removes
   the identity, so a re-provisioned person cannot silently inherit the old link.

SCIM is also the answer to Decision 1's revocation tradeoff: it is the real-time deprovisioning channel,
and membership is re-checked per request.

---

## Open questions deliberately left to implementation

- Whether `libs/auth/src/jwt-auth.guard.ts` and `apps/gateway/src/whoami.controller.ts` are repointed or
  deleted. Both satisfy SC-010; deletion is cleaner if `whoami` has no consumer, which T060 determines.
- The exact `state` TTL (10 minutes is the starting value; RFC-adjacent practice ranges 5–15).
- Whether the daily domain re-verification runs as a scheduled job in `core-api` or as a separate worker.
  `@nestjs/schedule` in `core-api` is the low-ceremony start; a worker is the answer if it grows.
