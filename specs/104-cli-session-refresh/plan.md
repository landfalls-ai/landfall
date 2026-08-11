# Implementation Plan: CLI Session Token Refresh (Seamless, OAuth2-Style)

**Branch**: `104-cli-session-refresh` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/104-cli-session-refresh/spec.md`

## Summary

Give the CLI's browser-handoff session a refresh token, reusing the exact rotate-on-use +
reuse-detection design `McpGrant`/`McpTokenService` already implement for the MCP gateway (feature
042) rather than inventing a second refresh mechanism in the same codebase. `POST
/auth/cli-handoff` mints one alongside the existing access token; a new `POST /auth/cli-refresh`
exchanges it for a fresh pair, unauthenticated by session (the refresh token is its own proof,
exactly like an OAuth2 token endpoint). A new `CliRefreshChain` table holds the state — current
hash, prior hash for reuse detection, org pin, `amr`, validity window — mirroring `McpGrant`'s
shape closely enough that a reader of one recognizes the other immediately.

## Technical Context

**Language/Version**: TypeScript, Node.js (matches `apps/core-api`)
**Primary Dependencies**: NestJS, Prisma (`@landfall/persistence`), `jose` (JWT signing, already used by `SessionIssuer`), `node:crypto` (opaque token generation/hashing — no new dependency, mirrors `McpTokenService`)
**Storage**: PostgreSQL via Prisma, tenant-scoped-when-pinned with `FORCE ROW LEVEL SECURITY` (new `CliRefreshChain` table)
**Testing**: Jest unit specs (existing convention), a new Testcontainers integration spec for the refresh endpoint's full lifecycle (mint → refresh → rotate → replay-detection → org-revocation)
**Target Platform**: Linux server (core-api); the CLI-side silent-refresh trigger is a separate public repo (`landfalls-ai/landfall-cli`), out of this monorepo's build
**Project Type**: Web application backend addition (NestJS) — no frontend change (this credential is CLI-only, never touched by the browser UI beyond the one handoff page already built in feature 103)
**Performance Goals**: No new perf-sensitive path; refresh is a single indexed hash lookup plus one conditional update, same cost class as `McpTokenService.resolveRefreshToken`
**Constraints**: Zero new npm dependencies; access-token TTL unchanged (1 hour, `SessionIssuer`'s existing shared constant); refresh token TTL reuses `McpGrant`'s already-proven default (30 days, `MCP_REFRESH_TOKEN_TTL`'s own default of `2_592_000` seconds) rather than inventing a new number
**Scale/Scope**: One row per `landfall login`, rotated in place — no unbounded growth (mirrors `McpGrant`, which has run this way since feature 042 with no cleanup job needed because there's nothing to clean up)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: PASS. No new infrastructure component. The refresh mechanism reuses
  `node:crypto` for hashing (already used this way twice: `ScimTokenGuard`, `McpTokenService`) and
  the exact rotate/reuse-detect design `McpGrant` already proved out — this is the textbook case of
  "adopt the pattern already proven in this codebase" rather than researching a third-party
  refresh-token library, which would be solving an already-solved problem.
- **II. Security & Multi-Tenant Isolation First**: PASS, central to the design. FR-004's reuse
  detection is the OAuth2 public-client security model, not a shortcut. FR-006's org-wide
  revocation re-check closes the exact gap that would otherwise make "revoke all sessions" a lie
  the moment silent refresh exists. The refresh token is opaque and hashed at rest (FR-002) — a
  database read can never reconstruct a usable credential.
- **III. Built for Scale & Statelessness**: PASS. The refresh chain row is the only new state, and
  it is exactly one row per login, rotated in place — no accumulation, no cleanup job, stateless
  server logic identical to `McpTokenService`'s.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. FR-009 requires every mint/refresh/
  revocation to hit the existing audit trail (`AuditService`), the same discipline
  `TenantAuthService.mintCliSession` already applies to the initial handoff. No incident timeline
  event — this is account-level credential lifecycle, not incident-scoped, matching how `Session`/
  `UserIdentity`/`ApiKey` already sit outside the timeline.
- **V. Human-in-the-Loop**: N/A — no remediation/write-to-external-system action; refresh is a
  credential-continuity mechanism, not an agent-proposed change.
- **VI. Monorepo & Framework Discipline**: PASS for the monorepo piece (new NestJS
  controller/service/Prisma model, following `mcp-token.service.ts`'s exact shape). The CLI-side
  silent-refresh trigger is the **pre-existing, already-recorded** deviation from spec 050 (CLI
  lives in a separate public repo) — not a new deviation, and FR-010 explicitly scopes it as a
  cross-repo follow-up, mirroring feature 103's T041.
- **VII. Spec-Driven, Test-Backed Delivery**: PASS. specify → plan → tasks, in order. SC-002/SC-003
  are test-shaped and get dedicated integration coverage; SC-005 pins the entire existing
  `cli-handoff`/`tenant-idp`/`mcp-connector` suite as a hard regression gate, exactly as feature
  103 did for its own handoff work.
- **Integration documentation gate**: N/A in the constitution's sense (no new externally-facing
  integration/telemetry source/auth provider) — this is an internal credential-lifecycle
  improvement to an existing integration point. The CLI-facing behavior change (silent refresh,
  no visible re-login) is documentable in `apps/docs`'s existing `/cli` "Authenticating" section
  (feature 103) as a follow-up note once the CLI repo actually ships FR-010 — tracked, not blocking
  this monorepo feature the same way FR-016 in feature 103 didn't block on the CLI repo either.

**Result: PASS, zero deviations to record in Complexity Tracking.**

## Project Structure

### Documentation (this feature)

```text
specs/104-cli-session-refresh/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/            # Phase 1 output
│   └── cli-refresh.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not this command)
```

### Source Code (repository root)

```text
apps/core-api/src/tenant-idp/
├── cli-handoff.controller.ts       # extended: mint a refresh token alongside the access token
├── cli-refresh.controller.ts       # NEW — POST /auth/cli-refresh, unauthenticated by session
├── cli-refresh.service.ts          # NEW — mint/resolve/rotate/revoke, mirrors mcp-token.service.ts
├── cli-refresh-token.ts            # NEW — opaque token gen + SHA-256 hash (mirrors hashToken in mcp-token.service.ts, or import/share it)
├── cli-refresh.controller.spec.ts
├── cli-refresh.service.spec.ts
└── tenant-idp.module.ts             # register the new controller/service (unconditional — see US1's precedent, this route is not federation-gated either)

