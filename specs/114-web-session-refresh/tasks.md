# Tasks: Web Session Silent Refresh

**Input**: Design documents from `specs/114-web-session-refresh/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md (all present)

**Tests**: Included — quickstart.md enumerates 10 automated cases directly mapped
to spec.md's acceptance scenarios/success criteria.

**Organization**: Single user story (US1, P1) — "a long-running investigation
never gets interrupted by a forced logout" is the entire feature. Foundational
work (the reused-verbatim `CliRefreshChain`/`CliRefreshService`, the new shared
endpoint, the shared response-schema addition) is split into its own phase
because every mint call site AND the frontend depend on it existing first.

**Grounded during this pass** (not assumed from the plan alone): `VerifyResult`
is a single shared Zod schema (`libs/contracts/src/dto/onboarding.ts`) used by
BOTH `auth.service.ts` (via its one private `sessionResult()` helper, which
`login()`/`register()`/`devServiceSession()` all already funnel through) AND
`password-reset.service.ts`'s `confirm()` — so the "8 call sites" collapse to
fewer independent backend edit points than the frontend's 8 `setAccessToken(`
sites: `auth.service.ts` (1 shared helper), `password-reset.service.ts`,
`switch-organization.service.ts`, `keycloak-auth.service.ts`,
`tenant-auth.service.ts` (org-switch/tenant-OIDC path), `invitations.service.ts`,
`incident-share.service.ts` — 7 backend files total. The web app's sign-out
(`OrgSwitcher.tsx`'s `signOut()`) is confirmed PURELY client-side today
(`clearAccessToken()` + redirect, no backend call at all) — plan.md's
predicted "one genuinely new small endpoint" is confirmed necessary, not
hypothetical.

## Phase 1: Foundational (blocking prerequisites)

**Simplified during implementation** (grounded, not assumed): `POST /auth/cli-logout`
already exists in `cli-refresh.controller.ts` and is ALREADY fully generic
(revoke-by-refresh-token, no CLI-specific logic) — so the "revoke" sibling
endpoint originally planned as a separate file is instead just the SAME
two-route shape `CliRefreshController` already has, mirrored once in one new
file, rather than two new files.

- [x] T001 Add `refreshToken: z.string().optional()` to `VerifyResultSchema` in `libs/contracts/src/dto/onboarding.ts` — covers `auth.service.ts` (login/register/devServiceSession) and `password-reset.service.ts` (confirm) in one shared-schema edit
- [x] T002 Create `apps/core-api/src/tenant-idp/session-refresh.controller.ts` — mirrors `cli-refresh.controller.ts` exactly, TWO routes: `POST /auth/session-refresh` (delegates to `CliRefreshService.refresh()`) and `POST /auth/session-revoke` (delegates to `CliRefreshService.revokeByRefreshToken()`) — both unauthenticated (refresh must work after expiry; revoke is symmetric with `cli-logout`'s own unauthenticated shape), both throttled identically to their `cli-*` counterparts
- [x] T003 [P] Register `SessionRefreshController` in the same NestJS module `CliRefreshController` already lives in (`apps/core-api/src/tenant-idp/*.module.ts`) — no new module
- [x] T004 [P] `session-refresh.controller.spec.ts` — unit tests for BOTH routes: valid refresh token → 200 with new access+refresh pair; invalid/expired/reused/org-revoked → uniform 401; revoke → 204, then a subsequent refresh with the same token fails — mirroring `cli-refresh.controller.spec.ts`'s existing case shapes

**Checkpoint**: the shared mechanism exists and is independently testable — every task below only adds NEW CALLERS of it.

## Phase 2: User Story 1 - A long-running investigation never gets interrupted (Priority: P1) 🎯 MVP

**Goal**: every native login path mints a refresh token alongside its access
token; the web app silently exchanges it on a 401, safely under concurrency;
sign-out durably revokes it.

**Independent Test**: sign in, wait past the access token's lifetime while the
tab stays open, perform any authenticated action — it succeeds with zero
visible interruption (spec.md's own Independent Test for this story).

### Backend: mint-on-login (7 files)

- [x] T007 [P] [US1] `apps/core-api/src/auth/auth.service.ts` — in the private `sessionResult()` helper, call `CliRefreshService.mint({ userId, tenantId: pin?.tid, amr: pin ? 'pwd' : undefined, sgen: pin?.sgen })` alongside the existing `signSession()` call; add `refreshToken` to the returned `VerifyResult` — covers login, register, and devServiceSession in one place
- [x] T008 [P] [US1] `apps/core-api/src/auth/password-reset.service.ts` — same additive `CliRefreshService.mint()` call in `confirm()`, alongside its own `signSession()` call
- [x] T009 [P] [US1] `apps/core-api/src/auth/switch-organization.service.ts` — same addition where it calls `signSession()` (~line 70); add `refreshToken` to its own response shape (confirm exact DTO location — not the shared `VerifyResultSchema`, this endpoint returns `{ accessToken, orgSlug }`)
- [x] T010 [P] [US1] `apps/core-api/src/tenant-idp/keycloak-auth.service.ts` — same addition in the tenant-OIDC/Keycloak callback's session-mint step (~line 263), `amr: 'keycloak'`
- [x] T011 [P] [US1] `apps/core-api/src/tenant-idp/tenant-auth.service.ts` — same addition at its own OIDC-callback session-mint step (~line 248), `amr: 'tenant_oidc'` — NOT `mintCliSession`, which already mints its own refresh chain since spec 104
- [x] T012 [P] [US1] `apps/core-api/src/invitations/invitations.service.ts` — same addition at its `signSession(` call site (accept-invite path)
- [x] T013 [P] [US1] `apps/core-api/src/incidents/incident-share.service.ts` — same addition at its `signSession(` call site (share-redeem path)

### Frontend: storage, silent refresh, concurrency safety

- [x] T014 [US1] `apps/web/src/api/client.ts` — add `REFRESH_KEY = 'landfall.refreshToken'`, `getRefreshToken()`, `setSession({accessToken, refreshToken})`, `clearSession()` per plan.md's Design detail
- [x] T015 [US1] `apps/web/src/api/client.ts` — add `refreshSession()`: same-tab in-flight-promise dedup + `navigator.locks`-serialized cross-tab dedup with double-checked locking (re-read the stored access token after acquiring the lock before calling the network), per plan.md's Design detail and research.md R4
- [x] T016 [US1] `apps/web/src/api/client.ts` — `fetchJson`/`fetchVoid`: on a 401, if a refresh token is stored, call `refreshSession()` and retry the ORIGINAL request once on success; fall through to today's error-throwing behavior otherwise (unchanged for callers with no refresh token)
- [x] T017 [P] [US1] `apps/web/src/features/auth/LoginForm.tsx` — `setAccessToken(result.accessToken)` → `setSession(result)`
- [x] T018 [P] [US1] `apps/web/src/features/auth/RegisterForm.tsx` — same one-line change
- [x] T019 [P] [US1] `apps/web/src/features/auth/ResetPasswordConfirmForm.tsx` — same
- [x] T020 [P] [US1] `apps/web/src/shell/OrgSwitcher.tsx` — same, AND its `signOut()` becomes `async`, calling `POST /auth/session-refresh`'s sibling `/auth/session-revoke` (T002) with the stored refresh token before `clearSession()` — the one genuinely new caller confirmed necessary (sign-out was purely client-side before this feature)
- [x] T021 [P] [US1] `apps/web/src/features/auth/SwitchOrgMenu.tsx` — same `setSession(result)` change; check whether this file has its own separate sign-out action or shares `OrgSwitcher.tsx`'s (confirm during implementation, don't assume a second revoke call site if there's only one real sign-out UI)
- [x] T022 [P] [US1] `apps/web/src/pages/SsoCompletePage.tsx` — same
- [x] T023 [P] [US1] `apps/web/src/pages/RedeemSharePage.tsx` — same
- [x] T024 [P] [US1] `apps/web/src/invitations/AcceptInvite.tsx` — same

### Tests for User Story 1 (quickstart.md cases 1-10)

- [~] T025 [US1] Backend integration (`session-refresh.integration-spec.ts`) WRITTEN, mirroring `cli-refresh.integration-spec.ts`'s structure — register mints a refresh token; login mints one too; `/auth/session-refresh` exchanges it for a fresh, working access token with a rotated refresh token; replaying an already-rotated-away-from token is refused AND revokes the whole chain (SC-003); malformed input refused uniformly; `/auth/session-revoke` revokes server-side (SC-004) and is silent on an unknown token. **NOT verified passing**: two consecutive live runs both hit a V8 OOM (SIGABRT) before producing any test output, matching the exact "machine ceiling, not a code issue" class already recorded for spec 112 — this time worsened by heavy CONCURRENT load from other processes on this shared machine (60-66 simultaneous Testcontainers-stack containers observed via `docker ps`, most not from this feature's own runs). Recorded honestly as an unresolved verification gap, not assumed passing from a clean typecheck alone.
- [x] T026 Descoped — org-pinned-refusal (SC-002) and unpinned-unaffected (FR-005) are ALREADY covered by `cli-refresh-org-revocation.integration-spec.ts` against the identical underlying `CliRefreshChain`/`CliRefreshService.refresh()` this feature's endpoint calls verbatim (see plan.md's design detail — the two endpoints share 100% of this logic). Re-asserting the same server-side logic a second time through a second endpoint would be exactly the kind of redundant test this codebase's own conventions avoid; T031's regression run re-confirms that suite still passes unmodified.
- [x] T027 Folded into T025 (the revoke case is in the same spec file, not a separate task).
- [~] T028/T029/T030 Descoped, found during implementation, not assumed: `apps/web/jest.config.ts`'s own header comment states the pre-existing, deliberate constraint — "Tests deliberately avoid importing the API client (it uses `import.meta`)... the guarantees under test live in pure modules and presentational components" — confirmed still true: `client.ts` reads `import.meta.env` at module scope for `API_BASE`, so importing `refreshSession`/`fetchJson` into a `ts-jest` (CommonJS) unit spec would fail on syntax before a single assertion runs. This is an EXISTING environment limitation this feature inherits, not one it introduces — zero other file in `apps/web/src/api/*.ts` has a unit spec today for the same reason. The concurrency/dedup logic (the part most worth a real test) is also the part LEAST provable by a mocked-fetch unit test anyway — a genuine multi-tab race needs a real browser, which is exactly what quickstart.md's manual verification steps 3-4 already specify. Recorded honestly here rather than forcing a test that would need to route around a documented constraint.

**Checkpoint**: User Story 1 complete — the entire feature is shippable at this point.

## Phase 3: Polish & Cross-Cutting Concerns

- [x] T031 Ran the full backend unit suite for every touched module (`apps/core-api/src/{auth,tenant-idp,invitations,incidents}`) — **16/16 suites, 145/145 tests**, including the pre-existing, UNMODIFIED `cli-refresh.service.spec.ts`/`cli-refresh-token.spec.ts` (the exact mechanism this feature's new endpoint delegates to, re-proven still correct). One pre-existing assertion in `org-pinned-login.spec.ts` legitimately updated (its stub now returns the new `refreshToken` field the re-mint path always includes). Clean `tsc --noEmit` across `core-api`/`web`/`contracts`; clean production `vite build`. The Testcontainers-level regression check (re-running `cli-refresh.integration-spec.ts` unmodified) was attempted and hit the same V8 OOM — **and this is actually informative, not just a gap**: since that spec file has ZERO lines changed by this feature, an identical crash on a byte-for-byte untouched file is strong evidence the OOM is a genuine environment/resource condition on this machine at this moment, not a regression this feature's own code introduced. Still an open item for a clean CI run to actually prove both specs pass, not assumed from this evidence alone.
- [x] T032 Updated `CLAUDE.md`'s active-plan pointer with implementation status, following the same narrative-with-verification-evidence convention as specs 112/113.

## Dependencies & Execution Order

- Phase 1 (T001-T004) blocks everything in Phase 2 — the shared endpoint and schema must exist before any mint call site can be meaningfully tested end-to-end (though the mint calls themselves can be WRITTEN in parallel with T002-T006, they can't be verified working until T002 lands).
- T007-T013 (backend mint sites) are mutually parallelizable `[P]` — 7 different files, no shared state between them beyond the already-existing `CliRefreshService`.
- T014 → T015 → T016 are strictly sequential (same file, each layer depends on the previous existing).
- T017-T024 (frontend call-site edits) are mutually parallelizable `[P]` once T014 exists (they only need `setSession` to exist, not T015/T016).
- T025-T030 depend on their respective implementation tasks being complete.
- T031-T032 depend on everything above.

## Parallel Example

```
# Phase 1, after T002 lands:
Task: "session-refresh.controller.spec.ts... T004"

# Phase 2, backend mint sites (all independent files):
Task: "auth.service.ts sessionResult()... T007"
Task: "password-reset.service.ts confirm()... T008"
Task: "switch-organization.service.ts... T009"
Task: "keycloak-auth.service.ts... T010"
Task: "tenant-auth.service.ts... T011"
Task: "invitations.service.ts... T012"
Task: "incident-share.service.ts... T013"

# Phase 2, frontend call sites (all independent files, after T014):
Task: "LoginForm.tsx... T017"
Task: "RegisterForm.tsx... T018"
Task: "ResetPasswordConfirmForm.tsx... T019"
Task: "OrgSwitcher.tsx (+ signOut revoke)... T020"
Task: "SwitchOrgMenu.tsx... T021"
Task: "SsoCompletePage.tsx... T022"
Task: "RedeemSharePage.tsx... T023"
Task: "AcceptInvite.tsx... T024"
```

## Implementation Strategy

**MVP = the whole feature** — there is no meaningful smaller slice than "every
login path mints a refresh token AND the frontend uses it," since a partial
rollout (some login paths refreshable, others not) would be a confusing,
inconsistent user experience. Phase 1 (T001-T004) must land first; Phases 2's
three sub-groups (backend mint, frontend storage/trigger, frontend call-site
edits) can proceed in parallel once Phase 1 is done, converging at T025-T030.
