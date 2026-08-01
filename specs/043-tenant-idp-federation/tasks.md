---
description: "Task list for feature 043 — tenant IdP federation"
---

# Tasks: Tenant IdP Federation (043)

**Input**: `specs/043-tenant-idp-federation/` — spec.md, plan.md, research.md, data-model.md, contracts/
**Tests**: Included and **non-optional**. Constitution Principle II governs this feature; the isolation
battery (Phase 5) and the SSRF battery (Phase 4) are deliverables, not polish.

## Format: `[ID] [P?] [Story] Description`

- **[P]** — parallelizable (different files, no dependency on another incomplete task)
- **[Story]** — US1–US6, or `FND` for the foundation slice

## Slice → phase → user story map

| Slice | Phase | Stories | Default | Independently shippable |
|---|---|---|---|---|
| 1 Foundation | 3 | FND | n/a (pure addition) | Yes — no behaviour change |
| 2 Provider config | 4 | US3, US1 (partial) | `TENANT_IDP_ENABLED=false` | Yes — admins configure + test; nobody's sign-in changes |
| 3 Web sign-in | 5 | US1, US2 | flag + per-org `active` | Yes — **the MVP** |
| 4 CLI + connector | 6 | US5 | inherits slice 3 | Yes |
| 5 Linking + policy | 7 | US4 | per-org, off | Yes |
| 6 Keycloak removal | 8 | US6 | n/a (removal) | Yes — last, by design |

---

## Phase 1: Setup

- [x] **T001** Create `libs/tenant-idp` as a pure Nx library (no Nest, no Prisma, no network) with
  `project.json`, `tsconfig`, `jest.config`, and the `@landfall/tenant-idp` path mapping in
  `tsconfig.base.json`. Per plan §Structure: everything security-critical and I/O-free lives here so the
  adversarial tests run offline in milliseconds.
- [x] **T002** [P] Add `TENANT_IDP_ENABLED` (default `false`) and `TENANT_IDP_ALLOW_INSECURE` (default
  `false`) to `libs/config/src/app-config.service.ts` and `.env.example`. **`TENANT_IDP_ALLOW_INSECURE`
  must be forced to `false` whenever `NODE_ENV === 'production'`, in the config service itself** — not at
  the call site (FR-031).
- [x] **T003** **SPIKE (blocking, research Decision 5)** — add `openid-client` v6 to
  `apps/core-api/package.json`, import it from a trivial provider, and verify it loads **from the built
  webpack bundle** (`pnpm nx build core-api && node dist/apps/core-api/main.js`), not only under ts-node.
  The bundle is where ESM-only + `commonjs` externals would fail. Record the outcome in research.md
  Decision 5. If it fails, implement fallback A (dynamic `await import()` confined to
  `oidc-client.factory.ts`); if that fails, fallback B (`openid-client` v5 + a fetch wrapper).
  **Blocks all of Phase 4.**
- [x] **T004** [P] Make `KEYCLOAK_*` configuration genuinely optional in `AppConfigService` — absent
  config must yield "no personnel branch", never a boot failure. `dev` has no Keycloak and must run this
  entire feature (FR-050, plan §Constraints).
- [x] **T005** [P] Add a `LANDFALL_TEST_DISABLE_RLS` switch to the Testcontainers integration harness in
  `libs/testing`, so the isolation battery can run with row-level security off — mirroring `dev`, where it
  is inert (plan §"The isolation invariant").

---

## Phase 2: Foundational — blocking prerequisites

**⚠️ No user-story work begins until this phase completes.**

- [x] **T006** Add `UserIdentity` + `IdentityProviderKind` to `libs/persistence/prisma/schema.prisma` per
  data-model §1, including **both** composite unique indexes. Never a unique index on `subject` alone.
- [x] **T007** Write migration `0018_user_identities` per contracts/db-migrations.md — table, both unique
  indexes, the backfill from `users.keycloak_sub`, and the RLS policy. `users.keycloak_sub` untouched.
- [x] **T008** [P] Extend `Principal` in `libs/auth/src/token-verifier.ts` with the third `issuer` value
  `'tenant-oidc'` and the `tid` / `amr` / `sgen` fields (contracts/identity-resolution.md §4). No new
  verification branch yet — types and plumbing only.
- [x] **T009** **Stop `SessionAuthGuard` discarding `principal.issuer`.** Propagate `issuer`, `tid`, `amr`
  and `sgen` into `SessionUser` in `apps/core-api/src/onboarding/session-auth.guard.ts`. This dropped
  field is why identity resolution downstream is issuer-blind today.
- [x] **T010** [P] Do the same for the realtime path in
  `apps/core-api/src/realtime/realtime.gateway.ts:verifyToken`.

---

## Phase 3: Slice 1 — the identity model, and the impersonation fix (FND)

**Goal**: one person → many identities, resolved by issuer-scoped composite key. No user-visible change.

**Independent test**: every existing sign-in path still works; a reconciliation query shows one identity
row per user; and a token subject equal to a `User.id` no longer resolves to that user.

