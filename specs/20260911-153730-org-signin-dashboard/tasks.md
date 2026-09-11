---
description: "Task list for Landfall Edge organization sign-in and dashboard"
---

# Tasks: Landfall Edge Organization Sign-In & Dashboard

**Input**: Design documents from `specs/20260911-153730-org-signin-dashboard/`
**Prerequisites**: plan.md, spec.md, research.md (R1-R8), data-model.md, contracts/

**Tests**: Included — Constitution Principle VII (spec-driven, test-backed) and this repo's own
conventions (every cited precedent controller/service ships tests) make this the norm here, not an
opt-in.

**Organization**: Tasks are grouped by user story (spec.md's US1/US2/US3) so each is independently
implementable and testable. Every task cites the exact file path from `plan.md`'s Project Structure and
the exact research.md decision (R1-R8) or data-model.md section it implements — no task here should
need re-deriving context the plan already settled.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1 / US2 / US3, per spec.md's priorities

---

## Phase 1: Setup

**Purpose**: Scaffolding only — no behavior yet.

- [ ] T001 [P] Create `apps/core-api/src/postmortems/` NestJS module skeleton (empty controller +
      module class), register `PostmortemsModule` in the app's root module — prerequisite for T036.
- [ ] T002 [P] Create `apps/core-api/src/organizations/members.controller.ts` skeleton (empty
      controller, no route yet), register on the existing `OrganizationsModule` — prerequisite for
      T037.
- [ ] T003 [P] Create `apps/edge/src/daemon/mirror/credential-store.ts` skeleton (empty class shell) —
      prerequisite for T005.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The session substrate and verb-category plumbing every user story builds on
(research.md R1, R3, R4). **No user story is independently testable until this phase is done.**

- [ ] T004 Add `webBase` to `DaemonOptions` and thread an `openBrowser` implementation
      (`execFile('/usr/bin/open', [url])`, no shell, matching this daemon's existing
      `execFileSync`-only discipline) into `signIn()`'s `SignInOptions` in
      `apps/edge/src/daemon/main.ts`. Source `webBase` from a new `LANDFALL_WEB_BASE` env var,
      mirroring the existing `LANDFALL_API_BASE` convention. (research.md R1's "previously unlisted
      wiring" finding.)
- [x] T005 [P] Implement `KeychainCredentialStore` in `apps/edge/src/daemon/mirror/credential-store.ts`
      (fills T003's skeleton) — same `KEYCHAIN_SERVICE = 'ai.landfalls.edge'` and `execFileSync`-only
      pattern as `KeychainMirrorKeyStore` (`mirror/crypto.ts`), with public `read()`/`write(value:
      string)`/`delete()` for a variable-length secret, account key `'org-session-refresh-token'`. A new
      class, not a literal extension (research.md R3's corrected decision).
- [x] T006 [P] **Corrected during implementation**: `KeychainMirrorKeyStore` itself has no existing
      direct unit test to mirror (only exercised via `InMemoryMirrorKeyStore` elsewhere) — added
      `apps/edge/test/credential-store.spec.ts` mocking `node:child_process`'s `execFileSync` directly,
      the standard safe approach. 9/9 tests pass (read/write/delete, read-back mismatch, Keychain
      refusal, no shell usage). (depends on T005)
- [ ] T007 Add a new `private orgAccessToken?: string` field to `EdgeAgentDaemon`
      (`apps/edge/src/daemon/main.ts`), deliberately distinct from the existing `accessToken` field
      (the 8-hour incident session), plus a second, independently-constructed `ControlPlaneClient`
      instance whose token closure reads `this.orgAccessToken` — built once at daemon startup, not
      inside `join`/`joinRoom`. (research.md R4's corrected decision; data-model.md §1.)
- [x] T008 Implement `POST /auth/edge-refresh` and `POST /auth/edge-logout` in a new
      `apps/core-api/src/tenant-idp/edge-refresh.controller.ts`, delegating entirely to the existing
      `CliRefreshService` — mirrors `session-refresh.controller.ts`'s "thin, honestly-named sibling"
      pattern exactly (no `SessionAuthGuard`, since it must work with an already-expired access token).
      Registered on `TenantIdpModule` (unconditional block, alongside its two siblings).
      (research.md R2; contracts/core-api-endpoints.md §1-2.)
- [x] T009 [P] **Corrected during implementation**: no `*.controller.spec.ts` file exists for either
      sibling controller (`cli-refresh.controller.ts`/`session-refresh.controller.ts`) — this
      codebase's actual convention is a structural mounting test in `tenant-idp.module.spec.ts` (refresh
      *logic* is already fully covered once, at the service layer, by `cli-refresh.service.spec.ts`,
      shared by all three controllers). Extended `tenant-idp.module.spec.ts` with the same
      unconditional-mounting regression-lock pattern already applied to `CliHandoffController`, for
      `EdgeRefreshController`. 14/14 tests pass. (depends on T008)
- [ ] T010 [P] Add the `AgedOrg<T>` type and the `ORG_VERBS`/`settings.*` verb-name declarations to
      `apps/edge/src/daemon/ipc/protocol.ts`, with a one-line comment on `FORBIDDEN_VERBS` (`:298`)
      explaining why `org.session` is safe despite the bare `'session'` prohibition (it never returns a
      token — see the hard invariant in `contracts/edge-org-verbs.md`). (research.md R4's corrected
      decision; contracts/edge-org-verbs.md.)
- [ ] T011 Update `apps/edge/src/panel/main.ts`'s preload-bridge `Set` construction (`:314`) to
      `[...READ_VERBS, ...WRITE_VERBS, ...LIFECYCLE_VERBS, ...ORG_VERBS]`. (depends on T010)
- [ ] T012 Update `apps/edge/src/panel/preload.ts`'s separate `ALLOWED` set (`:43-47`) the same way —
      this is a genuinely second allow-list, not a duplicate of T011. (depends on T010)
- [ ] T013 Update `apps/edge/test/panel-surface.spec.ts`'s exact-text regex assertion (`:168`,
      currently `/\[\.\.\.READ_VERBS, \.\.\.WRITE_VERBS, \.\.\.LIFECYCLE_VERBS\]/`) to match the
      updated expression from T011 — this test breaks otherwise. (depends on T011)
- [ ] T014 [P] Add a mirror-image test in `apps/edge/test/us7-daemon-verbs.spec.ts` asserting every
      `ORG_VERBS` verb is accepted with **no** room joined (the opposite of the existing `TOOL_VERBS`
      room-gate assertion at `:91`). (research.md R4's room-independence correction.) (depends on T010)

**Checkpoint**: session substrate (credential storage, org-scoped HTTP client, refresh endpoint,
verb-category plumbing) exists. No user-visible behavior yet — that starts in Phase 3.

---

## Phase 3: User Story 1 - Sign in to my organization (Priority: P1) 🎯 MVP

**Goal**: A user can sign in to Edge, stay signed in across restarts, and sign out — the prerequisite
for everything else.

**Independent Test**: Open the app with no prior session, choose to sign in, complete authentication,
confirm the app knows the user's identity and org; quit/reopen and confirm still signed in; sign out and
confirm return to not-signed-in. (spec.md US1's own Independent Test — no dashboard required yet.)

### Tests for User Story 1

- [ ] T015 [P] [US1] Unit test for the daemon's `signIn()` wiring (webBase/openBrowser supplied, result
      stored) in `apps/edge/test/org-session.spec.ts`.
- [ ] T016 [P] [US1] Unit test for the background refresh timer and expiry/revocation detection in
      `apps/edge/test/org-session-refresh.spec.ts` (FR-011: a failed refresh transitions to
      signed-out, not an ambient error).

### Implementation for User Story 1

- [ ] T017 [US1] Implement the `org.signIn` write verb in `apps/edge/src/daemon/ipc/write-verbs.ts` —
      calls `signIn()` (T004's wiring), stores the resulting `refreshToken` via `KeychainCredentialStore`
      (T005), sets `orgAccessToken` (T007). (depends on T004, T005, T007, T010)
- [ ] T018 [US1] Implement the `org.session` read verb in `apps/edge/src/daemon/ipc/read-verbs.ts` —
      returns `AgedOrg<OrgSessionSummary>`, reading state set by T017/T022, never the raw token.
      (depends on T007, T010)
- [ ] T019 [US1] Implement the `org.signOut` write verb — calls `POST /auth/edge-logout` (T008),
      deletes the Keychain entry via `KeychainCredentialStore.delete()` (T005), clears
      `orgAccessToken` — never touches the incident-session `accessToken` field or `EdgeSessionGrant`
      state (FR-007; data-model.md §1's state-transition diagram). (depends on T005, T007, T008)
- [ ] T020 [US1] Implement the `org.switch` write verb — calls `POST /auth/switch-organization`,
      handling all three outcomes from research.md R6 (corrected): in-place re-mint (swap the Keychain
      token for the new chain), the `startUrl` case (run a **fresh** `signIn()` cycle, then verify the
      returned org matches the request and surface a clear mismatch error rather than silently
      activating the wrong org), and the "no sign-in path available" terminal case
      (`rejected-locally`). (depends on T004, T005, T007, T008, T017)
- [ ] T021 [US1] Implement the `org.list` read verb — proxies `GET /me/organizations` as-is
      (research.md R6). (depends on T007, T010)
- [ ] T022 [US1] Add the background refresh timer to daemon startup: calls `POST /auth/edge-refresh`
      (T008) well before `orgAccessToken`'s 1-hour expiry, swaps the Keychain-held refresh token; on
      failure, transitions the session to signed-out (FR-011, R8) rather than continuing to serve a
      stale token. (depends on T007, T008, T005)
- [ ] T023 [US1] Add daemon-startup session recovery: if a refresh token already exists in the
      Keychain (from a prior run), silently re-derive `orgAccessToken` via `POST /auth/edge-refresh`
      before the panel ever asks — this is what makes FR-003's "remember across restarts" and SC-002's
      "zero additional sign-in steps" true. (depends on T005, T007, T008)
- [ ] T024 [US1] Build the panel's "Sign in" affordance and `org.signIn` trigger in
      `apps/edge/src/panel/ui/App.tsx`, shown whenever `!signedIn` — additive alongside, never
      replacing, the existing first-run/harness-attach UI (FR-008). (depends on T017, T018)
- [ ] T025 [US1] Build a minimal signed-in indicator + sign-out control in
      `apps/edge/src/panel/ui/App.tsx` (the full account/org cluster with org name etc. is US3's
      Settings screen — this is just enough to satisfy US1's own acceptance scenarios on its own).
      (depends on T018, T019)
- [ ] T026 [US1] Add `readOrgSession()` / `signIn()` / `signOut()` / `switchOrg()` client helpers to
      `apps/edge/src/panel/ui/daemon.ts`, matching the existing `readHarnessIcons()`-style verb-calling
      pattern. (depends on T017-T021)

**Checkpoint**: User Story 1 is fully functional and testable independently — sign in, stay signed in,
sign out. No dashboard yet (that's US2).

---

## Phase 4: User Story 2 - See my organization's incidents, postmortems, and team (Priority: P2)

**Goal**: A signed-in user sees org-wide incidents, postmortems, and the team directory, matching what
the web app shows.

**Independent Test**: Sign in (US1), then confirm incidents/postmortems/team shown match the web app
for the same user, and that selecting an incident opens it as a live war room. (spec.md US2's own
Independent Test — explicitly independent of US3's Settings work.)

### Tests for User Story 2

- [ ] T027 [P] [US2] Unit test coverage for `postmortemStatus` folding in
      `libs/org-metrics/test/metrics.spec.ts` — a `scribe.postmortem.drafted` event on an incident's
      timeline sets `postmortemStatus = 'draft'` and `postmortemUpdatedAt`; no other event type
      changes it. (research.md R5a's corrected single-status decision.)
- [ ] T028 [P] [US2] Unit test coverage in `libs/org-metrics/test/rollup.spec.ts` for the same folding
      through `computeRollup`.
- [ ] T029 [P] [US2] Unit tests for `postmortems.controller.ts` in
      `apps/core-api/src/postmortems/postmortems.controller.spec.ts` — pagination, org-scoping, and an
      explicit test that a redeemed `/j/<code>` guest edge-ticket is refused (research.md R5's
      `SessionAuthGuard` incidentId-param reasoning).
- [ ] T030 [P] [US2] Unit tests for `members.controller.ts` in
      `apps/core-api/src/organizations/members.controller.spec.ts` — active-only filtering, the
      `roleId → Role.key` resolution, `displayName` fallback, confirms `email` is never present in the
      response, and the same guest-edge-ticket-refused test as T029.

### Implementation for User Story 2

- [ ] T031 [US2] Add `postmortemStatus String?` / `postmortemUpdatedAt DateTime?` to the
      `IncidentMetrics` model in `libs/persistence/prisma/schema.prisma`, and generate the new Prisma
      migration (after `0057`). (data-model.md §3)
- [ ] T032 [US2] Extend `computeIncidentMetrics` and the `IncidentMetrics` type in
      `libs/org-metrics/src/{metrics,types}.ts` to fold `scribe.postmortem.drafted`
      (`libs/scribe/src/types.ts:367-369`) into the two new fields. (depends on T031)
- [ ] T033 [US2] Extend `apps/core-api/src/incidents/incident-metrics.store.ts`'s `toRowData` /
      `toLibraryMetrics` with the two new fields, keeping them exact inverses of each other (FR-005).
      (depends on T031, T032)
- [ ] T034 [US2] Wire `IncidentsService.computeRollup` (`incidents.service.ts:1050-1068`) to persist the
      newly-folded fields inside the same transaction as the timeline append (Principle IV). (depends
      on T033)
- [ ] T035 [US2] Implement the one-time backfill job in
      `apps/core-api/src/postmortems/backfill-postmortem-status.ts` — folds every existing incident's
      timeline once so historical postmortems aren't invisible until their next unrelated event
      (research.md R5a's blast-radius finding). Run it as part of this feature's deploy, not left
      implicit. (depends on T034)
- [ ] T036 [US2] Implement `GET /o/:slug/postmortems` in
      `apps/core-api/src/postmortems/postmortems.controller.ts` (fills T001's skeleton) —
      `SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission('member', {objectType:'organization',
      param:'slug'})`, keyset pagination matching `IncidentsController`'s existing list route.
      (contracts/core-api-endpoints.md §3) (depends on T034)
- [ ] T037 [US2] Implement `GET /o/:slug/members` in `apps/core-api/src/organizations/
      members.controller.ts` (fills T002's skeleton) — same guard stack as T036,
      `Membership.status = 'active'` filter (broader than the existing admins-only route), `role` via
      the existing `roleId → Role.key` join `org-admin.ts:62` already performs, `displayName` fallback,
      **no `email`** in the response (research.md R5b). (contracts/core-api-endpoints.md §4)
- [ ] T038 [US2] Implement the `org.dashboard` read verb in `apps/edge/src/daemon/ipc/read-verbs.ts` —
      composes the incidents sub-view (proxying the existing `GET /o/:slug/incidents`), the postmortems
      sub-view (T036), and the members sub-view (T037), each independently wrapped in `AgedOrg<T>` so
      one slow/unreachable sub-fetch never blocks the others (FR-010). (depends on T007, T010, T036,
      T037)
- [ ] T039 [P] [US2] Unit tests for `org.dashboard`'s per-sub-view staleness/empty-vs-stale behavior in
      `apps/edge/test/org-dashboard.spec.ts`. (depends on T038)
- [ ] T040 [US2] Build `apps/edge/src/panel/ui/Dashboard.tsx` — incidents/postmortems/members lists,
      an honest empty state distinct from a stale-data indicator (FR-010), and an "open as war room"
      action on each incident that reuses the existing join-by-code UI path (FR-005). (depends on T038)
- [ ] T041 [US2] Wire `Dashboard.tsx` into `apps/edge/src/panel/ui/App.tsx` as the home surface shown
      once signed in. (depends on T024, T040)

**Checkpoint**: User Stories 1 and 2 both independently functional — sign in, see the org-wide
dashboard, open an incident as a war room.

---

## Phase 5: User Story 3 - Manage my account and this machine's settings (Priority: P3)

**Goal**: One combined Settings screen for account/org info and machine-level app preferences.

**Independent Test**: Open Settings as a signed-in user, confirm both clusters are present, readable,
and changeable, independent of what US1/US2 currently contain. (spec.md US3's own Independent Test.)

### Tests for User Story 3

- [ ] T042 [P] [US3] Unit tests for the `settings.get` / `settings.set` verbs in
      `apps/edge/test/settings-verbs.spec.ts` — persistence round-trip, fail-soft on a corrupt/missing
      file, and confirmation that `settings.set` also calls Electron's `setLoginItemSettings`.

### Implementation for User Story 3

- [ ] T043 [P] [US3] Add `settings.json` read/write helpers in `apps/edge/src/panel/main.ts` —
      `mkdirSync` + `writeFileSync`, fail-soft, validated on read, matching `windowStatePath()`'s
      existing exact pattern (`:62-115`). (data-model.md §5)
- [ ] T044 [US3] Implement the `settings.get` / `settings.set` verbs (`ipc/read-verbs.ts`,
      `ipc/write-verbs.ts`) — `settings.set` calls `app.setLoginItemSettings({ openAtLogin })` in the
      same operation as the `settings.json` write, so the two never disagree. (depends on T010, T043)
- [ ] T045 [US3] Build `apps/edge/src/panel/ui/Settings.tsx` — account/org cluster (from `org.session`,
      T018) visually separated from the machine-level cluster (the `launchAtLogin` toggle, T044); shows
      a sign-in invitation in place of account info when not signed in (FR-009's own acceptance
      scenario 3), with machine-level settings remaining available regardless. (depends on T018, T044)
- [ ] T046 [US3] Build `apps/edge/src/panel/ui/OrgSwitcher.tsx` — lists orgs via `org.list` (T021),
      switches via `org.switch` (T020), including the mismatch-error UX from research.md R6's corrected
      design (surfacing "your browser is still signed in to `<org A>`" rather than silently
      mis-switching). (depends on T020, T021)
- [ ] T047 [US3] Wire `Settings.tsx` and `OrgSwitcher.tsx` into `App.tsx`'s navigation. (depends on
      T024, T045, T046)

**Checkpoint**: all three user stories independently functional.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T048 [P] Update `apps/edge/test/ipc-server.spec.ts`'s exact verb-list assertions to include the
      new `ORG_VERBS`/`settings.*` names (mirrors the existing pattern this file already uses for
      `READ_VERBS`/`icons`). (depends on Phase 2-5 verb work)
- [ ] T049 [P] Add an integration test covering the spec's first edge case: a user signs in on a machine
      that is also mid-incident via a directly shared `/j/<code>` link — confirm the incident session
      keeps working unchanged and the two never interfere (FR-008; data-model.md §1's field
      separation). (depends on T017-T023)
- [ ] T050 [P] Confirm SC-006 by running the existing `/j/<code>` join-flow and harness-attach test
      suites unmodified — no change in pass rate or behavior after this feature ships.
- [ ] T051 Run `quickstart.md` end-to-end manually (all 5 sections), including the corrected §2
      local-vs-deployed comparison procedure.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — all three tasks are independent skeleton creations.
- **Foundational (Phase 2)**: Depends on Setup. **Blocks all three user stories** — the session
  substrate (Keychain store, org-scoped client, refresh endpoint, verb-category plumbing) is shared
  infrastructure every story's own tasks reference.
- **User Story 1 (Phase 3)**: Depends on Foundational only. This is the MVP.
- **User Story 2 (Phase 4)**: Depends on Foundational; its dashboard UI additionally depends on US1's
  `App.tsx` sign-in wiring (T024) being in place, but its backend work (T031-T037) can proceed in
  parallel with US1.
- **User Story 3 (Phase 5)**: Depends on Foundational; its Settings screen depends on US1's `org.session`
  verb (T018) and `App.tsx` (T024), but its `settings.json`/login-item work (T043, T044) is independent
  of both other stories and can start immediately after Phase 2.
- **Polish (Phase 6)**: Depends on whichever of Phases 3-5 are in scope for a given delivery slice.

### Parallel Opportunities

- Phase 1: T001, T002, T003 — fully parallel.
- Phase 2: T005/T006 (Keychain store), T008/T009 (edge-refresh endpoint), and T010 (protocol types) can
  all proceed in parallel once T004 lands (T004 touches the same file, `main.ts`, as T007 — sequence
  those two).
- Once Phase 2 is done: **US1, and US2's backend track (T031-T037), and US3's settings track
  (T043, T044) can all start in parallel** — only their respective UI-wiring tasks (T041, T045, T047)
  need US1's `App.tsx` work (T024) first.
- Within US2: T027/T028 (org-metrics tests) and T029/T030 (controller tests) are all `[P]`.

---

## Parallel Example: Phase 2 (Foundational)

```bash
# After T004 completes (main.ts's webBase/openBrowser wiring):
Task: "Implement KeychainCredentialStore in apps/edge/src/daemon/mirror/credential-store.ts"
Task: "Implement POST /auth/edge-refresh + /auth/edge-logout in apps/core-api/src/tenant-idp/edge-refresh.controller.ts"
Task: "Add AgedOrg<T> + ORG_VERBS/settings.* declarations to apps/edge/src/daemon/ipc/protocol.ts"
```

## Parallel Example: Post-Foundational

```bash
# Three independent tracks once Phase 2 is done:
Track A (US1): T017-T026 — sign-in, session lifecycle, panel sign-in UI
Track B (US2 backend): T031-T037 — IncidentMetrics extension, postmortems/members endpoints
Track C (US3 settings): T043, T044 — settings.json + setLoginItemSettings, independent of org session
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1: Setup
2. Phase 2: Foundational (blocks everything)
3. Phase 3: User Story 1
4. **STOP and VALIDATE**: run `quickstart.md` §1 independently — sign in, restart, stay signed in, sign
   out. This alone is a real, demonstrable improvement over today's link-only Edge.

### Incremental Delivery

1. Setup + Foundational → session substrate ready
2. User Story 1 → validate → this is the MVP (org sign-in works end to end)
3. User Story 2 → validate → the dashboard is Edge's real payoff
4. User Story 3 → validate → the polish pass (combined Settings)
5. Polish phase → confirm SC-006 (zero regression on existing flows) and run the full quickstart

### Notes

- [P] tasks touch different files with no incomplete-task dependency.
- Every implementation task cites the exact research.md decision (R1-R8) or data-model.md/contracts/
  section it satisfies — when in doubt about *why* a task is shaped the way it is, that citation is the
  answer, not re-litigating the design during implementation.
- Two things must never be touched by any task here: the `aud: landfall-edge` / `EdgeSessionGrant`
  incident credential's shape/TTL, and the `/j/<code>` join / harness-attach flows themselves (spec's
  explicit out-of-scope, re-verified by the senior design review). If an implementation step seems to
  require touching either, stop and treat that as a design-fork signal, not something to route around
  silently.
