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

- [x] T001 [P] **Superseded, done directly**: `postmortems.controller.ts`/`.module.ts`/`.service.ts`
      written in full in Phase 4 (T036) rather than skeleton-then-fill; `PostmortemsModule` registered
      on `AppModule`.
- [x] T002 [P] **Superseded, done directly**: `members.controller.ts` written in full in Phase 4 (T037);
      registered on `OrganizationsModule`.
- [x] T003 [P] **Superseded, done directly**: `credential-store.ts` written in full in Phase 2 (T005).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The session substrate and verb-category plumbing every user story builds on
(research.md R1, R3, R4). **No user story is independently testable until this phase is done.**

- [x] T004 Added `webBase`/`openBrowser` to `DaemonOptions`, `resolveWebBase()`/`openBrowser()` methods
      on `EdgeAgentDaemon` (`execFile('/usr/bin/open', ...)`, no shell), threaded into every `signIn()`
      call site (`orgSignIn`, `orgSwitch`'s fresh-handoff path).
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
- [x] T007 Added `orgAccessToken` + org session fields to `EdgeAgentDaemon`, deliberately separate from
      `accessToken`, plus `getOrgClient()` — a second, lazily-constructed `ControlPlaneClient` reading
      `orgAccessToken`, never shared with `join`/`joinRoom`'s instance. (research.md R4; data-model.md §1.)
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
- [x] T010 [P] Added `AgedOrg<T>`, `ORG_VERBS` (6 verbs), `SETTINGS_VERBS` (declared, not yet
      implemented — deferred to US3), and the `FORBIDDEN_VERBS` rationale comment, to `protocol.ts`.
- [x] T011 Updated `panel/main.ts`'s preload-bridge Set to include `...ORG_VERBS`.
- [x] T012 Updated `panel/preload.ts`'s separate `ALLOWED` set the same way.
- [x] T013 Updated `panel-surface.spec.ts`'s regex assertion; added a new positive test confirming
      `ORG_VERBS` is admitted (unlike `TOOL_VERBS`). 18/18 tests pass.
- [x] T014 **Corrected placement**: implemented as a dedicated test in the new `org-session.spec.ts`
      (below) rather than `us7-daemon-verbs.spec.ts`, since it belongs beside the rest of this feature's
      own suite — asserts every `ORG_VERBS` handler succeeds with no room joined.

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

- [x] T015 [P] [US1] `apps/edge/test/org-session.spec.ts` — 12 tests against a real stub HTTP server
      (extended `stub-control-plane.ts` with `/auth/cli-handoff/poll`, `/auth/edge-refresh`,
      `/auth/edge-logout`, `/me/organizations`, `/auth/switch-organization`), covering sign-in, session
      persistence across a real daemon restart, sign-out, org.list, single-vs-multi-org resolution,
      org.switch (both outcomes), room-independence, and FR-008 non-interference with an active
      incident join. All 12 pass.
- [x] T016 [P] [US1] `apps/edge/test/org-session-refresh.spec.ts` — 4 tests (added `orgRefreshIntervalMs`/
      `orgRefreshRetryIntervalMs` to `DaemonOptions` so the real timer logic runs in milliseconds, not
      45 minutes): quiet rotation, repeated cycles, failure → `expiresSoon`, recovery clears it. All 4
      pass.

### Implementation for User Story 1

- [x] T017 [US1] Implemented as `EdgeDaemon.orgSignIn()` + the `org.signIn` verb handler directly in
      `main.ts`'s `verbs()` (**corrected placement**: `write-verbs.ts`/`createWriteVerbs()` is for the
      panel's idempotency-keyed decision DTOs — `ORG_VERBS` is structurally `TOOL_VERBS`-shaped, an
      outbound-HTTPS proxy, which the live source shows is inlined directly in `verbs()`, not routed
      through a `createXVerbs` factory). Calls `signIn()`, stores the refresh token, sets
      `orgAccessToken`, auto-resolves a single-org user's active org (documented policy).
- [x] T018 [US1] `org.session` verb, inline in `verbs()` — `AgedOrg<OrgSessionSummary>`, never a token.
- [x] T019 [US1] `EdgeDaemon.orgSignOut()` + `org.signOut` verb — revokes server-side, deletes the
      Keychain entry, clears every org field, untouched incident-session state (verified by test).
- [x] T020 [US1] `EdgeDaemon.orgSwitch()` + `org.switch` verb — all three outcomes, including the
      fresh-handoff-with-mismatch-detection path from research.md R6's corrected design.
