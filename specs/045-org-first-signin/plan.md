# Implementation Plan: Org-First Sign-In

**Branch**: `045-org-first-signin` | **Date**: 2026-08-02 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/045-org-first-signin/spec.md`

## Summary

Feature 043 built `resolveAuthBranch` and called it "THE ONE PLACE the three authentication
branches are chosen". Nothing calls it. This feature adds the caller — and only the caller. The
resolver is not touched (FR-016).

Three things ship:

1. **A pre-auth branch lookup.** `GET /o/:slug/auth/methods` hands a signed-out browser the
   *methods* an organization uses and nothing else — no name, no id, no provider name, no issuer.
   An unknown slug returns byte-identically to a password-branch organization and runs the **same
   two queries**, the second against a value that cannot match, so neither the body nor the clock
   separates them (FR-008/FR-009, SC-011).
2. **The Keycloak browser round trip**, which has never existed. `GET /o/:slug/auth/keycloak/start`
   → Keycloak → `GET /o/:slug/auth/keycloak/callback` → the existing `/auth/sso/complete` landing
   page. It reuses 043's `SignInStateStore` (the isolation anchor), `OidcClientFactory` (the only
   file that touches `openid-client`), and `SessionIssuer`. Keycloak's endpoints are **constructed,
   not discovered** — see research D2.
3. **An org-first web entry point.** A picker (typed slug + a bounded, expiring recall list), then
   exactly the screen the resolver named. Plus the precedence FR-023 sets: a valid session goes
   straight into its organization and never sees the picker.

The load-bearing structural change behind FR-023 is that **a password sign-in that names an
organization now mints an org-pinned session** (`amr: 'pwd'`, `tid`, `sgen`) — the same pin 043
already mints for tenant-OIDC. That is what makes "the session already carries the organization"
true for the branch 95% of people use, and it is what turns FR-025's "switching organization is a
distinct action" into a real, checkable property instead of a UI convention.

**No schema change. No migration.** Every column the resolver needs landed in 043's `0020`.

## Technical Context

**Language/Version**: TypeScript 5.x (NodeNext), Node 20
**Primary Dependencies**: NestJS 10 (`@nestjs/throttler`, Guards, Pipes), `openid-client` v6 (via
043's `OidcClientFactory`), `jose`, `ioredis`, Prisma, React 18, zod
**Storage**: Postgres (read-only here — `organizations`, `tenant_identity_providers`,
`user_identities`, `memberships`); Redis (the 10-minute sign-in state, TTL-bounded); browser
`localStorage` (the recall list, bounded to 5 entries / 90 days)
**Testing**: Jest — `apps/core-api/jest.config.ts` (unit, node) and `apps/web/jest.config.ts`
(unit, node env, `renderToStaticMarkup`, no jsdom)
**Target Platform**: `core-api` on Node behind Caddy; `web` as a static SPA
**Project Type**: web (NestJS API + React SPA) in the existing pnpm+Nx monorepo
**Performance Goals**: the lookup is two indexed point-reads; no network call on the start path
**Constraints**: routes must avoid `/auth/realms|admin|resources|js` (Caddy proxies those four
prefixes to Keycloak); `resolveAuthBranch` is immutable; no Prisma migration
**Scale/Scope**: 3 new API routes + 1 changed route + 1 extended route; ~6 new web modules

## Constitution Check

*GATE: evaluated before Phase 0 and re-evaluated after Phase 1. No violations; no Complexity
Tracking entries.*

| Principle | Assessment |
|---|---|
| **I. Buy/Adopt over build** | Nothing new is built that could be adopted. The OIDC protocol work is `openid-client` (043's adoption, unchanged); the session is `jose`; rate limiting is `@nestjs/throttler`; the state store is Redis. The one hand-built thing is the *policy*, and it was already built — this feature deliberately does not write a second one (FR-002/FR-016). |
| **II. Security & isolation first** | The lookup is unauthenticated by necessity, so it is (a) throttled per-IP, (b) reduced to methods only, (c) constant-shape and constant-work for an unknown slug. The Keycloak round trip's organization is written into server-side state **before** Keycloak is contacted and read back at the callback — no token claim selects a tenant. Password sign-in that names an organization now mints a **pinned** session, narrowing what a stolen session reaches. Every refusal on the sign-in surface reuses 043's single `authenticationRefused()` shape. `returnTo` goes through `safeReturnTo` (FR-018). |
| **III. Scale & statelessness** | No new process state. Sign-in state is Redis with a TTL; the recall list is client-side and authoritative for nothing. |
| **IV. Event-sourced truth & audit** | Keycloak sign-ins and refusals are audited exactly as 043 audits tenant-OIDC ones. A resolver that returns **no** branches is audited as `auth.branch_unavailable` so a lockout is on the record before the operator is called (FR-003/FR-007). |
| **V. Human-in-the-loop** | Nothing state-changing is automated. FR-006's recovery is explicitly a human operator. |
| **VI. Monorepo & NestJS discipline** | Nest controllers + `@Throttle` + `ZodValidationPipe` + the existing `SessionAuthGuard`. Contracts are zod in `libs/contracts`. No new module tree: the new controllers mount on the existing `TenantIdpModule`, unconditionally (research D3). |
| **VII. Spec-driven, test-backed** | SC-002 is asserted against `resolveAuthBranch` itself over 043's own matrix. SC-011 is asserted as byte-identical bodies **and** an identical query trace. SC-008/SC-012 are asserted over the storage payload, not eyeballed. |

### Deviation recorded (not a constitution violation, but it must not be lost)

FR-006 abandons 043's "undisableable, no-operator-intervention" owner break-glass in favour of
operator-assisted recovery. The spec records this in full, including the exact condition under
which it must be revisited (the first customer organization setting `sso_required = true`). This
plan implements the spec's decision and adds the audit trail FR-007 asks for; it does not
re-litigate it.

## Project Structure

### Documentation (this feature)

```text
specs/045-org-first-signin/
├── plan.md              # This file
├── research.md          # Phase 0 — the six decisions this feature actually makes
├── data-model.md        # Phase 1 — no schema change; the three derived/ephemeral entities
├── quickstart.md        # Phase 1 — how to exercise all three branches locally + on dev
├── contracts/
│   └── org-signin.md    # Phase 1 — the four HTTP contracts
└── tasks.md             # Phase 2 (/speckit.tasks)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── tenant-idp/
│   ├── org-signin.controller.ts       # NEW — GET /o/:slug/auth/methods
│   ├── org-signin.service.ts          # NEW — the ONLY caller of resolveAuthBranch in apps/
│   ├── org-signin.service.spec.ts     # NEW — SC-002, SC-003, SC-011
│   ├── keycloak-auth.controller.ts    # NEW — GET /o/:slug/auth/keycloak/{start,callback}
│   ├── keycloak-auth.service.ts       # NEW — the round trip, on 043's state store
│   ├── keycloak-auth.service.spec.ts  # NEW
│   └── tenant-idp.module.ts           # CHANGED — mount the two new controllers unconditionally
├── auth/
│   ├── auth.service.ts                # CHANGED — optional orgSlug ⇒ re-resolve + pinned session
│   ├── auth.controller.ts             # CHANGED — POST /auth/switch-organization
│   └── org-pinned-login.spec.ts       # NEW — SC-010, SC-014
└── onboarding/
    ├── me.service.ts                  # CHANGED (additive) — sessionOrganization from `tid`
    └── me.controller.ts               # CHANGED (additive) — pass the pin through