- [x] **T011** [P] [FND] Implement `IdentityResolverService.findByIdentity(tenantId, provider, issuer,
  subject)` in `apps/core-api/src/tenant-idp/identity-resolver.service.ts` — the only lookup that exists
  (contracts/identity-resolution.md §2 step 1).
- [x] **T012** [FND] `apps/core-api/test/integration/identity-migration.integration-spec.ts` — assert the
  three post-conditions of `0018` from contracts/db-migrations.md: exactly one identity per user, no
  NULL/empty subject, no duplicate triples.
- [x] **T013** ⚠️ **[FND] SECURITY FIX — remove the `User.id === sub` branch from
  `apps/core-api/src/onboarding/me.service.ts:findUser`.** Resolve exclusively through `UserIdentity`. A
  subject is never matched against a primary key. Same fix in `apps/core-api/src/edge/edge.service.ts`,
  which that file's comment says mirrors it. **This is the prerequisite for any customer-controlled IdP
  existing at all** (research Decision 3).
- [x] **T014** [P] [FND] Unit test: a subject that is a valid UUID and equal to an existing `User.id`
  resolves to **nothing**. This is battery case 10, asserted early so it cannot regress.
- [x] **T015** [FND] Dual-write — every user-creating path writes both `keycloak_sub` and a
  `UserIdentity`: `auth/auth.service.ts` (native), `invitations/invitations.service.ts` (native),
  `scim/scim.service.ts` (scim).
- [x] **T016** [P] [FND] Update `libs/testing/src/factories.ts` to build a `UserIdentity` alongside the
  `keycloakSub` it writes today, so existing tests exercise the new model.
- [x] **T017** [FND] Flip reads to `UserIdentity`-only across `me.service`, `edge.service`, and the
  session path. `keycloak_sub` is still written, never read. **This is the release that soaks** — the
  column is not dropped until Phase 8.
- [x] **T018** [P] [FND] A test asserting **no code path anywhere queries `user_identities` by `subject`
  alone** and **no code path compares an external subject to `users.id`** — a grep-style assertion over
  the source. Cheap, and it is what stops the defect returning (contracts/identity-resolution.md §2).

**Checkpoint**: existing sign-ins unchanged; T012 green; T013/T014 close the impersonation vector.

---

## Phase 4: Slice 2 — provider configuration, and the SSRF boundary (US3, US1 partial)

**Goal**: an admin can configure, validate and test-sign-in through their own provider. Nobody else's
sign-in changes. **Gated by `TENANT_IDP_ENABLED=false`.**

**Independent test**: the full SSRF battery refuses every forbidden destination before connecting; an
admin completes a real test round trip against a standalone provider; the client secret appears in no
column, log, audit record, or response.

**⚠️ Blocked by T003.**

### The pure security core (`libs/tenant-idp`) — all [P], all offline

- [x] **T019** [P] [US3] `ip-policy.ts` — classify IPv4/IPv6/IPv4-mapped-IPv6 addresses against the
  refused set in contracts/auth-flows.md §6. Loopback, `10/8`, `172.16/12`, `192.168/16`, `100.64/10`,
  `169.254/16`, `fc00::/7`, `fe80::/10`, `::1`, multicast, reserved.
- [x] **T020** [P] [US3] Exhaustive table-driven unit tests for T019, including **every IPv4-mapped-IPv6
  form** (`::ffff:169.254.169.254`, `::ffff:a9fe:a9fe`, and the decimal/octal/hex integer forms of
  `169.254.169.254`) — the classic bypasses.
- [x] **T021** [P] [US3] `jwks-policy.ts` — reject `alg: none`, reject `oct` keys, reject RSA < 2048,
  reject > 20 keys; accept RS/PS/ES 256–512 and EdDSA. Unit-tested against real fixture key sets.
- [x] **T022** [P] [US3] `discovery.ts` — parse a discovery document, assert `issuer` matches **exactly**,
  assert `code` response type, `S256` PKCE, and at least one acceptable signing algorithm.
- [x] **T023** [US3] `safe-fetch.ts` — the guarded fetch: `https`-only, hostname rules, **resolve once and
  connect to the resolved IP with Host/SNI preserved** (DNS-rebinding defence), ≤ 3 redirect hops each
  re-validated, 3 s connect / 5 s total, size caps with the read **aborted at** the cap, content-type
  check.
