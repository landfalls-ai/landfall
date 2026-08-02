# Tasks: Org-First Sign-In

**Input**: `specs/045-org-first-signin/` — spec.md, plan.md, research.md, data-model.md,
contracts/org-signin.md, quickstart.md
**Branch**: `045-org-first-signin`

**Tests**: included and non-optional. The spec's success criteria name specific assertion forms
(SC-002 "asserted against the function itself", SC-008 "asserted, not eyeballed", SC-011
"indistinguishable in body *and* timing"), so the tests are requirements, not garnish.

## Format: `[ID] [P?] [Story] Description`

- **[P]** — parallelisable (different file, no dependency on another unfinished task)
- **[Story]** — US1 / US2 / US3, or `FDN` for foundational, `POL` for cross-cutting policy

---

## Phase 1: Setup

- [x] T001 Point `.specify/feature.json` at `specs/045-org-first-signin` **before running any
      speckit phase**, and commit it. `setup-plan.sh` overwrites `plan.md` for whatever that file
      names; on `main` it named 043, and running a phase without this blanks 043's plan.
- [x] T002 Confirm no migration is needed: every field is from 043's `0020_org_sso_policy`
      (`is_internal`, `sso_required`, `owner_user_id`, `session_generation`). Recorded in
      `data-model.md` as an explicit read set.

---

## Phase 2: Foundational (blocking)

**Everything in Phase 3+ depends on these. No user-visible behaviour ships here.**

- [x] T003 [FDN] Add `OrgAuthMethodsViewSchema` + `OrgAuthMethodsView` to
      `libs/contracts/src/dto/tenant-idp.ts` — the projection of `AuthBranch` that drops
      `providerId`, `displayName` and `issuer` (data-model.md §1).
- [x] T004 [FDN] Add optional `orgSlug` to `LoginSchema` and add `SwitchOrganizationSchema` /
      `SwitchOrganizationView` in `libs/contracts/src/dto/auth.ts`.
- [x] T005 [FDN] Add optional `sessionOrganization` to `MeProfileSchema` in
      `libs/contracts/src/dto/onboarding.ts`.
- [x] T006 [FDN] `apps/core-api/src/tenant-idp/org-signin.service.ts` — `OrgSignInService`:
      `resolveBranch(slug)` (the single non-test caller of `resolveAuthBranch` in `apps/`) and
      `methodsFor(slug)` (the wire projection). Fixed two-query plan with `UNMATCHABLE_TENANT_ID`;
      audit `auth.branch_unavailable` + log `operatorError` when the branch list is empty.
- [x] T007 [FDN] `apps/core-api/src/tenant-idp/org-signin.controller.ts` —
      `GET /o/:slug/auth/methods`, `@Throttle(20/60s)`, always `200`.
- [x] T008 [FDN] Mount `OrgSignInController` + `KeycloakAuthController` on `TenantIdpModule`
      **outside** the `TENANT_IDP_ENABLED` ternary (research D3), and export `SignInStateStore` /
      `OidcClientFactory` where needed.

**Checkpoint**: the branch decision is reachable from an unauthenticated browser.

---

## Phase 3: User Story 1 — choose an org, then authenticate the way it says (P1) 🎯 MVP

**Goal**: from one starting URL, three differently-configured organizations reach three different,
correct screens, and none renders another branch's credential field.

**Independent test**: quickstart §2's table.

### Backend

- [x] T009 [US1] `apps/core-api/src/tenant-idp/keycloak-auth.service.ts` — construct Keycloak's
      `DiscoveredMetadata` from `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}` using the same expression
      `token-verifier.ts` pins (research D2); `start()` writes the sign-in state **before**
      contacting Keycloak; `callback()` redeems it, cross-checks the path slug, re-asserts the
      branch, exchanges + verifies via `OidcClientFactory`, resolves the subject **only** through
      `UserIdentity(provider='keycloak', issuer, subject)`, requires an active membership, mints
      `{ amr:'keycloak', tid, sgen }`, audits. No JIT provisioning on this branch.
- [x] T010 [US1] `apps/core-api/src/tenant-idp/keycloak-auth.controller.ts` —
      `GET /o/:slug/auth/keycloak/start` (302, `@Throttle(30/60s)`) and
      `GET /o/:slug/auth/keycloak/callback` (302 to `/auth/sso/complete`, or back to the picker with
      `?signin=unavailable` on refusal).
- [x] T011 [US1] `apps/core-api/src/auth/auth.service.ts` — optional `orgSlug` on `login()`:
      re-resolve the branch, refuse with the *same* `401 Invalid email or password` when password is
      not offered, otherwise mint a pinned session (research D5). Absent `orgSlug` ⇒ unchanged.
- [x] T012 [US1] `apps/core-api/src/auth/auth.controller.ts` — pass `orgSlug` through; register
      `OrgSignInService` as a provider of `PasswordAuthModule`'s dependency graph.

### Frontend

- [x] T013 [P] [US1] `apps/web/src/api/orgSignin.ts` — `getOrgAuthMethods`,
      `switchOrganization`.
- [x] T014 [US1] `apps/web/src/features/auth/OrgAuthGate.tsx` — render **exactly** what the resolver
      returned: password form, an SSO/Keycloak redirect, or the "sign-in unavailable, contact
      support" state with **no password affordance and no recovery link** (FR-004/FR-006).
- [x] T015 [US1] `apps/web/src/features/auth/LoginForm.tsx` — optional `orgSlug` prop; skip the
      email-blur discovery probe when it is set (the org-first path already knows the branch).

### Tests