- [x] T021 [US1] `org.list` verb, inline in `verbs()` — proxies `listMyOrganizations()`.
- [x] T022 [US1] `scheduleOrgRefresh()`/`runOrgRefresh()` — background timer, quiet rotation, distinct
      `orgRefreshFailing` state on failure (never a silent stale continuation, never an auto sign-out).
- [x] T023 [US1] `recoverOrgSession()`, called fire-and-forget at the end of `start()` — verified via a
      real two-daemon-instance restart test.
- [x] T024 [US1] New `OrgSessionBar.tsx` — "Sign in to your organization" button, rendered whenever the
      daemon is reachable, additive alongside the existing join/harness-attach UI (never a gate, FR-008).
- [x] T025 [US1] `OrgSessionBar` also covers the signed-in indicator + sign-out control (one component
      handles both states — the daemon's `signedIn` boolean is the only branch needed at this scope);
      shows a "choose your org in Settings" chip for the not-yet-single-org case rather than hiding it.
- [x] T026 [US1] Added `readOrgSession`/`readOrgList`/`orgSignIn`/`orgSignOut`/`orgSwitch` to
      `panel/ui/daemon.ts`, matching the existing `readHarnessIcons()`/`attachHarness()` call shape.
      Wired into `App.tsx`'s poll loop and render tree. Typecheck clean; full edge suite still 821/836
      (only the pre-existing, unrelated 3 failures); `sc015-first-run.spec.ts` (22 tests, renders
      `App.tsx` directly) confirms the new polling/render path doesn't break existing UI.

**Checkpoint — User Story 1 (P1, MVP) is COMPLETE and independently testable end to end**: sign in via
the panel, stay signed in across a real daemon restart, sign out — 16 daemon-layer tests plus a real
App.tsx render, zero regressions. This is the sign-in flow the original request centered on. Dashboard
(US2) and Settings (US3) are the next, separately-shippable increments per the plan's own MVP-first
strategy.

---

## Phase 4: User Story 2 - See my organization's incidents, postmortems, and team (Priority: P2)

**Goal**: A signed-in user sees org-wide incidents, postmortems, and the team directory, matching what
the web app shows.

**Independent Test**: Sign in (US1), then confirm incidents/postmortems/team shown match the web app
for the same user, and that selecting an incident opens it as a live war room. (spec.md US2's own
Independent Test — explicitly independent of US3's Settings work.)

### Tests for User Story 2

- [x] T027 [P] [US2] **Corrected placement**: no `libs/org-metrics/test/metrics.spec.ts` coverage — the
      fold isn't in that library (see T032's correction). Implemented as
      `apps/core-api/src/incidents/incidents.service.postmortem-fold.spec.ts` (4 tests: sets `draft` +
      timestamp, stays `null` with no event, takes the last of multiple, unaffected by unrelated event
      types), exercised through the real `rebuildIncidentMetrics` → `computeRollup` →
      `rebuildRollupRow` → `tx.incidentMetrics.upsert` path. All pass.
- [x] T028 [P] [US2] **Merged into T027** — the same test file exercises the fold through
      `rebuildIncidentMetrics` (which calls `computeRollup` for real), so there is no separate
      "rollup.spec.ts" layer to duplicate it in.
- [x] T029 [P] [US2] `apps/core-api/src/postmortems/postmortems.service.spec.ts` (3 tests: shape mapping,
      pagination cursor, unknown-org 404). **Scope note**: the guest-edge-ticket-refused property is
      pre-existing `SessionAuthGuard` behavior this controller relies on but doesn't modify — documented
      in the spec file's header rather than re-tested with a full JWT-signed guard harness (judged
      disproportionate to this controller's own scope; see the file's own comment for the full
      reasoning).
- [x] T030 [P] [US2] `apps/core-api/src/organizations/members.controller.spec.ts` (3 tests: sorted
      active members with no email, role fallback, unknown-org 404). Same guest-ticket scope note as
      T029, documented in the file's own header.

### Implementation for User Story 2

- [x] T031 [US2] Added `postmortemStatus`/`postmortemUpdatedAt` to `IncidentMetrics` in schema.prisma;
      migration `0066_incident_metrics_postmortem_status` (the actual latest migration at implementation
      time was `0065`, not `0057` as the plan assumed — a citation drift from the plan phase, corrected
      here against the real migrations directory).
- [x] T032 [US2] **Corrected placement, not done as planned**: `computeIncidentMetrics`/
      `@landfall/org-metrics` were left untouched — that library is a pure incident-lifecycle-timing
      fold with no reason to know about postmortems. The fold instead lives directly in
      `IncidentsService.computeRollup` (T034) — see that task's note for the full reasoning, found by
      reading the actual orchestration code rather than assumed from the plan.