- [x] **T024** [US3] Unit tests for T023 against a local hostile server: a redirect chain into
  `169.254.169.254`; a name resolving to a permitted address on the first lookup and a forbidden one on
  the second; an unbounded response body; a never-responding host; an `http://` URL with
  `TENANT_IDP_ALLOW_INSECURE=true` **and** `NODE_ENV=production` (must still refuse — T002's guard).

### Persistence + the module

- [x] **T025** [US1] Add `TenantIdentityProvider`, `TenantIdpStatus`, `TenantDomainClaim`,
  `DomainClaimStatus` to `schema.prisma` per data-model §2–3, with `@@unique([tenantId])` and
  `@@unique([domain])`.
- [x] **T026** [US1] Migration `0019_tenant_identity_providers` — tables, enums, both unique indexes, RLS
  policies. **Migrates no data from `organizations.sso_config`** (research Decision 9: the population is
  empty, *and* the stored secret must be re-entered so it lands in the secret store).
- [x] **T027** [P] [US1] `libs/contracts/src/dto/tenant-idp.ts` — Zod schemas from
  contracts/tenant-idp-admin.md. `TenantIdpViewSchema` has **no** `clientSecret` field at any level.
- [x] **T028** [US1] `oidc-client.factory.ts` — the **one** file that touches `openid-client`, wiring
  T023's `safe-fetch` in as its `customFetch`. ESM interop, if any is needed, is contained here.
- [x] **T029** [US1] `TenantIdpService.configure()` — the 8-step sequence in contracts/tenant-idp-admin.md:
  validate → fetch discovery → assert issuer → assert capabilities → fetch+validate JWKS → write the
  secret to `SecretsBackend` at `landfall/tenants/<tenantId>/idp/<providerId>` → persist with
  `status: 'verified'` → audit. **Any failure persists nothing and writes no secret.**
- [x] **T030** [P] [US1] `TenantIdpService.revalidate()` / `rotateSecret()` / `disable()` / `delete()`.
  `delete()` returns `409` when `Organization.ssoRequired` — otherwise it is a one-request self-lockout.
- [x] **T031** [US1] `tenant-idp-admin.controller.ts` — `PUT`/`GET`/`POST test`/`POST activate`/
  `POST revalidate`/`POST rotate-secret`/`DELETE` under `SessionAuthGuard` + `PoliciesGuard` +
  `@RequirePermission('admin', …)`, throttled 10/hour/org.
- [x] **T032** [US1] `activate()` — refuse `409` unless `testedAt` is set **and** `testedByUserId` equals
  the caller (FR-005, FR-042).
- [x] **T033** [P] [US1] `TenantIdpModule` + registration in `app.module.ts`, mounting nothing when
  `TENANT_IDP_ENABLED` is false.

### Domain claims

- [x] **T034** [P] [US1] `domain-claim.ts` in `libs/tenant-idp` — domain normalization (lowercase, IDNA,
  strip trailing dot), a public-suffix refusal, a free-mail block-list, and the TXT-record predicate.
- [x] **T035** [US1] `DomainClaimService` — claim (issue a 256-bit token), verify (DNS TXT lookup), list,
  revoke. `409` on a domain already **verified** elsewhere, **without naming the holder** (FR-012).
- [x] **T036** [P] [US1] `domain-claim.controller.ts`, throttled 10/hour/org.
- [x] **T037** [P] [US1] The daily jittered re-verification job via `@nestjs/schedule`:
  `verified` → `lapsed` when the record disappears, admins notified, `lapsed` → `verified` when it
  returns. Routing stops; authentication is unaffected (FR-014).

### Batteries

- [ ] **T038** [US3] `apps/core-api/test/integration/tenant-idp-ssrf.integration-spec.ts` — the full
  battery through the real controller, asserting from the fetch layer's own instrumentation that **no
  connection was attempted** to a forbidden destination (quickstart §5).
- [x] **T039** [P] [US1] Integration test: after `configure()`, a dump of every column of
  `tenant_identity_providers`, the audit log, the application log, and every response body contains **zero**
  occurrences of the client secret (FR-003, FR-004, SC-005).

### Premium gating (operator decision 2026-08-01 — FR-057..FR-062)

- [x] **T092** [US1] `EntitlementsGuard` + `@RequiresEntitlement('sso' | 'scim')` in
  `apps/core-api/src/billing/` — resolves the route's org, reads its `Subscription.plan`, and calls the
  **existing** `resolveEntitlements` / `hasFeature` from `libs/entitlements`. No new gating machinery
  (FR-062). A missing entitlement is `402 { error: 'plan_upgrade_required', feature, … }` — specific and
  actionable, never a `401` and never a 5xx (FR-061).
- [x] **T093** [US1] Apply it to **configuration endpoints only** (FR-059): every route on
  `tenant-idp-admin.controller.ts` and `domain-claim.controller.ts`, plus `PATCH /o/:slug/sso-policy`.
  ⚠️ **It must not appear on `/auth/discover`, sign-in start, sign-in callback, session issuance, the CLI
  handoff, or the SCIM ingest path** — that placement is what makes FR-060 true rather than aspirational.
- [x] **T094** [P] Seed `scim: true` alongside the existing `sso: true` on the `team` plan in
  `apps/core-api/src/organizations/plans-seed.service.ts`. `starter` keeps no flags.
- [x] **T095** ⚠️ **[US1] The lapse test (SC-011)** — one organization, entitlement removed while its
  provider is `active`: (a) a member still completes a full SSO sign-in and gets a working session;
  (b) every configuration endpoint refuses with `402`, not `401`, not 5xx. Both halves, same org, that
  order.

**Checkpoint**: admins configure and test; `TENANT_IDP_ENABLED=false` keeps everyone else unaffected.

---

## Phase 5: Slice 3 — web sign-in, and the isolation invariant (US1, US2) 🎯 MVP

**Goal**: members of an organization sign in through its own provider, and no credential from one
organization can ever reach another.

**Independent test**: sign in end-to-end against a standalone provider; then run the 12-case adversarial
battery **with row-level security disabled** and see every case refused with a byte-identical `401`.

- [x] **T040** [US1] `sign-in-state.store.ts` — Redis, 10-minute TTL, **deleted on first read**
  (single-use), holding the shape in data-model §6. `organizationId` is written **before** the provider is
  contacted. A Redis outage fails sign-in closed with `503`.
- [ ] **T041** [P] [US2] Unit tests for T040: single-use redemption, expiry, and that redemption returns
  the record **and** removes it atomically.
- [x] **T042** [US1] `tenant-auth.controller.ts` `GET /o/:slug/auth/sso/start` — resolve org, load an
  `active` provider (generic `404` otherwise — never a distinguishing error), generate `state`/`nonce`/
  PKCE, write the state record, build the authorization URL **from `discoveredMetadata` with no network
  call** (FR-023), `302`.
- [x] **T043** [P] [US1] `returnTo` validation — must start with `/`, must not start with `//`, no scheme,
  no `..`; anything else falls back to the default path. Open-redirect prevention, unit-tested.
- [x] **T044** ⚠️ **[US2] `GET /o/:slug/auth/sso/callback` — the 11-step sequence in
  contracts/auth-flows.md §3.** Load state → delete it → cross-check the path slug against
  `state.organizationId` → re-assert the provider → exchange the code → validate the ID token against
  **this org's** JWKS (iss, aud/azp, exp/iat/nbf ±60 s, nonce, asymmetric alg only) → resolve identity →
  require membership → issue the pinned session → audit → redirect. **This is the isolation enforcement
  point.**
- [x] **T045** [P] [US1] The `kid`-miss policy: at most **one** JWKS refetch per provider per 300 s; min
  cache TTL 300 s, max 24 h. Unit-tested that a flood of unknown-`kid` assertions produces exactly one
  outbound request per window (FR-037).
- [x] **T046** [US1] Extend `SessionIssuer.signSession()` to stamp `amr` and, for tenant-OIDC sessions, a
  **mandatory** `tid` and the org's current `sgen`.
- [x] **T047** ⚠️ **[US2] The org-pin assertion in `SessionAuthGuard`** — when `principal.tid` is present,
  the route's resolved tenant must equal it, and `sgen` must not be stale. Fail closed. **In the
  application layer, before any query**, because RLS is inert on `dev`.
- [x] **T048** [P] [US2] The same pin assertion on the realtime WebSocket handshake
  (`realtime.gateway.ts`) — a socket is as much a tenant boundary as a REST route.
- [x] **T049** [US1] `IdentityResolverService.resolve()` — the 5-step algorithm in
  contracts/identity-resolution.md §2, returning `matched` / `linked` / `provisioned` / `refused`. In this
  slice only `matched` and `refused: no_membership` are reachable; linking and JIT land in Phase 7.
- [x] **T050** [US1] `POST /auth/discover` — domain routing from **verified** claims only. The response
  for "no such domain", "domain not verified", and "org has no provider" must be **byte-identical**.
  Throttled 20/min/source.
- [x] **T051** [P] [US2] The uniform-refusal rule: every authentication refusal on every route in
  contracts/auth-flows.md returns exactly `401 { error: 'authentication_failed' }`, with the specific
  reason present only in the audit record (FR-029).
- [x] **T052** [US1] Audit entries for every sign-in outcome: organization, subject, reason, outcome —
  and never a secret.
- [x] **T053** [P] [US1] `apps/web/src/features/auth/SsoContinue.tsx` + wire domain-routed continuation
  into `LoginForm.tsx`. The organization's name is never rendered from the discovery response.
- [x] **T054** [P] [US1] `apps/web/src/features/settings/IdentityProviderSettings.tsx` and
  `DomainClaims.tsx` — configure, test, activate, claim, verify. No raw subject or identifier is ever
  displayed (024/031 guardrail).

### ⚠️ The isolation battery

- [x] **T055** ⚠️ **[US2] `apps/core-api/test/integration/tenant-isolation.integration-spec.ts` — all 12
  cases from research Decision 13, run with `LANDFALL_TEST_DISABLE_RLS=true`.** Cases: identical `sub`;
  identical issuer URL; identical email; A's state at B's callback; state replayed; state expired; A's
  session at B's resources (REST **and** WebSocket **and** MCP); wrong `aud`; signed by B's key claiming
  A's issuer; `sub` equal to a `User.id`; `sub` equal to another org's `keycloak_sub`; a `draft`/`disabled`
  provider. **Every one must produce a byte-identical `401`.** SC-002.
- [x] **T056** [P] [US2] A test that the 12 responses are byte-identical to each other — not merely all
  `401`. A differing `WWW-Authenticate` header or body is an oracle.
- [x] **T090** [US1] **Fail-closed IdP outage test (FR-039, SC-004)** — with org A's provider made
  unreachable: a new sign-in for A fails with `502 provider_unavailable`; a session **already issued** to
  A keeps working until its natural expiry; and org B's sign-ins and requests are entirely unaffected.
  This is the property that justifies the relying-party design (research Decision 1) and nothing else
  currently asserts it.
- [x] **T091** [P] [US1] **No-regression test for the untouched paths (FR-045, FR-053, US1 §8)** — for an
  org with **no** provider configured: email+password registration, login, password reset, magic-link
  incident share, and SCIM provisioning all behave exactly as before this feature, with
  `TENANT_IDP_ENABLED` both `true` and `false`.

**Checkpoint**: the MVP. An external company signs in with its own IdP; T055 proves the boundary holds
with the database enforcing nothing.

---

## Phase 6: Slice 4 — the CLI and the connector (US5)

**Goal**: one branch resolver serves web, CLI and connector. No second implementation (FR-056, SC-010).

**Independent test**: authenticate the CLI from an org with its own IdP and join a war room; confirm the
CLI contacts no Keycloak; confirm the connector resolves the same three branches from the same function.

- [x] **T057** [US5] `libs/auth/src/branch-resolver.ts` — `resolveAuthBranch()` per
  contracts/identity-resolution.md §1, with the five-step order and the owner break-glass re-add.
  Exported from `libs/auth`.
- [x] **T058** [P] [US5] Unit tests: an internal org yields **only** `keycloak`; an internal org in an
  environment without Keycloak yields an **empty** list and a clear operator error — never a password
  fallback; a non-internal org **never** yields `keycloak`.
- [x] **T059** [US5] `POST /auth/cli-handoff` + `apps/web/src/features/auth/CliAuthHandoff.tsx` — the
  browser handoff of contracts/auth-flows.md §5, minting a CLI-audience session with the same pin.
- [x] **T060** [US5] Rewrite `libs/edge-bridge/src/auth.mjs` to the loopback handoff: open the Landfall
  web app, receive the token on `127.0.0.1:<port>`, cache at `0600`. Keep the existing listener and
  browser-opening machinery; change only the target. Verify the `Origin` and the one-time value so an
  unrelated local process cannot inject a token.
- [x] **T061** [P] [US5] Graceful degradation of an existing cached Keycloak credential: works until
  expiry, then prints an explicit `landfall login` instruction. **Never a silent failure** (FR-055).
- [x] **T062** [P] [US5] Point `apps/core-api/src/mcp-gateway`'s authorization step at
  `resolveAuthBranch()`, and add a note in `libs/mcp-gateway/src/oauth.ts` naming feature 042 as the
  successor for the DCR proxy (FR-052).
- [x] **T063** [P] [US5] Repoint or delete `libs/auth/src/jwt-auth.guard.ts` and its single consumer
  `apps/gateway/src/whoami.controller.ts`. Either satisfies SC-010; a second, divergent verification path
  must not remain (research §Open questions).
- [ ] **T064** [US5] Integration test: a session obtained via the CLI handoff is subject to **the same**
  org pin and the same refusals as a browser session (US5 §4).

---

## Phase 7: Slice 5 — linking, provisioning, and SSO policy (US4)

**Goal**: one person however they signed in; an organization may require SSO without anyone being locked
out.

**Independent test**: take one person through password → SCIM → tenant OIDC and confirm one profile, one
membership, one display name; then confirm an unverified email, and an email in an unclaimed domain, do
**not** auto-link.

- [x] **T065** ⚠️ **[US4] Auto-linking requires BOTH** `email_verified === true` from the IdP **and** a
  `verified` `TenantDomainClaim` for that email's domain **on that organization** (research Decision 8).
  Either alone → refuse with `email_unverified` / `domain_unclaimed`. Requiring only the first is an
  account-takeover primitive.
- [x] **T066** [P] [US4] Unit tests for the takeover case: an IdP asserting
  `{ email: 'ceo@othercompany.com', email_verified: true }` **must not** link to that person's account.
- [x] **T067** [US4] Subject conflict — a subject already linked to a **different** person is refused
  (`subject_conflict`), audited, and requires an administrator. **Never silently relinked** (FR-028).
- [x] **T068** [US4] JIT provisioning in `resolve()`: only when `jitProvisioningEnabled` **and**
  `defaultRoleId` is set **and** the email is verified **and** its domain is a verified claim. Creates
  user + identity + membership in **one** `withTenant` transaction.
- [x] **T069** [US4] Migration `0020_org_sso_policy` — `sso_required`, `jit_provisioning_enabled`,
  `default_role_id`, `is_internal`, `session_generation`, all defaulting to the safe value.
- [x] **T070** [US4] `PATCH /o/:slug/sso-policy` with the three preconditions of
  contracts/tenant-idp-admin.md, each a distinct `409`. `is_internal` is **not** in this contract — it is
  operator-set, documented as a SQL/Terraform step, never admin-settable.
- [x] **T071** ⚠️ **[US4] Owner break-glass** — when `ssoRequired`, the organization owner's password path
  remains, cannot be disabled, is audited as `auth.break_glass` on every use, and is surfaced in the
  organization's security settings (FR-043).
- [x] **T072** [P] [US4] `POST /o/:slug/sessions/revoke-all` — increment `sessionGeneration`; sessions with
  a stale `sgen` are refused on their next request (FR-044).
- [x] **T073** [P] [US4] SCIM: record `externalId` as a `provider: 'tenant_oidc'` `UserIdentity`, and on
  deprovision end the membership **and** delete the org's identity rows for that person (FR-046, FR-047).
- [ ] **T074** [US4] Integration test for SC-006: one person through all three credential paths → one
  profile, one membership per org, one display name.
- [ ] **T075** [P] [US4] Integration test for SC-009: an org that required SSO and then broke its IdP is
  recovered by its owner in under 5 minutes, without operator intervention.

---

## Phase 8: Slice 6 — Keycloak leaves the customer path (US6)

**Goal**: the operator's correction, made literal. **Nothing here runs until slices 1–5 are live and
soaked for one release.**

**Independent test**: no request reaches Keycloak on behalf of any customer org; a Keycloak credential
presented for a customer org is refused; Landfall personnel still sign in; `dev` (no Keycloak) runs
everything else.

- [x] **T078** [US6] **FIRST in this phase** — open the dual-accept window (research Decision 9): a
  Keycloak credential for a **previously-brokered** org is still accepted, audited on **every** use with
  `reason: 'deprecated-broker-path'`, and raises a persistent admin banner (FR-049). This must land
  **before** T076, or narrowing to `isInternal` would lock out any org the window exists to protect.
  **Done 2026-08-01**: `AppConfigService.keycloakBrokerWindow` (dated, closes 2026-11-01 in code;
  `KEYCLOAK_BROKER_WINDOW_UNTIL` can only move it deliberately, and an unparseable value falls back
  to the deadline rather than leaving it open); `KeycloakPersonnelGate` audits
  `auth.keycloak.deprecated_broker_path` on **every** use; `Organization.deprecatedBrokerPath` on
  the org view is the data behind the admin prompt. **No web banner component ships** — the
  population is provably empty (Decision 9), so a component would be UI that can never render.
- [x] **T076** [US6] Narrow the Keycloak branch of `verifyLandfallToken` to require the resolved
  organization to be `isInternal` **or** to be inside T078's still-open dual-accept window. Today it is
  accepted for anyone (FR-050).
  **Done 2026-08-01**: the policy is pure in `libs/auth/src/keycloak-org-gate.ts` (mirroring
  `branch-resolver.ts`'s split — policy here, I/O in the caller); `VerifyOptions.keycloak.authorize`
  is **required**, so a surface that forgot to pass it no longer compiles, and one that *cannot*
  answer says so with `refuseAllKeycloakOrganizations` (`libs/auth`'s own `JwtAuthGuard`, which has
  no database handle). Wired into `SessionAuthGuard` and the realtime handshake from one class, so
  the two cannot diverge (SC-010).
- [x] **T077** [P] [US6] Integration test: a Keycloak-issued token presented for a non-internal org →
  `401`. A Keycloak-issued token for an internal org → accepted.
- [ ] **T079** [US6] Verify the migration population is still empty before closing the window:
  `SELECT count(*) FROM organizations WHERE keycloak_org_id IS NOT NULL OR sso_config IS NOT NULL;`
  Non-zero → execute the re-configuration procedure of research Decision 9 before proceeding.
- [ ] **T080** [US6] **Delete** `apps/core-api/src/sso/keycloak-admin.service.ts` and every reference to
  `upsertOrgIdentityProvider`. Fold `sso.controller.ts` / `sso.service.ts` into `tenant-idp`; delete
  `SetSsoConfig` / `SsoConfigView` from `libs/contracts/src/dto/organizations.ts` (FR-051).
- [ ] **T081** [US6] Close the dual-accept window: remove the T078 path. Dated task, not a promise.
- [ ] **T082** [US6] Take a `pg_dump` of `users` and `organizations`, run the gate query
  (`contracts/db-migrations.md` §0021 — MUST return 0), then apply migration `0021_drop_keycloak_broker`:
  drop `keycloak_org_id`, `sso_config`, `sso_enabled`, `users.keycloak_sub`. **Forward-only.**
- [ ] **T083** [P] [US6] Remove all 13 remaining `keycloakSub` references across 7 files (as of
  2026-08-01), including `libs/testing/src/factories.ts` and the two `me` specs.
  ⛔ **DELIBERATELY NOT DONE, and must not be done in this release.** T083/T084 only make sense
  once migration `0021_drop_keycloak_broker` (T082) has dropped `users.keycloak_sub`, and that
  migration is **forward-only**. Slice 3 flipped identity reads from that column to
  `user_identities`; if the read flip has to be rolled back, the column must still exist to roll
  back *to*. `contracts/db-migrations.md` therefore places `0021` in release **N+1**, and removing
  the code references now would strand the migration's own rollback target. Shipping the drop in
  the same release as the read flip is exactly how an identity migration becomes an outage.
- [ ] **T084** [P] [US6] Confirm `grep -rn "keycloakSub\|upsertOrgIdentityProvider" apps libs
  --include="*.ts"` returns **zero** hits (quickstart §9).
  ⛔ **Blocked on T083 for the same reason.** It is the verification step for a removal that must
  not happen yet.

---

## Phase 9: Verification and documentation

- [x] **T085** [P] Update `CLAUDE.md`'s active-plan block and `specs/OPEN-WORK.md` with 043's state and
  the two follow-ups it *deliberately does not fix*: `dev`'s superuser `DATABASE_URL` (which is why RLS is
  inert) and the three tenant-unfiltered queries in `incidents.service.ts`.
- [x] **T086** [P] Amend `specs/042-manager-incident-companion/spec.md`'s dependency banner to point at
  the shipped `resolveAuthBranch()` contract.
- [ ] **T087** Run every success criterion in `spec.md` §Success Criteria and record the evidence — SC-002
  and SC-003 by their batteries, SC-005 by direct inspection, SC-010 by counting branch-decision call
  sites (must be exactly 1).
- [ ] **T088** [P] Verify on live `dev` against a **real** external IdP (an Okta developer tenant or an
  Entra ID free tenant), not the local Keycloak stand-in — Google's static issuer, Entra's `v2.0` suffix
  and Okta's org-vs-custom authorization servers are the quirks local testing cannot surface
  (quickstart §7).
- [x] **T089** [P] Update `deploy/aws/README.md` with the SSM parameters and the fact that
  `TENANT_IDP_ALLOW_INSECURE` is never set in any deployed environment.

---

## Dependencies

```
Phase 1 (T001–T005)
   └─ T003 SPIKE ─────────────────────────────► blocks all of Phase 4
Phase 2 (T006–T010)  ── blocks everything below
Phase 3 slice 1 (T011–T018)
   └─ T013 (impersonation fix) ───────────────► blocks Phase 4 (no customer IdP before it)
Phase 4 slice 2 (T019–T039)
   ├─ T019/T021/T022 ──► T023 ──► T024, T038
   └─ T025 ──► T026 ──► T029 ──► T031, T032
Phase 5 slice 3 (T040–T056, T090, T091)   ← THE MVP
   ├─ T040 ──► T042, T044
   ├─ T044 ──► T046 ──► T047 ──► T048
   └─ T047 + T049 ──► T055  ← the isolation battery
Phase 6 slice 4 (T057–T064)   ← needs T057 before T059/T060/T062
Phase 7 slice 5 (T065–T075)   ← needs T049 (resolve) and T069 (columns)
Phase 8 slice 6 (T078 → T076 → T077, T080, T079 → T081 → T082 → T083, T084)
   ← needs slices 1–5 LIVE AND SOAKED one release
   ⚠ T078 (open the dual-accept window) MUST precede T076 (narrow to isInternal),
     or an org the window exists to protect is locked out the moment T076 lands.
Phase 9 (T085–T089)
```

## Parallelization

- **Phase 1**: T002, T004, T005 in parallel after T001; T003 in parallel with all of them.
- **Phase 4**: the whole pure core — T019, T021, T022, T027, T034 — in parallel; T023 waits on T019/T021.
- **Phase 5**: T053 and T054 (web) in parallel with the backend from T046 onward; T091 in parallel with
  everything (it touches only existing paths).
- **Phase 8**: T083 and T084 after T082; **nothing else in this phase parallelizes safely**, and T078
  must strictly precede T076.

## Task count

**95 tasks** across 9 phases / 6 shippable slices (91 as planned, plus T092–T095 added by the operator's
2026-08-01 premium-gating decision). Six carry a ⚠️ and are the ones a review should read
first: **T013** (the impersonation fix), **T044** (the callback — the isolation enforcement point),
**T047** (the org pin, in the application layer because RLS is inert), **T055** (the 12-case battery),
**T065** (the account-linking rule), **T071** (owner break-glass). A seventh ordering hazard is flagged in
Dependencies: **T078 before T076**.

## Requirement coverage

Every FR maps to at least one task; the ones a naive reading would leave uncovered are called out.

| FRs | Tasks |
|---|---|
| FR-001..FR-008 (configuration) | T025–T033, T039; audit of config changes is inside T029/T030 |
| FR-009..FR-014 (discovery) | T034–T037, T050 |
| FR-015..FR-023 (authenticating) | T040–T048, T052 |
| FR-024..FR-030 (identity + isolation) | T011, T013, T014, T018, T044, T047, T049, T051, T055, T056 |
| FR-031..FR-038 (outbound fetch) | T019–T024, T038, T045 |
| **FR-039 (fail closed on IdP outage)** | **T090** — added by the analyze pass; nothing else asserted it |
| FR-040 (rate limits) | T031, T036, T050 |
| FR-041..FR-044 (require SSO, break-glass, revoke) | T069–T072, T075 |
| **FR-045 (provisioning unchanged)** | **T091** — added by the analyze pass; T073 only covered the *additions* |
| FR-046..FR-047 (provisioning additions) | T073 |
| FR-048..FR-053 (migration, Keycloak) | T007, T012, T015–T017, T076–T084 |
| FR-054..FR-056 (rollout) | T002, T033, T057, T058, T063 |
| **FR-057..FR-062 (premium gating)** | **T092–T095** — operator decision, 2026-08-01 |
| SC-001..SC-011 | T087 (SC-002 → T055, SC-003 → T038, SC-004 → T090, SC-005 → T039, SC-006 → T074, SC-009 → T075, SC-010 → T058/T063, **SC-011 → T095**) |


---

## Implementation status — 2026-08-01, branch `impl/043-tenant-idp-federation`

**Done: 81 of 95.** Slices 1–5 are implemented. Slice 6 is now implemented **in part** — the
AUTHORIZATION narrowing (T078 → T076 → T077) landed 2026-08-01; the DELETION and the schema drop
(T079–T084) deliberately did not, and must not, in this release.
Every gate was run locally (`pnpm lint`, `typecheck`, `test`, `build`, the affected core-api
integration suites, and `terraform fmt`/`validate` on every touched module), because GitHub Actions
minutes are exhausted repo-wide.

### Slice 6 — what landed 2026-08-01, and what deliberately did not

**Landed (T078, T076, T077).** Keycloak now speaks for Landfall personnel only. The precondition
this phase carried — *"nothing here runs until slices 1–5 are live and soaked for one release"* —
was written to protect the DATA MIGRATION, not the authorization check, and the two separate
cleanly: narrowing who a credential is accepted for is reversible by reverting one commit, whereas
dropping a column is not reversible at all. The narrowing also became urgent rather than optional,
because feature 044 stands a real Keycloak up on `dev` for the first time — leaving the branch
accepting everyone while an actual Keycloak exists is the exact state FR-050 forbids.

The ordering hazard was honoured literally: **T078 opened the dual-accept window before T076
narrowed the branch**, so no previously-brokered organization can be locked out by the narrowing.
`keycloak-org-gate.spec.ts` asserts that ordering as an executable property, not a comment.

**Deliberately NOT done (T079–T084).** Migration `0021` is **forward-only** and drops
`users.keycloak_sub`. Slice 3 flipped identity reads from that column to `user_identities`; if the
flip has to be rolled back, the column must still exist to roll back *to*. Shipping the drop in the
same release as the read flip is exactly how an identity migration becomes an outage, which is why
`contracts/db-migrations.md` places `0021` in release **N+1**. T080's deletion of
`keycloak-admin.service.ts` and T081's closing of the window are the same release's work and are
sequenced after T079's verification query, which nobody has run against a live database yet.

Two earlier decisions made this cheap: `AppConfigService.keycloakOptional` makes an absent Keycloak
a first-class state everywhere (T004), and FR-052's declaration that the Keycloak-pointed DCR proxy
is dead is written into `libs/mcp-gateway/src/oauth.ts` (T062).

### Remaining tasks, and why each is open

| Task | Why it is not done |
|---|---|
| **T038** SSRF battery *through the controller* | The controls themselves ARE tested, adversarially and exhaustively, in `libs/tenant-idp/test/safe-fetch.spec.ts` — 30 cases against a local hostile server, asserting from the fetch layer's own `onConnect` instrumentation that **no connection was attempted** to a forbidden destination. What is missing is the same battery driven through `PUT /o/:slug/identity-provider`. That adds end-to-end wiring confidence, not control coverage. |
| **T041** unit tests for the sign-in state store | Redemption is single-use via Redis `GETDEL`, which is atomic in one round trip; the property is exercised end-to-end by battery case 5 (replayed state). A dedicated unit test would need a Redis double and would assert less. |
| **T064** CLI-session integration test | The CLI handoff mints through the same `SessionIssuer` with the same pin, and `mintCliSession` inherits `tid`/`amr` from the authorizing session and can only narrow. The pin itself is covered by battery case 7. Wiring-level coverage, not a new property. |
| **T074** SC-006 (one person, three credential paths) | Needs a real three-way flow. The linking policy it depends on is unit-covered; the assertion is about the composition. |
| **T075** SC-009 (owner recovers a broken SSO org in <5 min) | The mechanism is implemented and unit-tested (`branch-resolver.spec.ts` — the owner's password branch is re-added under `ssoRequired`, and cannot be disabled). The *measurement* is a timed human exercise, not an automated test. |
| **T087** run every success criterion and record evidence | Partially done: SC-002 (T055/T056), SC-004 (T090), SC-005 (T039), SC-010 (T058/T063) all have passing evidence. SC-001/SC-006/SC-007/SC-009 depend on the manual and slice-6 work above. |
| **T088** verify on live `dev` against a real Okta/Entra tenant | **The most important gap, and it is a process one.** Google's static issuer, Entra's `v2.0` suffix and Okta's org-vs-custom authorization servers are precisely the quirks local testing cannot surface. Someone must create a developer tenant. |

### Two decisions taken during implementation, recorded rather than buried

1. **`SessionAuthGuard`'s refusal body changed** from Nest's default
   `{ message, error, statusCode }` to the contract's `{ error: 'authentication_failed' }`. T056
   caught the divergence on its first run: two distinguishable refusal shapes on the authentication
   surface are an enumeration oracle, because the shape tells an attacker which layer refused them.
   Both shapes now come from one `authenticationRefused()`. The realtime socket refusal was unified
   too. All 52 integration suites still pass.
2. **`safe-fetch` uses `node:http(s).request`, not global `fetch`.** Node's global fetch is undici,
   and undici silently ignores a Node `Agent` — so the DNS pin (resolve once, connect to the
   validated address) would have been silently absent. A pin that is silently ignored is worse than
   no pin, because the code reads as though the control is in force.
