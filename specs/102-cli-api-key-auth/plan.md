# Implementation Plan: CLI/API Key Authentication with IdP-Aware OAuth2

**Branch**: `102-cli-api-key-auth` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/102-cli-api-key-auth/spec.md`

## Summary

Two independent pieces of work, sequenced so the first unblocks everything else:

1. **Regression fix** — `TenantAuthController` (owner of `POST /auth/cli-handoff`, the route the
   CLI's browser-handoff sign-in depends on) is only mounted when `TENANT_IDP_ENABLED=true`. That
   flag defaults off and is off on the live deployment, so `landfall login` 404s for every user,
   confirmed live against `api.landfalls.ai`/`api-dev.landfalls.ai` on 2026-08-11. Fix: split
   `TenantAuthController` so the CLI handoff route is mounted unconditionally alongside
   `OrgSignInController`/`KeycloakAuthController` (already unconditional for the identical reason),
   while its genuinely federation-only routes stay behind the flag.
2. **New capability** — personal, named, revocable API keys (`libs/auth` + a new core-api module +
   a web settings surface), reusing the SHA-256-hash-and-compare pattern `ScimTokenGuard` already
   established, extended to the multi-row-per-user case via a unique hash lookup (mirroring
   `McpAuthorizationCode.codeHash`). For IdP-connected organizations, `landfall login` continues to
   use the (now-fixed) browser-handoff flow — feature 043 already put the right authentication
   behind that page; no new CLI-native OAuth client is built (Clarification Q1).

A third, small, visual-only slice (User Story 5) redesigns the sign-in page using brand assets
`apps/marketing` already has (Beacon, the storm-to-shore GIF, the voyage copy vocabulary).

## Technical Context

**Language/Version**: TypeScript, Node.js (monorepo-wide; matches `apps/core-api`, `apps/web`)
**Primary Dependencies**: NestJS (`@nestjs/common`, `@nestjs/throttler`), Prisma (`@landfall/persistence`), `node:crypto` (key hashing — no new dependency, mirrors `ScimTokenGuard`/`McpAuthorizationCode`), React + `@tanstack/react-query` (web), existing `@landfall/auth` token-verifier
**Storage**: PostgreSQL via Prisma, tenant-scoped with `FORCE ROW LEVEL SECURITY` (new `ApiKey` table, migration TBD-numbered)
**Testing**: `node --test`/Jest unit specs (existing core-api convention), Testcontainers integration spec for the new module, `apps/web` component tests for the settings UI, the existing `mcp-connector.integration-spec.ts`-style full-flow spec for `landfall login` (reused pattern, new file)
**Target Platform**: Linux server (core-api, containerized), browser (web SPA), cross-platform CLI (macOS/Linux, separate public repo)
**Project Type**: Web application (NestJS backend + React frontend) plus a cross-repo CLI dependency
**Performance Goals**: No new perf-sensitive path; API-key verification is a single indexed hash lookup, same cost class as the existing SCIM token check
**Constraints**: Zero new npm dependencies (Principle I — hashing reuses `node:crypto`, already used this way twice in this codebase); zero new feature flag beyond what already exists (the fix removes an *incorrect* flag dependency, it does not add one); the CLI-side change lands in the separate public `landfalls-ai/landfall-cli` repo (050's established cross-repo pattern), not this monorepo
**Scale/Scope**: Per-user cap of 10 active keys (FR-013); no expected volume concern — bounded exactly like every other per-user list in the product

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: PASS. No new infrastructure component. Key hashing reuses
  `node:crypto` exactly as `ScimTokenGuard`/`McpAuthorizationCode`/`McpGrant` already do for
  comparable high-entropy bearer credentials — no new hashing library, no secret-manager
  involvement (an API key is a credential the *user* holds, not a platform secret).
- **II. Security & Multi-Tenant Isolation First**: PASS, and central to this feature. An API key
  is scoped to exactly one `(userId, tenantId)` pair, re-verified as an active membership on every
  use (FR-008) — the same discipline `McpGrant` already applies (086's "re-verified as an active
  membership before a code is minted"). Refusals are uniform regardless of cause (FR-009), avoiding
  the enumeration-oracle failure mode this codebase has repeatedly had to fix elsewhere (043's
  12-case adversarial battery, 045's unknown-slug handling). The regression fix *removes* an
  accidental coupling between an unrelated admin-surface flag and a sign-in path — a net isolation
  improvement, not a new risk.
- **III. Built for Scale & Statelessness**: PASS. API-key verification is a stateless, indexed
  Postgres lookup — no new in-process or session-affine state. The existing 60-second in-process
  credential cache pattern (046) is available if profiling later shows it's warranted; not assumed
  necessary here (a hash lookup is already O(1)).
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. Key creation and revocation are
  security-relevant, state-changing actions and go through the existing `AuditModule` interceptor
  like every other admin/security action in this codebase (FR-012). No incident timeline event is
  needed — API keys are account-level, not incident-scoped, matching how `Session` and
  `UserIdentity` already work.
- **V. Human-in-the-Loop**: N/A — this feature has no remediation/write-to-external-system action;
  key creation and revocation are direct user self-service actions on their own credential, not
  agent-proposed changes.
- **VI. Monorepo & Framework Discipline**: PASS for the monorepo pieces (new NestJS module +
  guard + React settings section, following existing patterns exactly). The CLI-side change is the
  **pre-existing, already-recorded** deviation from spec 050 (the CLI lives in a separate public
  repo for a justified, previously-evaluated reason) — not a new deviation introduced here.
- **VII. Spec-Driven, Test-Backed Delivery**: PASS. This plan follows specify → clarify → plan;
  `tasks.md` next. The regression fix ships with a test that pins `TenantAuthController`'s
  unconditional routes the same way `oauth-clients.store.spec.ts` pinned a prior routing case
  (086) — asserting the specific 404 this feature started from can never recur.
- **Integration documentation gate**: applies (FR-016) — `apps/docs`'s existing `/cli` page
  (`CliReference.tsx`) gains an API-key section; no new nav entry needed since it's an extension of
  an already-listed page, not a new integration surface.

**Result: PASS, zero deviations to record in Complexity Tracking.**

## Project Structure

### Documentation (this feature)

```text
specs/102-cli-api-key-auth/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output
│   └── api-keys.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not this command)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── tenant-idp/
│   ├── tenant-idp.module.ts        # split the controller mount (regression fix)
│   ├── tenant-auth.controller.ts   # split into CliHandoffController (unconditional)
│   │                                #   + the remaining flag-gated federation routes
│   └── tenant-auth.controller.spec.ts
└── api-keys/                       # NEW module
    ├── api-keys.module.ts
    ├── api-keys.controller.ts      # POST/GET/DELETE under /me/api-keys
    ├── api-keys.service.ts         # create/list/revoke, hash-and-compare
    ├── api-key.guard.ts            # mirrors scim-token.guard.ts's shape
    └── *.spec.ts

