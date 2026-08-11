# Research: CLI/API Key Authentication with IdP-Aware OAuth2

## R1 — Regression fix: how to un-couple `/auth/cli-handoff` from `TENANT_IDP_ENABLED`

**Decision**: Split `TenantAuthController` into two controllers. A new, small
`CliHandoffController` owns only `POST /auth/cli-handoff` and is mounted **unconditionally** in
`tenant-idp.module.ts`, in the same unconditional block as `OrgSignInController` and
`KeycloakAuthController` — which already carries an in-file comment explaining exactly why
sign-in-adjacent routes must not be gated by the customer-federation flag. The remaining
federation-admin routes (`TenantIdpAdminController`, `DomainClaimController`,
`SsoPolicyController`) keep their existing `enabled` gating unchanged.

**Rationale**: Minimal-diff fix that matches the module's own already-stated design rule instead
of adding a new one. `TenantAuthController` today mixes two unrelated concerns under one flag by
accident (its own header comment describes the intended separation but the controller wiring
doesn't reflect it for this one route) — splitting the controller makes the accident structurally
impossible to repeat, the same "make the class of bug impossible, not just this instance"
discipline features 086 and 040 both used.

**Alternatives considered**:
- *Just flip `TENANT_IDP_ENABLED=true` on live deployments.* Rejected: it would also expose
  `TenantIdpAdminController`/`DomainClaimController`/`SsoPolicyController` — real admin surfaces —
  on every deployment by accident, the opposite of what the flag is for. An infra toggle is not a
  code fix.
- *Move `/auth/cli-handoff` into `SessionAuthGuard`-protected `onboarding` module instead of
  `tenant-idp`.* Rejected: this route mints a NEW credential family from an existing session
  (`TenantAuthService.cliHandoff` logic) and belongs conceptually with the other sign-in-adjacent
  routes already unconditional in this module; moving modules is a larger diff for no functional
  gain.

## R2 — Where API-key verification plugs into the existing auth stack

**Decision**: Extend `libs/auth/src/token-verifier.ts`'s `Principal.issuer` union with a new
member, `'api-key'`, and give the presented credential a **recognizable, non-JWT-shaped prefix**
(`lf_key_<opaque>`) so `SessionAuthGuard` (the ONE guard already used broadly across
authenticated routes) can branch to API-key verification **before** attempting JWT parsing, purely
on the prefix — never on a `try/catch` around a failed JWT decode, which would make key-shaped and
malformed-JWT inputs indistinguishable in logs. This lets an API key authenticate **any** route
`SessionAuthGuard` already protects, not a new bespoke set of endpoints — matching the spec's
intent that a script "presents it as CLI/API credentials" generally, not to one special-purpose
endpoint.

**Rationale**: `Principal`/`AuthMethod` already exist specifically to let the rest of the codebase
stay indifferent to *how* a caller authenticated (`'pwd' | 'tenant_oidc' | 'keycloak'` today) —
this is that same seam, used as designed. A visible, structured prefix on the credential itself
(same idea as Stripe's `sk_live_`/GitHub's `ghp_`) is a widely adopted, zero-cost convention that
also helps secret scanners and accidental-log-leak detection recognize the string as sensitive.

**Alternatives considered**:
- *A separate `ApiKeyGuard` applied per-route, mirroring `ScimTokenGuard`.* Rejected for the
  general case: SCIM has exactly one, well-known consumer (a provisioning system) hitting a small,
  fixed set of routes, so a dedicated guard is proportionate. An API key is meant to stand in for a
  human's own session across arbitrary routes, which is what `SessionAuthGuard` already spans.
- *Detect an API key by attempting JWT verification first and falling back on failure.* Rejected:
  slower (wasted crypto work on the common case), and blurs the log signal between "malformed
  token" and "this is a different, valid credential family" — worse debuggability for no benefit.

## R3 — Storage shape and hash lookup

**Decision**: New `ApiKey` Prisma model, tenant-scoped with `FORCE ROW LEVEL SECURITY` like every
other per-tenant table in this codebase, with a `keyHash` column that is `@unique` — the same
direct-hash-lookup shape `McpAuthorizationCode.codeHash` already uses, so verification is one
indexed `findUnique` by hash, not an N-key scan. The raw secret is generated with
`crypto.randomBytes(32)` (matching `081`'s external-id minting precedent for "never logged,
sufficient entropy, no new dependency") and hashed with `createHash('sha256')` exactly as
`ScimTokenGuard`/`password-reset.service.ts`'s token hashing already do — **not** argon2id, which
this codebase already reserves specifically for low-entropy user-chosen passwords (037's plan
explicitly draws this line: "a different threat model than low-entropy user passwords").

**Rationale**: Reuses two already-proven patterns from this exact codebase rather than choosing a
third. A 256-bit random secret makes a slow, memory-hard hash unnecessary — SHA-256 of a
high-entropy input is not brute-forceable regardless of hash speed, and a fast hash is what allows
the direct-index lookup FR requires.

**Alternatives considered**:
- *A two-part token (`keyId.secret`) so lookup is by id, not by hash.* Rejected as unnecessary
  complexity: `codeHash @unique` already proves a direct-hash-lookup design works at this
  codebase's scale, and a two-part scheme only pays off when the *hash itself* is expensive to
  compute against many candidates — not the case for a single SHA-256 comparison.

## R4 — Rate limiting

**Decision**: `@Throttle({ default: { limit: 20, ttl: 60_000 } })` on the api-keys management
routes (create/list/revoke), matching `org-signin.controller.ts`'s existing throttle for a
comparably-sensitive, comparably-low-frequency authenticated action. API-key-*authenticated*
requests (i.e., ordinary API calls presenting a key) inherit whatever throttle already applies to
the route being called — no separate, key-specific limit, since the credential family must not
change a route's existing rate-limit contract.

**Rationale**: Consistency with an existing, already-reviewed number in the same subsystem beats
inventing a new one without evidence it needs to differ.

## R5 — Sign-in page redesign asset reuse (User Story 5)

**Decision**: Reuse `apps/marketing/src/assets/sprites/beacon-mascot.svg` and
`apps/marketing/src/assets/voyage-storm-to-shore.gif` directly (imported into `apps/web`, or
lifted into a small shared asset location if `apps/web` cannot import across `apps/marketing`'s
build boundary — confirmed during implementation, not assumed here). Punchline text drawn from the
marketing site's own established voyage vocabulary, e.g. a variant of "Every incident is a
voyage." — exact wording is a copy-review detail for `tasks.md`, not fixed in this plan.

**Rationale**: FR-018 requires reuse over invention; these are the only existing assets that match
"storm to shore" + "beacon" in the whole codebase (confirmed by search — no other candidates
exist).

**Alternatives considered**: Commissioning new artwork — rejected outright per FR-018 and Principle
I's build-only-the-differentiator spirit; a login page is not the product's differentiated core.

## R6 — CLI-side change (separate public repo)

**Decision**: The `landfalls-ai/landfall-cli` repo's `src/auth.mjs` gains a new, non-interactive
credential path — a `--api-key <key>` flag and a `LANDFALL_API_KEY` environment variable, checked
**before** attempting the browser-handoff flow, writing the same `credentials.json` shape
(`accessToken`/`expires_at`/`org_slug`) so every other CLI code path that reads cached credentials
needs zero changes. Sequenced as its own task group, following the git-pinned-devDependency /
tagged-release pattern spec 050 already established for monorepo↔CLI-repo coordination.

**Rationale**: Keeps the monorepo API and the public CLI repo's release cadence decoupled exactly
as 050 designed — the API ships and is independently useful (any HTTP client, not only the CLI,
can present an API key) before the CLI repo needs a new tagged release to consume it.

**Alternatives considered**: none seriously — this mirrors the exact mechanism already used for
`landfall connect aws` (081) shipping monorepo-side first, CLI-side second.