apps/core-api/test/integration/
├── cli-refresh.integration-spec.ts          # NEW — mint, refresh, rotation, replay-detection
└── cli-refresh-org-revocation.integration-spec.ts  # NEW — separate stack (org sessionGeneration bump), mirrors why cli-handoff-tenant-oidc.integration-spec.ts is its own file

libs/config/src/
├── config.schema.ts                 # + CLI_REFRESH_TOKEN_TTL (default 2_592_000, matches MCP_REFRESH_TOKEN_TTL)
└── app-config.service.ts            # + a getter alongside authSessionSecret

libs/persistence/prisma/
└── schema.prisma                    # NEW model CliRefreshChain (+ migration)

apps/docs/src/pages/
└── CliReference.tsx                  # small addendum once FR-010 ships CLI-side (tracked, not blocking)

# Separate public repo (cross-repo, sequenced after the monorepo API ships — mirrors 103's T041):
landfalls-ai/landfall-cli (not in this checkout)
└── src/auth.mjs                      # silent-refresh-before-command trigger, fallback to today's browser prompt on failure
```

**Structure Decision**: Extends the existing `tenant-idp` module (where `cli-handoff.controller.ts`
already lives, from feature 103) rather than a new top-level module — this is the same credential
family, just gaining a second lifecycle operation. No new top-level app or library.

## Complexity Tracking

*No entries — Constitution Check passed with zero violations.*