- [x] T016 [P] [US1] `org-signin.service.spec.ts` — **SC-002**: for every configuration in 043's own
      `branch-resolver.spec.ts` matrix, the offered methods equal `resolveAuthBranch`'s output,
      asserted by calling that function in the test rather than restating its policy.
- [x] T017 [P] [US1] `org-signin.service.spec.ts` — **SC-003**: internal org + no Keycloak ⇒
      `{methods:[]}`, `operatorError` logged/audited, no password.
- [x] T018 [P] [US1] `keycloak-auth.service.spec.ts` — state written before the redirect; slug
      cross-check; unknown subject refused; non-internal org refused.
- [x] T019 [P] [US1] `apps/core-api/src/auth/org-pinned-login.spec.ts` — **SC-010**: `orgSlug`
      absent ⇒ byte-identical to today (unpinned). Password refused for a no-password branch, with
      the same body as a wrong password.
- [x] T020 [P] [US1] `apps/web/src/features/auth/OrgAuthGate.test.tsx` — **SC-001/SC-004**: no
      `type="password"` in the rendered markup for the sso, keycloak or empty branches.

**Checkpoint**: US1 is independently shippable. The resolver has a non-test caller (SC-005).

---

## Phase 4: User Story 2 — come back to an org you have used before (P2)

- [x] T021 [P] [US2] `apps/web/src/features/auth/orgRecall.ts` — pure storage module (no
      `import.meta`, so it is unit-testable under the repo's node-env jest): `{slug, displayName,
      lastUsedAt}`, max 5, 90-day expiry **on read**, `forgetOrg` removing the key entirely when the
      list empties, and `[]` on any malformed value.
- [x] T022 [US2] `apps/web/src/features/auth/OrgPicker.tsx` — typed slug + the recall list + a
      per-entry remove control; selecting a recalled org performs the **same fresh lookup** as typing
      it (FR-005/FR-014, SC-009).
- [x] T023 [US2] Record the organization on a **successful, authenticated** entry only, with the
      display name from `GET /me` — never from the public lookup, which returns no name.
- [x] T024 [P] [US2] `orgRecall.test.ts` — **SC-008** (exactly three keys; no email/id/token),
      **SC-012** (never more than 5; a 91-day-old entry is gone on read), and removal leaving
      nothing.

---

## Phase 5: User Story 3 — create an org, or join one you were invited to (P3)

- [x] T025 [US3] Surface "create an organization" and "I have an invitation" on the picker, routing
      into the **existing** onboarding and invitation flows unchanged (both already exist; this
      story is surfacing them at the new entry point).
- [x] T026 [US3] Confirm a newly created organization defaults to the password branch — it does,
      structurally: `is_internal` is operator-set via SQL only, and a fresh org has no provider, so
      the resolver's step 5 applies. No code change; asserted in `org-signin.service.spec.ts`.

---

## Phase 6: Session precedence (FR-023–FR-026) — cross-cutting

**This is the part that changes existing behaviour, so it lands after US1 is green.**

- [x] T027 [POL] `apps/core-api/src/onboarding/me.service.ts` + `me.controller.ts` — additive
      `sessionOrganization`, derived from the session's `tid` **only**.
- [x] T028 [POL] `apps/core-api/src/auth/auth.controller.ts` +
      `apps/core-api/src/auth/switch-organization.service.ts` — `POST /auth/switch-organization`
      (research D6): active membership required, branch re-resolved, re-mint only for
      `pwd`→password, otherwise return the target's `startUrl`. The old session is never modified.
- [x] T029 [POL] `apps/web/src/pages/OnboardingFlow.tsx` — **FR-023**: a valid session resolves its
      destination from `GET /me`'s `sessionOrganization`, never from `localStorage`; any failure
      falls back to the picker rather than an error (FR-026). Signed out ⇒ `OrgPicker`.
- [x] T030 [POL] `apps/web/src/pages/OrgDashboardPage.tsx` — the existing "Switch organization"
      button uses the new action instead of clearing the cache and hoping; sign-out returns to the
      picker with the recall list intact (FR-024).
- [x] T031 [P] [POL] `apps/core-api/src/auth/org-pinned-login.spec.ts` — **SC-014**: a session
      pinned to A is refused on B's routes (`assertOrgPin`), and a switch produces a *differently*
      pinned credential rather than an unpinned one.

---

## Phase 7: Verification

- [x] T032 `pnpm nx run-many -t typecheck --skip-nx-cache` — all projects, test files included.
- [x] T033 `pnpm nx run-many -t test --skip-nx-cache` — all projects.
- [x] T034 Confirm `git diff` on `libs/auth/src/branch-resolver.ts` is **empty** (FR-016) and that
      `resolveAuthBranch` has exactly one definition and ≥1 non-test caller in `apps/` (SC-005).
- [x] T035 Confirm no file under `libs/persistence/prisma/` changed and no migration was added.

---

## Deliberately NOT done (needs a human, or is out of scope)

- **A live browser round trip through Keycloak on `dev`.** Everything is unit-asserted; the flow has
  never been exercised end-to-end by a browser, and it cannot be from here. quickstart §8 item 1.
- **Flipping `landfall` to authenticate through Keycloak in production use** (FR-022/SC-006's live
  half) — that is the same operator step, and doing it before the browser check would be a lockout.
- **Removing the password branch from `POST /auth/login` for orgs that should not have it** when no
  `orgSlug` is supplied — explicitly out of scope in the spec, and the step that can lock people out.
- **Reconciling 043's FR-043/SC-009 with this feature's FR-006.** A spec-level decision on another
  branch (`fix/043-breakglass-amendment`), not a code change here.