- [x] T033 [US2] Extended `RollupInput`/`toRowData` with `postmortemStatus`/`postmortemUpdatedAt`.
      **Corrected**: `toLibraryMetrics` untouched — that mapping serves `@landfall/org-metrics`'s
      `IncidentMetrics` library type, which has no reason to carry postmortem fields (see T032's note).
- [x] T034 [US2] Folded `postmortemStatus`/`postmortemUpdatedAt` directly inside
      `IncidentsService.computeRollup` (a plain scan over the already-loaded `events`, no extra query)
      — **corrected placement**: not inside `computeIncidentMetrics`/`@landfall/org-metrics`, which is a
      pure incident-lifecycle-timing fold with no reason to know about postmortems. A real architectural
      improvement over the first-draft plan, found by reading the actual orchestration code.
- [x] T035 [US2] **Corrected implementation**: no bespoke backfill script — discovered
      `IncidentsService.rebuildIncidentMetrics(slug)` already exists (feature 047 US3) and does exactly
      this fold-and-write, unconditionally. `PostmortemBackfillService`
      (`apps/core-api/src/postmortems/postmortem-backfill.service.ts`) is a ~15-line orchestration
      wrapper reusing it per-tenant, `OnModuleInit` + `BACKGROUND_ROLES('reactors')`-gated, mirroring
      `OrgMemoryBackfillService`'s exact shape.
- [x] T036 [US2] `GET /o/:slug/postmortems` (`PostmortemsController`/`PostmortemsService`) — same guard
      stack as `IncidentsController`. **Corrected**: reuses `incident-cursor.ts`'s existing
      `Incident.number`-based cursor as-is, ordered by `number DESC` (matching the incidents list's own
      convention) rather than `postmortemUpdatedAt DESC` — zero new cursor code.
- [x] T037 [US2] `GET /o/:slug/members` (`MembersController`) — active members only, `displayName`
      (with `org-admin.ts`'s existing email-local-part fallback) + `role`, no email.
- [x] T038 [US2] Implemented the `org.dashboard` verb **inline in `main.ts`'s `verbs()`**, not in
      `read-verbs.ts`/`createReadVerbs()` — **corrected placement**: that factory is for local-mirror-
      only reads; `ORG_VERBS` follows `TOOL_VERBS`' actual precedent (inlined directly, since both are
      outbound-HTTPS proxies), confirmed by reading the live source rather than assumed. Composes all
      three sub-views via `Promise.all`, each independently `AgedOrg`-wrapped, with a proper
      `orgDashboardCache` so a failed sub-fetch returns the LAST KNOWN data marked stale — not an empty
      array (FR-010's actual requirement, caught and fixed during implementation).
- [x] T039 [P] [US2] `apps/edge/test/org-dashboard.spec.ts` — 7 tests (5 planned + 2 for the
      `org.openIncident` verb discovered below) against the stub control plane, extended with the three
      org-data routes. All pass.
- [x] T040 [US2] `Dashboard.tsx` — incidents/postmortems/team, honest empty vs. stale per section.
      **Real gap found and fixed during implementation**: "open as war room" cannot literally reuse the
      join-by-code path (that redeems a `/j/<code>` ticket; the dashboard has no ticket for an incident
      it already knows about). Source-verified the actual fix instead: `EdgeController`'s routes
      (`edge.controller.ts`) carry the SAME `member`-on-`organization` guard stack as
      `IncidentsController` — a plain org session is sufficient, no edge-ticket required. Added a new
      `org.openIncident` verb (`ORG_VERBS`, protocol.ts) that calls the existing `joinRoom()` with
      `accessToken: orgAccessToken` directly — no new core-api surface, no new credential.
- [x] T041 [US2] Wired `Dashboard.tsx` into `App.tsx`: shown alongside (never replacing) the existing
      `JoinFlow`, only when signed in with an active org — a user who never signed in, or hasn't chosen
      an org yet, sees exactly today's behavior (FR-008). `sc015-first-run.spec.ts` (22 tests, renders
      `App.tsx` directly) confirms no regression.

**Checkpoint — User Story 2 is COMPLETE**: sign in, see the org-wide dashboard (incidents, postmortems,
team), open an incident as a live war room using the org session directly. Full edge suite: 828/843
(same 3 pre-existing, unrelated failures). Full core-api suite: 2528/2529 (one pre-existing, unrelated
time-dependent failure in heartbeat-sweep, untouched by this feature).

---

## Phase 5: User Story 3 - Manage my account and this machine's settings (Priority: P3)

**Goal**: One combined Settings screen for account/org info and machine-level app preferences.

**Independent Test**: Open Settings as a signed-in user, confirm both clusters are present, readable,
and changeable, independent of what US1/US2 currently contain. (spec.md US3's own Independent Test.)

### Tests for User Story 3

- [x] T042 [P] [US3] **Corrected placement and mechanism**: `settings.get`/`settings.set` are NOT IPC
      verbs — real gap found during implementation: `app.getPath`/`app.setLoginItemSettings` are
      Electron `app` APIs available only in the panel's own main process, and the headless daemon
      (which serves every IPC verb) must never import `electron` (the same reason `signIn()`'s
      `openBrowser` needed injection). Settings are served by a genuinely separate preload channel
      (`landfallEdgeSettings`) that never crosses the daemon's socket. `apps/edge/test/
      settings-bridge.spec.ts` (8 tests, source-inspection style — matching this codebase's own
      established convention for testing `panel/main.ts`'s Electron-dependent code, since `electron`
      resolves to a path string under plain Node/Jest) covers persistence, the fail-soft pattern, both
      IPC channels, and that `settings.set` calls `writeSettings` + `app.setLoginItemSettings` in the
      same operation. All pass.

### Implementation for User Story 3

- [x] T043 [P] [US3] Added `settingsPath()`/`readSettings()`/`writeSettings()` to `apps/edge/src/panel/
      main.ts`, matching `windowStatePath()`'s exact pattern.
- [x] T044 [US3] **Corrected mechanism** (see T042): implemented as `registerSettingsBridge()` —
      `ipcMain.handle('landfall-edge:settings-get'/'...-set', ...)` in `panel/main.ts`, exposed via a
      new, separate `landfallEdgeSettings` object in `preload.ts` (not `landfallEdge.call`). `settings-set`
      writes `settings.json` and calls `app.setLoginItemSettings({ openAtLogin })` in the same handler.
- [x] T045 [US3] `Settings.tsx` — account cluster (sign in/out, active org, switch-org entry point)
      visually separated from the machine cluster (`launchAtLogin` toggle); shows a sign-in invitation
      when signed out; machine settings stay available regardless.
- [x] T046 [US3] `OrgSwitcher.tsx` — lists orgs via `org.list`, switches via `org.switch`, surfaces the
      daemon's own mismatch-error reason verbatim (research.md R6).
- [x] T047 [US3] Wired into `App.tsx`: a "⚙ Settings" button beside `OrgSessionBar` opens a dedicated
      full-screen Settings view (same "one decision at a time" pattern `FirstRun` uses), with
      `OrgSwitcher` rendered on top of it as a sub-action. `sc015-first-run.spec.ts` (22 tests) confirms
      no regression.

**Checkpoint — ALL THREE USER STORIES COMPLETE.** Full edge suite: 836/851 (same 3 pre-existing,
unrelated CLI-submodule-pin failures, zero new regressions across the whole feature).

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T048 [P] **Verified, no update needed**: `ipc-server.spec.ts` has exact-list assertions for
      `READ_VERBS`/`WRITE_VERBS`/`TOOL_VERBS` individually (none of which this feature touched) but no
      combined `IPC_VERBS` exact-list check for the premise ("mirrors the READ_VERBS/icons pattern") to
      apply to — confirmed by inspection, and the file already passed unmodified across every full-suite
      run in this implementation.
- [x] T049 [P] Covered by `org-session.spec.ts`'s `'never touches the incident session: signing in
      while mid-incident via a link leaves both working (FR-008)'` test — joins via `/j/<code>`, signs
      in, confirms `frame` still reads correctly, signs out, confirms `frame` still reads correctly
      afterward. Passing.
- [x] T050 [P] Confirmed: the full edge suite (851 tests) and full core-api suite (2529 tests) both run
      clean except the 3 edge + 1 core-api PRE-EXISTING, unrelated failures documented in each phase's
      commit — zero change in the existing `/j/<code>`/harness-attach test suites' pass rate.
- [ ] T051 **Owed by the operator**: `quickstart.md` end-to-end manually (all 5 sections) — requires a
      real macOS GUI session, a real browser sign-in against a running core-api, and a packaged Edge
      build; outside what this implementation pass can execute itself. Everything quickstart.md exercises
      is covered by an automated test one layer down (org-session.spec.ts, org-dashboard.spec.ts,
      settings-bridge.spec.ts, the core-api unit suites), so this is confirmatory, not exploratory.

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
