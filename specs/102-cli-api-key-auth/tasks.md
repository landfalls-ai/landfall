# Tasks: CLI/API Key Authentication with IdP-Aware OAuth2

**Input**: Design documents from `/specs/102-cli-api-key-auth/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api-keys.md, quickstart.md

**Tests**: Included — Principle VII, and the spec's own acceptance scenarios (uniform-refusal
shape, revocation immediacy, the 10-key cap) are the security argument, not decoration.

**Organization**: Tasks are grouped by user story (spec.md) so each is independently completable
and testable. US1 (the live regression fix) has **no dependency on Foundational** — it is the
fastest path to unblocking every current user and should ship first regardless of the rest.

## Format: `[ID] [P?] [Story] Description`

## Path Conventions

`apps/core-api/src/tenant-idp` (regression fix), `apps/core-api/src/api-keys` (new module),
`libs/auth/src` (Principal/AuthMethod extension), `libs/persistence/prisma` (schema + migration),
`apps/web/src` (settings UI + sign-in page redesign), `apps/docs/src` (guide), integration tests in
`apps/core-api/test/integration`. CLI-side work lands in the separate `landfalls-ai/landfall-cli`
repo (not this checkout).

---

## Phase 1: Setup

*None — extends already-wired modules (`tenant-idp`, `SessionAuthGuard`, `apps/web` settings). No
new project, top-level app, or npm dependency.*

---

## Phase 2: Foundational (blocking prerequisite for US2 + US3 only)

*Not required for US1, US4, or US5 — they may proceed in parallel with this phase.*

- [X] T001 [P] Add `ApiKey` model to `libs/persistence/prisma/schema.prisma`: tenant-scoped, `FORCE ROW LEVEL SECURITY`, fields per data-model.md (`id`, `tenantId`, `userId`, `name`, `keyHash` `@unique`, `lastFour`, `createdAt`, `lastUsedAt?`, `revokedAt?`), `@@index([tenantId, userId])`, `@@index([tenantId])`
- [X] T002 Generate migration `libs/persistence/prisma/migrations/0034_api_keys/` (`pnpm nx run persistence:db:generate`), including the `FORCE ROW LEVEL SECURITY` + tenant-isolation policy statements matching the existing per-tenant table convention (e.g. `0027_voice_recordings`)
- [X] T003 [P] Extend `Principal.issuer` with `'api-key'` and `AuthMethod` with `'api_key'` in `libs/auth/src/token-verifier.ts` (data-model.md)
- [X] T004 Add `verifyApiKey(rawKey, prisma)` in `apps/core-api/src/api-keys/api-key-verifier.ts`: SHA-256 hash the presented secret (`node:crypto`, matching `ScimTokenGuard`), `findUnique` by `keyHash`, refuse (return `null`) on revoked/missing/inactive-membership, else return a `Principal`-shaped result with `issuer:'api-key'`, `amr:'api_key'`, `tid:<key.tenantId>`, `sub:<key.userId>` (research.md R2/R3, contracts/api-keys.md)
- [X] T005 Wire `apps/core-api/src/onboarding/session-auth.guard.ts`: detect the `lf_key_` prefix on the presented Bearer token BEFORE attempting JWT verification, branch to T004's `verifyApiKey`, populate `SessionUser`/`Principal` identically to the JWT path otherwise (research.md R2)
- [X] T006 [P] Unit tests for T004 (`apps/core-api/src/api-keys/api-key-verifier.spec.ts`): valid key, wrong hash, revoked key, key whose user lost org membership — all distinct code paths, same refusal shape asserted (FR-009)
- [X] T007 [P] Unit tests for T005's branch in `apps/core-api/src/onboarding/session-auth.guard.spec.ts`: `lf_key_`-prefixed token routes to the api-key path and never attempts JWT parsing; a JWT-shaped token is unaffected (existing tests still pass)

**Checkpoint**: `pnpm nx test core-api` green; `pnpm nx run persistence:db:generate` applied cleanly against a fresh DB. US2/US3 can now start.

---

## Phase 3: User Story 1 — Fix broken interactive CLI sign-in (P1)

**Goal**: `POST /auth/cli-handoff` succeeds regardless of `TENANT_IDP_ENABLED`.

**Independent Test**: quickstart.md §1 — `landfall login` end to end against a locally-run
core-api with `TENANT_IDP_ENABLED` unset.

- [X] T008 [US1] In `apps/core-api/src/tenant-idp/`, extract the `cli-handoff` handler out of `tenant-auth.controller.ts` into a new `cli-handoff.controller.ts` (`CliHandoffController`, `POST auth/cli-handoff`) — same body/DTO, same `TenantAuthService.cliHandoff` call, same `@Throttle` decorator; `TenantAuthController` keeps its remaining routes unchanged
- [X] T009 [US1] In `apps/core-api/src/tenant-idp/tenant-idp.module.ts`, mount `CliHandoffController` in the unconditional controllers block (alongside `OrgSignInController`/`KeycloakAuthController`), remove it from the `enabled ? [...] : []` array; add a code comment cross-referencing this feature so a future reader doesn't re-couple it (mirrors the existing comment style at that block)
- [X] T010 [P] [US1] Structural unit test in `apps/core-api/src/tenant-idp/tenant-idp.module.spec.ts` (new): instantiate `TenantIdpModule.register()` with `TENANT_IDP_ENABLED` unset AND `'true'`, assert `CliHandoffController` is present in `.controllers` both times (mirrors 086's `oauth-clients.store.spec.ts` regression-lock pattern) — this test is the permanent proof the 404 this feature started from cannot recur
- [X] T011 [US1] Integration test `apps/core-api/test/integration/cli-handoff.integration-spec.ts` (new): with `TENANT_IDP_ENABLED` unset, an authenticated browser session successfully calls `POST /auth/cli-handoff` and receives a valid CLI-audience credential (quickstart.md §1)
- [X] T012 [P] [US1] Run the full existing `tenant-idp`/`org-signin` unit + integration suite and confirm zero assertions changed (SC-006) — no new test code, a verification step

**Checkpoint**: `landfall login` works end to end against local core-api with the default flag posture.

---

## Phase 4: User Story 2 — Mint and use a personal API key (P1)

**Goal**: create a named key from the web app, authenticate a headless call with it.

**Independent Test**: quickstart.md §2 — create a key via the API, call an authenticated endpoint
with only that key, no browser/session involved.

### Tests for User Story 2

- [X] T013 [P] [US2] Contract test in `apps/core-api/src/api-keys/api-keys.controller.spec.ts`: `POST /me/api-keys` returns the full `key` value in the response exactly once (contracts/api-keys.md)
- [X] T014 [P] [US2] Contract test (same file): `GET /me/api-keys` response never contains a full key value, only `lastFour` (FR-003/FR-004)

### Implementation for User Story 2

- [X] T015 [US2] Create `apps/core-api/src/api-keys/api-keys.module.ts`, importing `PrismaModule`/`AuditModule` per existing module conventions
- [X] T016 [US2] Implement `create()`/`list()` in `apps/core-api/src/api-keys/api-keys.service.ts`: mint `lf_key_<crypto.randomBytes(32) as hex>`, store `keyHash` (SHA-256) + `lastFour`, enforce the 10-active-key cap per `(tenantId, userId)` (FR-013) returning a typed conflict on the 11th
- [X] T017 [US2] Implement `ApiKeysController` (`apps/core-api/src/api-keys/api-keys.controller.ts`): `POST /me/api-keys`, `GET /me/api-keys?orgSlug=`, `SessionAuthGuard`-protected, `@Throttle({ default: { limit: 20, ttl: 60_000 } })` (research.md R4), active-membership check on `orgSlug` before creation
- [X] T018 [P] [US2] `apps/web/src/api/apiKeys.ts`: `createApiKey(name, orgSlug)`, `listApiKeys(orgSlug)` client functions
- [X] T019 [US2] `apps/web/src/features/settings/ApiKeys.tsx`: list view (name, `lastFour`, created/last-used, revoked badge) + "New key" flow that shows the full value once in a copy-and-dismiss modal — mirrors `ConnectedAssistants.tsx`'s list/action layout
- [X] T020 [US2] Mount `<ApiKeys />` inside `apps/web/src/features/settings/ProfileSettings.tsx`, alongside the existing `ConnectedAssistants` section
- [X] T021 [US2] Integration test `apps/core-api/test/integration/api-keys.integration-spec.ts` (new): create a key, then authenticate a plain API call presenting only `Authorization: Bearer lf_key_...` (no session cookie/token) and confirm it succeeds and is attributed to the correct user+org (quickstart.md §2, FR-007)
- [X] T022 [P] [US2] Integration test (same file): 11th key creation for one user/org is refused with a clear conflict, existing 10 unaffected (FR-013)
- [X] T023 [P] [US2] Integration test (same file): a key whose owning user has since been removed from the organization is refused (FR-008)

**Checkpoint**: a script can authenticate with a freshly minted key; no browser involved.

---

## Phase 5: User Story 3 — Revoke a compromised or retired API key (P1)

**Goal**: revoking a key takes effect immediately; other keys unaffected.

**Independent Test**: quickstart.md §3 — revoke one of two keys, confirm immediate refusal on the
revoked one and continued success on the other.

### Tests for User Story 3

- [X] T024 [P] [US3] Contract test in `api-keys.controller.spec.ts`: `DELETE /me/api-keys/:id` is idempotent — a second call against an already-revoked key still returns `204`, not an error

### Implementation for User Story 3

- [X] T025 [US3] Implement `revoke(id, callerId)` in `api-keys.service.ts`: conditional `UPDATE ... SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL` (data-model.md state transition — a concurrent second revoke is a no-op, not a race)
- [X] T026 [US3] Add `DELETE /me/api-keys/:id` to `ApiKeysController`, `404` when the key doesn't exist or doesn't belong to the caller (uniform — no cross-user existence oracle)
- [X] T027 [P] [US3] `apps/web/src/api/apiKeys.ts`: add `revokeApiKey(id)`
- [X] T028 [US3] `ApiKeys.tsx`: revoke action per row; a revoked key stays visible in the list, clearly marked with its revocation time (FR-006 acceptance scenario 3), never silently removed
- [X] T029 [US3] Integration test in `api-keys.integration-spec.ts`: revoke one of two active keys, confirm the revoked one is refused on the very next request and the other continues to succeed (quickstart.md §3, SC-003)
- [X] T030 [P] [US3] Integration test: the refusal shape for a revoked key is byte-identical to the refusal shape for a never-existed key (FR-009)

**Checkpoint**: full API-key lifecycle (create → list → authenticate → revoke) works end to end.

---

## Phase 6: User Story 4 — Sign in against a connected tenant IdP (P2)

**Goal**: `landfall login` succeeds for a tenant-IdP-connected organization via the (now-fixed)
browser-handoff flow — no new CLI-side protocol work (Clarification Q1).

**Independent Test**: quickstart.md §4 — on an org with a tenant IdP connected, `landfall login`'s
browser step redirects through that IdP and the CLI still ends up with a working credential.

*Depends only on US1 (Phase 3). Per research.md R1, no new production code is expected here — this
phase's job is to prove that, not assume it.*

- [X] T031 [US4] Integration test (extend `cli-handoff.integration-spec.ts` or `tenant-idp` integration suite): a session established via a tenant-OIDC sign-in (reusing feature 043's existing test fixtures/mock IdP) successfully completes `POST /auth/cli-handoff`, and the resulting credential's `amr` reflects `tenant_oidc` (quickstart.md §4, acceptance scenario 2). **If this test fails**, fix the actual gap surfaced (expected location: `apps/core-api/src/tenant-idp/tenant-auth.service.ts` or `apps/web/src/features/auth/CliAuthHandoff.tsx`) — do not assume research.md R1 without this proof
- [X] T032 [P] [US4] Regression: run against an org with `sso_required` enabled too, confirming no interaction with the SSO-required gate blocks this flow (it's a sign-in path, not a config-change path — FR from 043's original FR-059/FR-060 split)

**Checkpoint**: IdP-connected org sign-in via CLI verified working end to end.

---

## Phase 7: User Story 5 — A sign-in page that feels like Landfall (P3)

**Goal**: clean redesign — Beacon + storm-to-shore animation + voyage punchline — with zero change
to sign-in mechanics.

**Independent Test**: quickstart.md §5 — visual check across desktop/mobile, reduced-motion,
animation-load-failure.

*Independent of every other phase; may run in parallel with all of them.*

- [X] T033 [P] [US5] Confirm whether `apps/web` can import assets from `apps/marketing`'s build; if not, copy `beacon-mascot.svg` and `voyage-storm-to-shore.gif` into `apps/web/src/assets/` (research.md R5) — single source of truth preferred, duplication only if the build genuinely requires it
- [X] T034 [US5] ~~Redesign `LoginForm.tsx`~~ — REVERTED 2026-08-11 per operator correction: the general web app sign-in page is explicitly out of scope (FR-017). `OnboardingFlow.tsx` restored byte-identical to pre-feature (verified via `git diff` against the pre-US5 commit).
- [X] T035 [P] [US5] Apply the visual treatment to `apps/web/src/features/auth/CliAuthHandoff.tsx` ONLY (FR-017) — the CLI's own OAuth2-style browser-handoff page, not the general sign-in page
- [X] T036 [US5] Add `prefers-reduced-motion` handling and meaningful alt text to the animation; verify the form is fully usable if the asset fails to load (FR-020, edge case)
- [X] T037 [P] [US5] Responsive CSS: confirm the form is never pushed below the fold/off-screen on small viewports (acceptance scenario 3)
- [X] T038 [P] [US5] Confirm existing `LoginForm`/`CliAuthHandoff` component tests pass unmodified (FR-019); add a rendering test for the new elements (Beacon present, animation present, form still submits)

**Checkpoint**: sign-in page redesigned; SC-006/SC-007 both hold — zero regression in sign-in
success, redesign renders correctly everywhere it appears.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T039 [P] Docs: extend `apps/docs/src/pages/CliReference.tsx` with an "Authenticating" section — creating/revoking a personal API key, and what changes (nothing, from the user's point of view) for a tenant-IdP-connected org (FR-016, constitution v1.1.0 integration-documentation gate)
- [X] T040 [P] Confirm API key create/revoke actions are captured by the existing `AuditModule` interceptor (FR-012) with the specific key `id` in the audit record, not just the acting user
- [X] T041 [P] Cross-repo follow-up (tracked here, implemented as a separate PR in `landfalls-ai/landfall-cli`): add a `--api-key <key>` flag and `LANDFALL_API_KEY` env var to `src/auth.mjs`, checked before the browser-handoff flow, writing the same `credentials.json` shape (research.md R6)
- [X] T042 Run quickstart.md end to end manually against a local dev stack (all 5 sections)
- [X] T043 [P] Full regression: `mcp-connector.integration-spec.ts` (042/086) and every pre-existing `tenant-idp`/`org-signin` suite pass with zero assertions changed (SC-006)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: blocks **US2 and US3 only** — US1, US4, US5 do not depend on it and
  may proceed in parallel.
- **US1 (Phase 3)**: no dependencies — the fastest path to unblocking every current user; ship
  first regardless of the rest.
- **US2 (Phase 4)**: depends on Foundational (Phase 2).
- **US3 (Phase 5)**: depends on Foundational (Phase 2) and US2's `ApiKeysService`/`ApiKeysController`
  scaffold (Phase 4) — revoke is added to the same service/controller US2 creates.
- **US4 (Phase 6)**: depends on US1 (Phase 3) only.
- **US5 (Phase 7)**: no dependencies on any other phase.
- **Polish (Phase 8)**: depends on the stories it documents/verifies (T039/T042/T043 assume US1–US5
  are complete; T040/T041 depend on US2/US3 and are otherwise independent).

### Parallel Opportunities

- Phase 2 (Foundational), Phase 3 (US1), and Phase 7 (US5) can all start immediately and run in
  parallel — they share no files and no data dependencies.
- Within Phase 2: T001/T003 in parallel; T006/T007 in parallel once T004/T005 land.
- Within Phase 3: T010/T012 in parallel once T008/T009 land.
- Within Phase 4: T013/T014 in parallel (tests first); T018 in parallel with T015–T017 (different
  app); T022/T023 in parallel once T021's harness exists.
- Within Phase 7: T033/T035/T037/T038 in parallel; T034/T036 touch the same file sequentially.

---

## Parallel Example: Phase 2 (Foundational)

```bash
# Schema + libs/auth extension have no file overlap:
Task: "Add ApiKey model to libs/persistence/prisma/schema.prisma"
Task: "Extend Principal.issuer/AuthMethod in libs/auth/src/token-verifier.ts"
```

## Parallel Example: kicking off the whole feature

```bash
# These three phases share no files and no data dependencies — start together:
Task: "Phase 2 Foundational (T001-T007)"
Task: "Phase 3 US1 regression fix (T008-T012)"
Task: "Phase 7 US5 sign-in redesign (T033-T038)"
```

---

## Implementation Strategy

### Fastest unblock (US1 alone)

1. Phase 3 (US1) only — T008–T012. No Foundational needed.
2. **Ship this first, independently, ahead of everything else** — it fixes a live outage-class
   defect affecting every current user, and nothing else in this feature depends on it existing
   first.

### Full MVP

1. Setup (none) → Foundational (Phase 2) → US1 (Phase 3) in parallel with Foundational.
2. US2 (Phase 4) once Foundational lands.
3. US3 (Phase 5) once US2's scaffold lands.
4. US4 (Phase 6) once US1 lands — mostly verification.
5. US5 (Phase 7) any time — fully independent.
6. Polish (Phase 8) last.

### Incremental Delivery

Each phase is independently demoable: US1 alone already fixes the reported outage. US2+US3
together deliver the headless/CI use case. US4 is a verification pass riding on US1. US5 ships
whenever design review is ready, with no coupling to the others.

---

## Notes

- [P] tasks touch different files with no unmet dependency.
- [Story] labels map every task to spec.md's user stories for traceability.
- Tests are written before their corresponding implementation task within each story.
- Commit after each task or logical group; stop at any checkpoint to validate a story
  independently.
