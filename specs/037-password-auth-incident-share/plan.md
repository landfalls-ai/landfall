# Implementation Plan: Username/Password Auth + Incident Share

**Branch**: `037-password-auth-incident-share` | **Date**: 2026-07-30 | **Spec**: `specs/037-password-auth-incident-share/spec.md`
**Input**: Feature specification from `/specs/037-password-auth-incident-share/spec.md`

## Summary

Add native email+password registration/login as the default sign-in method (US1/US2), alongside
a self-serve password-reset flow (US5). Repurpose the existing onboarding magic link so it no
longer signs a user into their account generally — instead it becomes an incident-scoped,
single-use invite minted when an incident is created (US3). Add a human-facing "share this
incident" action inside the war room that mints the same kind of incident-scoped link on demand
(US4), redeemable by an existing member (direct entry) or, when the org's existing
`guestJoinEnabled` setting allows it, by a newcomer as a named guest.

Every mechanism here is an extension of a primitive that already exists and is already
event-sourced/tenant-isolated — this feature adds no new class of trust boundary:

- **Session issuance**: `MagicLinkService.signSession()` (HS256, `LANDFALL_SESSION_ISSUER`,
  verified by the existing `SessionAuthGuard`) is generalized into a shared helper both the new
  password login and existing magic-link/edge flows call — no new token format.
- **Native user identity**: `User.keycloakSub = 'native:<uuid>'` is the established marker for
  non-Keycloak accounts (used today by magic-link, SCIM, and invitations). Password accounts use
  the same marker; `User.email` (already unique, `citext`) stays the sole login identifier — no
  new identity namespace (per confirmed clarification: username = email).
- **Incident-scoped, single-use links**: `EdgeShareService`'s mint/redeem/consume pattern (feature
  021) — a short-lived HS256 JWT ticket, single-use enforced by an event-sourced
  `*.ticket.redeemed` timeline entry checked via optimistic-concurrency append — is the direct
  template for both the incident-scoped magic link (US3) and the human share link (US4). Guest
  entry through either is gated by `Organization.guestJoinEnabled` (feature 024), exactly as
  agent-share already is today.
- **Single-use emailed tokens**: the existing `MagicLinkToken` table (email + tokenHash + expiry +
  consumedAt) is the direct template for the new password-reset token.

## Technical Context

**Language/Version**: TypeScript (NestJS 10, Node 20) — matches the rest of `apps/core-api`.
**Primary Dependencies**: `@nestjs/throttler` (already used for magic-link throttling — reused
here for register/login throttling), `jose` (already used for all session/ticket JWTs), Prisma
(already the ORM). New dependency: an adaptive password-hashing library — see Research.
**Storage**: PostgreSQL via Prisma, RLS-enforced per-tenant (existing pattern). New: nullable
`User.passwordHash`, new `PasswordResetToken` table (mirrors `MagicLinkToken`).
**Testing**: Jest unit tests + Testcontainers integration tests (existing `apps/core-api/test/integration` harness, MailHog for email assertions) — matches the pattern already used for magic-link (`onboarding.integration-spec.ts`).
**Target Platform**: Existing deploys — Fly.io / K8s / AWS Path C (035) core-api container; no new deploy target.
**Project Type**: Web application (NestJS backend + React frontend), within the existing monorepo.
**Performance Goals**: No new goals beyond existing auth endpoints (magic-link request/verify already meet interactive latency under normal load).
**Constraints**: Passwords never stored/logged in plaintext (FR-006); throttled register/login (FR-005) consistent with the existing magic-link throttle precedent; no weakening of tenant isolation (FR-015).
**Scale/Scope**: Backend: 2 new/changed controllers (`auth` register+login, `password-reset`), 1 changed controller (`onboarding` magic-link narrowed to incident-scoped), 1 new controller (incident `share`). Frontend: register/login forms replacing magic-link as default, a reset-password flow, a "Share" action in the war room.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS with one recorded decision: password hashing must use a
  proven adaptive-hash library (argon2id or bcrypt), not hand-rolled crypto (`node:crypto` is
  already used in this codebase only for HMAC-style token hashing of *high-entropy random
  tokens*, which is a different threat model than low-entropy user passwords). No existing
  hashing dependency is present in `package.json` today — Research must record the specific
  library evaluated/chosen. Everything else (session format, event sourcing, guest-gating,
  throttling) reuses existing adopted components — no new infra class introduced.
