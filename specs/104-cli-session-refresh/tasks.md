# Tasks: CLI Session Token Refresh (Seamless, OAuth2-Style)

**Input**: Design documents from `/specs/104-cli-session-refresh/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/cli-refresh.md, quickstart.md

**Tests**: Included — Principle VII, and the spec's own acceptance scenarios (reuse detection
revoking the whole chain, org-revocation cutting off refresh, unpinned-session independence) are
the security argument, not decoration.

**Organization**: Tasks are grouped by user story (spec.md). All three stories share the same
`CliRefreshChain` table and refresh endpoint, so Foundational is the larger share of the work here
compared to feature 103 — US2 and US3 are best read as "additional guarantees the SAME refresh
call must uphold," not separate surfaces.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

`apps/core-api/src/tenant-idp` (new controller/service, extends `cli-handoff.controller.ts`),
`libs/config/src` (new TTL setting), `libs/persistence/prisma` (schema + migration), integration
tests in `apps/core-api/test/integration`. CLI-side silent-refresh trigger lands in the separate
`landfalls-ai/landfall-cli` repo (not this checkout) — tracked as T027, not implemented here.

---

## Phase 1: Setup

*None — extends the already-wired `tenant-idp` module (feature 103). No new project, top-level
app, or npm dependency.*

---

## Phase 2: Foundational (blocking prerequisite for all three user stories)

- [X] T001 [P] Add `CliRefreshChain` model to `libs/persistence/prisma/schema.prisma`: `id`, `userId`, `tenantId?`, `amr`, `refreshTokenHash` `@unique`, `previousRefreshHash?`, `expiresAt`, `createdAt`, `lastUsedAt?`, `revokedAt?`, `@@index([tenantId, userId... ])` per data-model.md, plus `User.cliRefreshChains ApiKey[]`-style back-relation and `Organization.cliRefreshChains` back-relation matching existing conventions
- [X] T002 Generate migration `libs/persistence/prisma/migrations/0035_cli_refresh_chain/` — `FORCE ROW LEVEL SECURITY` with the SAME permissive-when-unset policy shape `mcp_authorization_codes` (0021) and `api_keys` (0034) use (research.md, data-model.md) — hand-write matching those files' exact pattern rather than trusting a raw `prisma migrate dev` diff (0034's own history: a blind diff pulled in unrelated pre-existing schema drift and had to be discarded)
- [X] T003 [P] Add `CLI_REFRESH_TOKEN_TTL: z.coerce.number().int().default(2_592_000)` to `libs/config/src/config.schema.ts`; add a `cliRefreshTokenTtlSeconds` getter to `AppConfigService` alongside `authSessionSecret` (research.md R4)
- [X] T004 [P] `apps/core-api/src/tenant-idp/cli-refresh-token.ts`: `generateRefreshToken()` (`lf_refresh_<crypto.randomBytes(32).toString('hex')>`), `hashRefreshToken(raw)` (SHA-256, matches `hashToken` in `mcp-token.service.ts` and `hashApiKey` in `api-key-crypto.ts` — a fourth instance of the same tiny pattern, consistent with this codebase's existing per-feature convention rather than a forced shared extraction)
- [X] T005 [P] Unit tests for T004 in `cli-refresh-token.spec.ts`: prefix present, hash is deterministic, two calls produce different raw tokens

**Checkpoint**: `pnpm nx run persistence:db:generate` applies cleanly against a fresh DB; `pnpm nx test core-api` green. All three user stories can now start.

---

## Phase 3: User Story 1 — A long CLI session never visibly interrupts a person's work (P1)

**Goal**: `POST /auth/cli-handoff` mints a refresh token; `POST /auth/cli-refresh` exchanges a
valid one for a fresh pair.

**Independent Test**: quickstart.md §1 — mint via `cli-handoff`, then refresh, confirm a new
access token comes back and the CLI's cached credential can be updated with it.

### Tests for User Story 1

- [X] T006 [P] [US1] Unit tests for `CliRefreshService.mint()` in `cli-refresh.service.spec.ts`: creates exactly one `CliRefreshChain` row, `amr`/`tenantId` copied from the minting session, `expiresAt` set from `cliRefreshTokenTtlSeconds`
- [X] T007 [P] [US1] Unit tests for `CliRefreshService.refresh()` happy path: valid current token → new access token with the SAME `amr`/`tid` as the original (FR-005), chain's hash rotated, `expiresAt` pushed forward (sliding), `lastUsedAt` updated

### Implementation for User Story 1

- [X] T008 [US1] `apps/core-api/src/tenant-idp/cli-refresh.service.ts`: `mint(userId, tenantId?, amr?)` → `{refreshToken, expiresAt}`, called from `TenantAuthService.mintCliSession`
- [X] T009 [US1] Extend `TenantAuthService.mintCliSession` (`tenant-auth.service.ts`) to call `CliRefreshService.mint()` and include `refreshToken` in its return shape (contracts/cli-refresh.md); `CliHandoffController`'s response passes it through unchanged
- [X] T010 [US1] `CliRefreshService.refresh(rawToken)`: hash → lookup by `refreshTokenHash` (bare read, no tenant context — research.md R3) → issue a new `SessionIssuer.signSession` access token with the chain's stored `amr`/`tenantId` → rotate (`previousRefreshHash` ← current, new `refreshTokenHash`, `expiresAt` pushed forward) → return `{accessToken, refreshToken, expiresAt}`; unknown/expired token → `null`
- [X] T011 [US1] `apps/core-api/src/tenant-idp/cli-refresh.controller.ts`: `POST auth/cli-refresh`, no guard, `@Throttle({limit:20,ttl:60_000})` (higher than `cli-handoff`'s 10/60s — this route is called repeatedly through a session by design, matches `api-keys.controller.ts`'s limit for the same reason, discovered while writing the integration test), `null` from the service → `authenticationRefused()` (uniform shape, FR-011)
- [X] T012 [US1] Register `CliRefreshController`/`CliRefreshService` in `tenant-idp.module.ts`'s unconditional block (same reasoning as `CliHandoffController` — this route has nothing to do with `TENANT_IDP_ENABLED`)
- [X] T013 [US1] Integration test `apps/core-api/test/integration/cli-refresh.integration-spec.ts` (new): full round trip — `landfall login`-equivalent handoff mints a refresh token, `POST /auth/cli-refresh` returns a working new access token, the response shape matches contracts/cli-refresh.md (quickstart.md §1)
- [X] T014 [P] [US1] Integration test (same file): refreshing with no `refreshToken` in the body, or a malformed one, is refused with the uniform shape (FR-011)

**Checkpoint**: mint → refresh → use works end to end against a real Postgres.

---

## Phase 4: User Story 2 — A stolen or leaked refresh token is a detectable, contained event (P1)

**Goal**: presenting an already-rotated-away-from refresh token is refused AND revokes the whole
chain, including the current valid token.

**Independent Test**: quickstart.md §2 — refresh once (rotating), then replay the pre-rotation
token; confirm both that replay AND a subsequent refresh with the (now-revoked) current token fail.

*Depends on Foundational + US1's `CliRefreshService`/table (Phase 3).*

### Tests for User Story 2

- [X] T015 [P] [US2] Unit tests for `CliRefreshService.resolveRefreshToken()`'s three-outcome shape (mirrors `McpTokenService.resolveRefreshToken` exactly — research.md R1): current-hash match → `{chain}`; previous-hash match (replay) → `{reused: true, chain}` AND the chain is revoked as a side effect; neither → `null`

### Implementation for User Story 2

- [X] T016 [US2] Implement `resolveRefreshToken()` in `cli-refresh.service.ts` per T015; wire it into `refresh()` in place of the plain single-hash lookup from T010 — a `reused: true` result short-circuits to `null` (refused) after revoking
- [X] T017 [US2] `revoke(chainId)`: conditional `UPDATE ... WHERE revoked_at IS NULL` (data-model.md state transition — concurrent double-revoke is a no-op, not a race)
- [X] T018 [US2] Integration test (extend `cli-refresh.integration-spec.ts`): refresh once, then present the OLD (pre-rotation) token — refused, AND the NEW (otherwise-still-valid) token from that same refresh also stops working immediately afterward (quickstart.md §2, SC-002)
- [X] T019 [P] [US2] Integration test: the refusal shape for a replayed token is byte-identical to an unknown-token refusal (FR-011)

**Checkpoint**: reuse detection proven end to end — a copied credential file is a contained,
detectable event, not silent standing access.

---

## Phase 5: User Story 3 — Org-wide "revoke all sessions" actually stops a CLI from refreshing (P2)

**Goal**: a pinned refresh chain is refused (and revoked) the moment its organization's
`sessionGeneration` advances past what the chain last saw; an unpinned chain is unaffected by any
single org's revocation.

**Independent Test**: quickstart.md §3/§4.

*Depends on Foundational + US1's `CliRefreshService`/table (Phase 3). Independent of US2.*

### Tests for User Story 3

- [X] T020 [P] [US3] Unit tests: a pinned chain's `refresh()` re-reads the organization's current `sessionGeneration` (mock the resolver) and refuses+revokes when it's ahead of what the chain implies; an unpinned chain's `refresh()` never consults any organization's generation at all

### Implementation for User Story 3

- [X] T021 [US3] In `cli-refresh.service.ts`, for a pinned chain (`tenantId` set), re-resolve the organization's current `sessionGeneration` the same way `SessionAuthGuard.resolveOrgPin` already does (`landfall_resolve_org_pin` SQL function, falling back to a direct read — research.md R5) and compare against the generation implied by the chain's own creation/last-successful-refresh; stale ⇒ revoke + refuse
- [X] T022 [US3] Integration test `apps/core-api/test/integration/cli-refresh-org-revocation.integration-spec.ts` (NEW, separate stack file — mirrors why `cli-handoff-tenant-oidc.integration-spec.ts` is its own file, per feature 103's documented "one stack per spec file" lesson): mint a pinned chain, bump the organization's `sessionGeneration` (the same mechanism the existing "revoke all sessions" action uses), confirm the next refresh is refused (quickstart.md §3, SC-003)
- [X] T023 [P] [US3] Integration test (same file): an UNPINNED chain's refresh succeeds unaffected after ONE of the user's several organizations revokes its sessions (quickstart.md §4, acceptance scenario 3)

**Checkpoint**: org-wide revocation genuinely stops silent CLI renewal for that organization,
without over-reaching into organizations the chain was never pinned to.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T024 [P] `apps/core-api/src/tenant-idp/cli-logout.controller.ts` (or extend `cli-refresh.controller.ts`): `POST auth/cli-logout`, no guard, revokes the chain matching either the current or previous hash, `204` always (RFC 7009-style silence on an unknown token — contracts/cli-refresh.md); note in the PR/commit that no `POST /auth/logout` existed before this to extend (verified by grep, not assumed)
- [X] T025 [P] Audit: every mint/refresh/reuse-revocation/explicit-revocation goes through the existing `AuditService.record()`, matching `TenantAuthService.mintCliSession`'s existing `auth.cli_handoff` audit call — new actions `auth.cli_refresh`/`auth.cli_refresh_reused`/`auth.cli_logout` (FR-009); add a targeted integration assertion if not already covered by T013/T018/T022
- [X] T026 Run quickstart.md end to end manually against a local dev stack (all 4 sections)
- [X] T027 [P] Cross-repo follow-up — shipped as [`landfalls-ai/landfall-cli` PR #18](https://github.com/landfalls-ai/landfall-cli/pull/18), mirroring feature 103's T041: `getCachedAccessToken()` silently calls `/auth/cli-refresh` whenever the cached access token is expired/near-expiry before running a command, updates the cached credential file with the rotated pair, falls back to today's `landfall login` browser prompt only on refresh failure; `landfall logout` calls `/auth/cli-logout` before deleting the local file (research.md R6). 11 new unit tests, zero regressions.
- [X] T028 [P] Full regression: `cli-handoff.integration-spec.ts`, `cli-handoff-tenant-oidc.integration-spec.ts` (feature 103), and `mcp-connector.integration-spec.ts` (042/086) pass with zero assertions changed (SC-005) — proves this feature didn't touch either the existing handoff mechanics or the MCP gateway's own, separate refresh-token machinery despite reusing its design

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: blocks all of US1/US2/US3 — every story exercises the same table and
  service.
- **US1 (Phase 3)**: depends on Foundational. The base mint/refresh path every other story extends.
- **US2 (Phase 4)**: depends on Foundational + US1's service/table existing (adds reuse detection
  to the SAME `refresh()` call US1 built).
- **US3 (Phase 5)**: depends on Foundational + US1. Independent of US2 — could be built in parallel
  by a second person once US1 lands.
- **Polish (Phase 6)**: T024/T025 depend on US1-US3 all being in place; T026-T028 depend on
  everything.

### Parallel Opportunities

- Within Phase 2: T001/T003/T004/T005 in parallel (different files); T002 depends on T001.
- Once Phase 2 completes, US2 (Phase 4) and US3 (Phase 5) can be built in parallel by different
  people, since both extend `refresh()` independently (reuse detection vs. org-revocation are
  orthogonal checks) — though both need US1's `refresh()` skeleton (T010) to exist first.
- Within Phase 6: T024/T025/T027/T028 in parallel; T026 is a manual pass, best done last.

---

## Parallel Example: Phase 2 (Foundational)

```bash
Task: "Add CliRefreshChain model to libs/persistence/prisma/schema.prisma"
Task: "Add CLI_REFRESH_TOKEN_TTL to libs/config/src/config.schema.ts + AppConfigService getter"
Task: "cli-refresh-token.ts: generateRefreshToken()/hashRefreshToken()"
```

---

## Implementation Strategy

### MVP (US1 only)

1. Foundational (Phase 2) → US1 (Phase 3).
2. **Ship-worthy on its own**: a working refresh path with no reuse detection or org-revocation
   re-check yet is already strictly better than today's no-refresh-at-all state, but per the
   Constitution Check, US2 is NOT optional polish — shipping refresh without reuse detection is a
   security regression (spec.md's own framing), so in practice Phase 4 ships in the same release as
   Phase 3, not as a later increment.

### Full Delivery

1. Foundational → US1 → US2 (mandatory alongside US1, see above) → US3 → Polish.

### Incremental Delivery

US1+US2 together are the real MVP (a safe refresh mechanism). US3 (org-revocation re-check) is a
P2 that closes a specific gap but doesn't block the core mechanism from being useful and safe on
its own for organizations that never use "revoke all sessions." Polish's CLI-side trigger (T027)
is, as with feature 103's T041, sequenced into a separate repo's own release.

---

## Notes

- [P] tasks touch different files with no unmet dependency.
- [Story] labels map every task to spec.md's user stories for traceability.
- Tests are written before their corresponding implementation task within each story.
- Commit after each task or logical group; stop at any checkpoint to validate a story
  independently.