libs/contracts/src/dto/
├── auth.ts                            # CHANGED — LoginSchema.orgSlug?, SwitchOrganizationSchema
├── onboarding.ts                      # CHANGED — MeProfile.sessionOrganization
└── tenant-idp.ts                      # CHANGED — OrgAuthMethodsView

apps/web/src/
├── api/orgSignin.ts                   # NEW — the typed client for the new routes
├── features/auth/orgRecall.ts         # NEW — pure, storage-only, no import.meta
├── features/auth/orgRecall.test.ts    # NEW — SC-008, SC-012
├── features/auth/OrgPicker.tsx        # NEW — US2/US3 entry screen
├── features/auth/OrgAuthGate.tsx      # NEW — US1: render exactly what the resolver said
├── features/auth/OrgAuthGate.test.tsx # NEW — SC-001, SC-004
├── features/auth/LoginForm.tsx        # CHANGED — optional orgSlug
├── pages/OnboardingFlow.tsx           # CHANGED — session-first destination (FR-023)
├── pages/OrgDashboardPage.tsx         # CHANGED — "Switch organization" uses the new action
└── pages/SsoCompletePage.tsx          # CHANGED — remember the org (name comes later, from /me)
```

**Structure Decision**: no new Nx project and no new Nest module. The two new controllers mount on
`TenantIdpModule` because that module already provides every collaborator they need
(`SignInStateStore`, `OidcClientFactory`, `IdentityResolverService`, `SessionIssuer` via
`OnboardingModule`, `AuditService` via `AuditModule`) — see research D3 for why they are mounted
*outside* that module's `TENANT_IDP_ENABLED` ternary.

## Complexity Tracking

> No constitution violations. Table intentionally empty.