apps/core-api/test/integration/
└── api-keys.integration-spec.ts    # NEW — Testcontainers, RLS-on

libs/auth/src/
├── token-verifier.ts               # extend Principal.issuer with 'api-key'
└── types.ts                        # (no structural change expected; verified in research.md)

libs/persistence/prisma/
└── schema.prisma                   # NEW model ApiKey (+ migration)

apps/web/src/
├── features/settings/
│   └── ApiKeys.tsx                 # NEW — list/create/revoke, alongside ConnectedAssistants.tsx
│   └── ProfileSettings.tsx         # mounts ApiKeys.tsx
├── features/auth/
│   └── LoginForm.tsx / CliAuthHandoff.tsx / OrgFirstSignIn (redesign, Story 5)
├── api/
│   └── apiKeys.ts                  # NEW client calls
└── (marketing-asset reuse: Beacon + storm-to-shore GIF copied/shared per research.md)

apps/docs/src/pages/
└── CliReference.tsx                # extended with an "Authenticating" / API keys section

specs/102-cli-api-key-auth/         # this feature's own docs (see above)

# Separate public repo (cross-repo, sequenced after the monorepo API ships — 050's pattern):
landfalls-ai/landfall-cli (not in this checkout)
└── src/auth.mjs                    # gains `--api-key`/env-var credential presentation path
```

**Structure Decision**: Standard monorepo web-application layout already in use (`apps/core-api`
NestJS backend, `apps/web` React frontend, `libs/*` shared code) — no new top-level project. The
CLI-side piece is a change to the separate `landfalls-ai/landfall-cli` public repo, exactly as
spec 050 established; it is sequenced as its own task group in `tasks.md`, not built inside this
monorepo.

## Complexity Tracking

*No entries — Constitution Check passed with zero violations.*