- **II. Security & Multi-Tenant Isolation First** — PASS. Login/register default-deny like every
  other route; generic invalid-credentials response (FR-004) and non-enumerable
  register/reset responses (FR-002/FR-016) prevent account enumeration, matching the existing
  magic-link non-enumeration contract. Incident-scoped links stay bound to one tenant + one
  incident (FR-010), reusing `EdgeShareService`'s existing tenant/incident binding check.
- **III. Built for Scale & Statelessness** — PASS. No new stateful component; sessions remain
  stateless JWTs, tokens live in Postgres (already the shared durable store).
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. Incident-scoped link issuance/
  redemption append timeline events (FR-014), matching `edge.ticket.redeemed`. Password
  register/login/reset are account-level (not incident-timeline) events; they get audit-logged
  via the existing global `AuditInterceptor`, consistent with how magic-link auth is audited today.
- **V. Human-in-the-Loop** — N/A (no state-changing remediation action introduced).
- **VI. Monorepo & Framework Discipline** — PASS. New code lives in `apps/core-api/src/auth/`
  (new NestJS module) and `apps/core-api/src/onboarding/` (narrowed), using Guards/Pipes/
  `@nestjs/throttler` per existing convention; DTOs added to `libs/contracts/src/dto/`.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows spec → plan → tasks →
  implement; acceptance scenarios in spec.md are the test basis.

No violations requiring the Complexity Tracking table.

## Project Structure

### Documentation (this feature)

```text
specs/037-password-auth-incident-share/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
└── tasks.md             # Phase 2 output (/speckit-tasks — not this command)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── auth/                          # NEW module: register + login (US1/US2)
│   ├── auth.module.ts
│   ├── auth.controller.ts         # POST /auth/register, POST /auth/login
│   ├── auth.service.ts            # password hashing/verify, session issuance
│   └── password-reset.controller.ts   # POST /auth/password-reset, POST /auth/password-reset/confirm (US5)
│   └── password-reset.service.ts
├── onboarding/
│   ├── magic-link.controller.ts / .service.ts   # NARROWED: incident-scoped only (US3)
│   └── session-auth.guard.ts      # UNCHANGED — already verifies native + Keycloak sessions
├── incidents/
│   └── incident-share.controller.ts   # NEW: POST /o/:slug/incidents/:id/share (US4)
│   └── incident-share.service.ts      # mint/redeem, modeled on edge-share.service.ts
libs/contracts/src/dto/
├── auth.ts                        # NEW: RegisterSchema, LoginSchema, PasswordResetSchema
└── onboarding.ts                  # CHANGED: MagicLinkRequestSchema gains incidentId
libs/persistence/prisma/
└── schema.prisma                  # User.passwordHash (nullable); new PasswordResetToken model;
                                     # MagicLinkToken gains incidentId (nullable FK, scoped use)
apps/web/src/
├── features/auth/                 # NEW: RegisterForm, LoginForm, ResetPasswordForm
├── features/warroom/
│   └── ShareIncidentDialog.tsx    # NEW, sibling to existing AgentShareDialog.tsx
└── pages/ (routing updates: login becomes the default entry point)
```

**Structure Decision**: Existing NestJS-monorepo-mode layout (`apps/core-api/src/<module>`,
`libs/contracts`, `libs/persistence`, `apps/web/src`) — no new app, no new library package. Two
new backend modules (`auth`, `incident-share`) sit alongside the existing `onboarding` and `edge`
modules they extend.

## Complexity Tracking

*No Constitution Check violations — table not needed.*
