# Tasks: Username/Password Auth + Incident Share

**Input**: Design documents from `specs/037-password-auth-incident-share/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md

**Tests**: Included — the repo's established convention (Testcontainers integration tests
alongside every auth-adjacent flow, e.g. `onboarding.integration-spec.ts`) and Constitution
Principle VII (test-backed delivery) both call for it.

**Organization**: Grouped by user story (spec.md priorities) for independent implementation/testing.

**Status**: All phases complete and verified (full core-api integration suite, persistence RLS
suite, web unit suite — all green; US1/US2/US4/US5 additionally click-tested live in a browser
against the real dev stack). T020's "narrow magic-link" landed as a full retirement rather than
a narrowing: the old general-purpose `/onboarding/magic-link` + `/onboarding/verify` endpoints,
`MagicLinkService`, and the `magic_link_tokens` table were removed outright (migration 0014) —
their two remaining jobs are fully covered by the new incident-invite ticket (US3) and
`password_reset_tokens` (US5), and leaving the old general-login endpoint live alongside native
register/login would have left FR-008 untrue at the API level. This touched ~40 integration
test files' shared `onboardUser()` bootstrap helper (mechanical migration to register-or-login);
see the `feat(037)!` commit for the full rationale.

## Phase 1: Setup

- [x] T001 Add `argon2` as a dependency of `apps/core-api/package.json` (research.md Decision 1)
- [x] T002 [P] Confirm/document the Testcontainers + MailHog integration-test harness covers the new `apps/core-api/src/auth/` and `apps/core-api/src/incidents/incident-share*` modules (extend `apps/core-api/test/integration/flows.ts` helpers if a shared `registerUser`/`loginUser` helper is worth adding, mirroring the existing `onboardUser` helper)

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [x] T003 Add `passwordHash String? @map("password_hash")` to the `User` model in `libs/persistence/prisma/schema.prisma` (data-model.md)
- [x] T004 [P] Add the `PasswordResetToken` model to `libs/persistence/prisma/schema.prisma`, structurally identical to `MagicLinkToken` (data-model.md)
- [x] T005 Generate and apply the Prisma migration for T003+T004 (`pnpm nx run persistence:db:generate`, new file under `libs/persistence/prisma/migrations/`)
- [x] T006 [P] Add `RegisterSchema`, `LoginSchema`, `PasswordResetRequestSchema`, `PasswordResetConfirmSchema` to a new `libs/contracts/src/dto/auth.ts` (contracts/api.md)
- [x] T007 Extract `MagicLinkService.signSession()` (`apps/core-api/src/onboarding/magic-link.service.ts`) into a shared session-issuing provider (e.g. `apps/core-api/src/onboarding/session-issuer.service.ts`) so both the existing magic-link flow and the new password-login flow issue byte-identical session JWTs (research.md Decision 4)
- [x] T008 Scaffold `apps/core-api/src/auth/auth.module.ts` (empty; providers/controllers wired in per-story below) and register it in `apps/core-api/src/app.module.ts`

**Checkpoint**: Foundation ready — user story implementation can begin.

---

## Phase 3: User Story 1 - Register with a username and password (Priority: P1) 🎯 MVP

**Goal**: A visitor can create a native account with email+password and land immediately signed in.

**Independent Test**: `POST /auth/register` with a new email+password returns a usable session; repeating with the same email is rejected without creating a duplicate account.

### Tests for User Story 1

- [x] T009 [P] [US1] Integration test covering spec.md US1 acceptance scenarios 1-3 (new account + immediate session; duplicate-email rejection; weak-password rejection) in `apps/core-api/test/integration/auth.integration-spec.ts`

### Implementation for User Story 1

- [x] T010 [US1] Implement `AuthService.register(email, password)` in `apps/core-api/src/auth/auth.service.ts`: argon2id-hash the password, create the `User` with `keycloakSub: 'native:' + randomUUID()` (or set `passwordHash` on an existing passwordless `User` row for that email — data-model.md), reject if `passwordHash` is already set (FR-002)
- [x] T011 [US1] Implement `POST /auth/register` in `apps/core-api/src/auth/auth.controller.ts`, using the T007 session issuer for the response, throttled per research.md Decision 5
- [x] T012 [P] [US1] Web `RegisterForm` in `apps/web/src/features/auth/RegisterForm.tsx` + API client call

**Checkpoint**: US1 fully functional and independently testable.

---

## Phase 4: User Story 2 - Sign in with username and password (Priority: P1) 🎯 MVP

**Goal**: A registered user signs in with email+password as the default method.

**Independent Test**: `POST /auth/login` with correct credentials returns a session; wrong password returns a generic 401; repeated failures are throttled.

### Tests for User Story 2

- [x] T013 [P] [US2] Integration test covering spec.md US2 acceptance scenarios 1-3 (correct login; generic invalid-credentials on wrong password; throttling) in `apps/core-api/test/integration/auth.integration-spec.ts`

### Implementation for User Story 2

- [x] T014 [US2] Implement `AuthService.login(email, password)` in `apps/core-api/src/auth/auth.service.ts`: argon2 verify against `User.passwordHash` (treat `null` as always-reject), generic failure for both wrong-password and unknown-email/no-password-set cases (FR-004)
- [x] T015 [US2] Implement `POST /auth/login` in `apps/core-api/src/auth/auth.controller.ts`, throttled per-IP and per-email (research.md Decision 5)
- [x] T016 [P] [US2] Web `LoginForm` in `apps/web/src/features/auth/LoginForm.tsx`; update the unauthenticated landing route so login (not the old magic-link request form) is the default entry point

**Checkpoint**: US1 + US2 together form the MVP — native registration and login fully replace magic-link as the default path.

---

## Phase 5: User Story 3 - Magic link opens a specific, newly-created incident (Priority: P2)

**Goal**: Magic-link email delivery is preserved but repurposed to open exactly one newly-created incident.

**Independent Test**: Creating an incident sends a single-use link; opening it lands directly in that incident; reuse or cross-incident presentation is rejected.

### Tests for User Story 3

- [x] T017 [P] [US3] Integration test covering spec.md US3 acceptance scenarios 1-3 (valid link → direct incident entry; reused/expired link → denied; mismatched-incident ticket → denied) in `apps/core-api/test/integration/incident-invite.integration-spec.ts`

### Implementation for User Story 3

- [x] T018 [US3] Create `apps/core-api/src/incidents/incident-share.service.ts` modeled on `apps/core-api/src/edge/edge-share.service.ts`: `mint`/`redeem`/`consume` for a `landfall-incident-invite-ticket` audience (data-model.md)
- [x] T019 [US3] Hook incident creation (`apps/core-api/src/incidents/incidents.service.ts`) to auto-mint an invite ticket and email it via the existing SMTP transporter (reuse `MagicLinkService`'s mailer setup)
- [x] T020 [US3] Narrow `apps/core-api/src/onboarding/magic-link.controller.ts` + `magic-link.service.ts`: remove/gate the general "sign in to your account" path per contracts/api.md's flagged decision, leaving only the incident-invite email-send responsibility
- [x] T021 [US3] Implement `POST /o/:slug/incidents/:incidentId/share/redeem` (unguarded — the ticket is the credential) in a new `apps/core-api/src/incidents/incident-share.controller.ts`

**Checkpoint**: US3 functional independently of US4.

---

## Phase 6: User Story 4 - Share an incident with another person (Priority: P2)

**Goal**: A war-room member can generate a human-facing share link on demand.

**Independent Test**: Clicking "Share" produces a link; an unauthenticated recipient joins as guest only if `guestJoinEnabled`; an existing-account recipient lands directly in the incident.

### Tests for User Story 4

- [x] T022 [P] [US4] Integration test covering spec.md US4 acceptance scenarios 1-4 (one-click mint; guest join gated by org setting; existing-member direct entry; link stays bounded by existing single-use/expiry) in `apps/core-api/test/integration/incident-share.integration-spec.ts`

### Implementation for User Story 4

- [x] T023 [US4] Add `mint` for a distinct `landfall-human-share-ticket` audience to `incident-share.service.ts` (T018) — `redeem`/`consume` are shared with US3, differentiated only by audience claim
- [x] T024 [US4] Implement `POST /o/:slug/incidents/:incidentId/share` (guarded, member-authorized — same guard chain as `edge.controller.ts`'s mint route) in `incident-share.controller.ts`
- [x] T025 [P] [US4] Web `ShareIncidentDialog.tsx` in `apps/web/src/features/warroom/` (sibling to the existing `AgentShareDialog.tsx`), wired to a new "Share" action in `apps/web/src/pages/WarRoomPage.tsx`

**Checkpoint**: US3 + US4 together complete the incident-share-link infrastructure.

---

## Phase 7: User Story 5 - Reset a forgotten password (Priority: P2)

**Goal**: A user can self-serve recover access via an emailed reset link.

**Independent Test**: Requesting a reset for a registered email sends a link; confirming it with a new password invalidates the old one; the link is single-use; unregistered emails get an identical response with no email sent.

### Tests for User Story 5

- [x] T026 [P] [US5] Integration test covering spec.md US5 acceptance scenarios 1-4 (reset link issuance; successful reset + old password stops working; reused/expired link rejected; unregistered email gets identical non-enumerable response) in `apps/core-api/test/integration/password-reset.integration-spec.ts`

### Implementation for User Story 5

- [x] T027 [US5] Implement `apps/core-api/src/auth/password-reset.service.ts`: `request(email)` (creates `PasswordResetToken`, emails link, always resolves per FR-016) and `confirm(token, newPassword)` (validates + consumes the token, argon2-hashes the new password onto `User.passwordHash`, signs a session)
- [x] T028 [US5] Implement `POST /auth/password-reset` + `POST /auth/password-reset/confirm` in `apps/core-api/src/auth/password-reset.controller.ts`, throttled like the magic-link request endpoint
- [x] T029 [P] [US5] Web `ResetPasswordForm.tsx` (request step) + `ResetPasswordConfirmForm.tsx` (confirm step) in `apps/web/src/features/auth/`, linked from `LoginForm`

**Checkpoint**: All five user stories independently functional — feature complete.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [x] T030 [P] Update doc comments in `libs/contracts/src/dto/onboarding.ts` to reflect the magic link's narrowed, incident-scoped purpose
- [x] T031 Verify the global `AuditInterceptor` captures register/login/password-reset/incident-share events with actor+outcome (Constitution Principle IV)
- [x] T032 Run `specs/037-password-auth-incident-share/quickstart.md` end-to-end against the local dev stack
- [x] T033 Update root `CLAUDE.md`'s "Merged to `main`" list with a `037-password-auth-incident-share` entry once shipped (repo convention — see existing entries for 024/031 etc.)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup — BLOCKS all user stories (schema + shared session issuer + DTOs are used by every story).
- **User Stories (Phase 3-7)**: all depend on Foundational. US1 and US2 (P1) form the MVP and should ship together (US2 needs US1's registered accounts to sign in against, but US2's login logic itself has no code dependency on US1's controller). US3 and US4 (P2) share `incident-share.service.ts` (US4 extends what US3 creates in T018) but are independently testable per their own acceptance scenarios. US5 (P2) is independent of US3/US4, depends only on Foundational + the `User.passwordHash` column US1 also uses.
- **Polish (Phase 8)**: after all desired stories are complete.

### Recommended Order

P1 first (US1 → US2 = MVP), then P2 stories in any order (US3, US4, US5) — US4 benefits from following US3 since it reuses `incident-share.service.ts`, but does not strictly require it to be merged first (T023 can be developed in parallel with T018-T021 against the same file with normal merge coordination).

### Parallel Opportunities

- T001-T002 (Setup) in parallel.
- T003, T004, T006 (Foundational, different files) in parallel; T005 (migration) depends on T003+T004; T007-T008 depend on nothing else in Phase 2 and can run alongside T003-T006.
- Within each story, the `[P]`-marked web task can run in parallel with that story's backend implementation tasks once the contract (Phase 2 DTOs) is fixed.
- US5 (Phase 7) can be developed in parallel with US3/US4 (Phase 5/6) by a different contributor once Phase 2 is done.

---

## Implementation Strategy

### MVP First

1. Phase 1 (Setup) → Phase 2 (Foundational) → Phase 3 (US1) → Phase 4 (US2).
2. **STOP and VALIDATE**: register + login work end to end, replacing magic-link as the default sign-in path.
3. Ship/demo if ready — this alone satisfies the "switch from magic link to username/password" half of the original request.

### Incremental Delivery

1. Foundation → US1 → US2 (MVP: native auth).
2. Add US3 (magic link repurposed to incident invites) → validate independently.
3. Add US4 (human share link) → validate independently — naturally follows US3 since it reuses the same service.
4. Add US5 (password reset) → validate independently — closes the gap US2 opens (no more email-based account recovery once magic-link stops doing double duty).
5. Phase 8 polish.
