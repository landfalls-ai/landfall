# Tasks: Minimal UI Reorganization (Clean Top Bar, Right-Edge Side Menu, User Icon + Profile Settings, Consistent Back Button)

**Feature**: `031-minimal-ui-reorg` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

> **Status: IMPLEMENTED.** All 35 tasks complete with the product-owner-confirmed
> defaults (per-org counter on `Organization` + `number` on `Incident`, number
> stamped into `incident.opened`; `created_at` backfill migration 0010; id format
> "{org} {number}"; side menu = outermost right-edge rail, closed by default,
> pushes on wide / overlays on narrow). Verification (observed):
> core-api unit **30/30**, formatter spec included; web unit **16/16**
> (formatter, menuLayout closed-by-default, WarRoomHeader only-id/no-hash,
> SideMenu closed-by-default, BackButton top-right, UserIcon); core-api
> integration **incident-number + me green** and the full suite **38/39 suites**
> (the one FAIL, `artifacts`, is a resource/timeout flake that passes 7/7 in
> isolation — not caused by this change). Typecheck green: core-api, web,
> contracts, persistence. eslint clean on all changed files (one pre-existing
> error in `diagnosis.service.ts`, untouched by this feature).
> Notes: T015 is covered by both `SideMenu.test.tsx` (collapsed render) and
> `menuLayout.test.ts` (default-closed). T032 also removed raw-uuid renders from
> the Postmortem/Comms/Status sub-pages (`doc-id` + slice fallbacks). T034 is
> satisfied by `quickstart.md` (README left untouched to keep the change scoped).

## Format: `[ID] [P?] [Story] Description`
- **[P]** = parallelizable (different files, no dependency on an incomplete task)
- **[Story]** = US1 (clean top bar + human-readable id) / US2 (right-edge side menu) / US3 (user icon + profile settings) / US4 (consistent top-right back button)
- Tests requested (Principle VII): a formatter unit test; backend Testcontainers integration for per-org number **uniqueness/stability/backfill** and the profile guard/sanitization; web tests that the top bar renders **only the incident id (no raw hash)**, the side menu **defaults closed**, and the back button is **top-right**.
- ⚑ Three decisions to confirm before implementing the flagged tasks (see Notes): D1 numbering+backfill mechanism, D2 id format, D3 side-menu ↔ chat layout.

## Path Conventions
- Persistence: `libs/persistence/prisma/schema.prisma`, `libs/persistence/prisma/migrations/*`
- Backend: `apps/core-api/src/incidents/*`, `apps/core-api/src/onboarding/*`, integration tests `apps/core-api/test/integration/*`
- Contracts: `libs/contracts/*`
- Web: `apps/web/src/features/warroom/*`, `apps/web/src/ds/*`, `apps/web/src/features/settings/*`, `apps/web/src/api/*`, `apps/web/src/app/*`

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Confirm the branch/spec scaffold: `specs/031-minimal-ui-reorg/` present (spec/plan/research/data-model/contracts/quickstart), `.specify/feature.json` → this feature, branch `031-minimal-ui-reorg` based on `origin/main` (030).
- [X] T002 [P] Add shared DTO fields in `libs/contracts`: incident state `number: number` (+ optional `displayId: string`), and `MeProfile { displayName: string|null; email: string; kind? }` + `UpdateProfile { displayName: string }` per contracts/api.md.
- [X] T003 [P] Add web API helpers scaffold `apps/web/src/api/me.ts` (`getMe`/`updateProfile` via `fetchJson` + `authHeaders`) mirroring `api/guestJoin.ts` (implementation wired in US3).

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: cross-cutting identity-guardrail helper reused by US1 + US3. No story UI depends on another story, so this phase is intentionally light.

- [X] T004 [P] Add the pure display-id formatter `apps/core-api/src/incidents/incident-display-id.ts` `formatIncidentDisplayId(orgName, number)` and the web mirror `apps/web/src/lib/incidentDisplayId.ts` (⚑ D2 format: "{org} {number}"). Reuse `initials`/`initialsOf` for user identity (no new identity source).

**Checkpoint**: contracts + formatter ready; user stories can proceed independently.

---

## Phase 3: User Story 1 - Clean minimal top bar showing only the human-readable incident id (Priority: P1) 🎯 MVP

**Goal**: the top bar shows only "{org name} {per-org number}"; no raw UUID anywhere; the number is stable, unique-per-org, and backfilled for existing incidents.

### Tests for User Story 1 ⚠️ (write first, must fail)
- [X] T005 [P] [US1] `apps/core-api/src/incidents/incident-display-id.spec.ts`: formatter yields "Acme 42"; long org names + large numbers render without falling back to a UUID; format is stable.
- [X] T006 [P] [US1] `apps/core-api/test/integration/incident-number.integration-spec.ts` (Testcontainers, RLS): (a) two incidents in an org get **distinct** numbers incl. concurrent creation (FR-006/SC-002); (b) re-reading an incident returns the **same** number (stability); (c) **backfill** numbers all pre-existing incidents ordered by `created_at` with none un-numbered and none duplicated (FR-005/SC-003); (d) org A numbering independent of org B (tenant isolation, FR-004).
- [X] T007 [P] [US1] `apps/web/src/features/warroom/WarRoomHeader.test.tsx`: header renders the display id text and asserts **no** raw UUID substring appears (SC-001/SC-010).

### Implementation for User Story 1
- [X] T008 [US1] ⚑ Schema: in `libs/persistence/prisma/schema.prisma` add `Incident.number Int` + `@@unique([tenantId, number])` and the per-org counter (`Organization.incidentCounter Int @default(0)` — D1(a), or a dedicated counter row) (data-model §1).
- [X] T009 [US1] ⚑ Migration in `libs/persistence/prisma/migrations/`: add the column(s) + unique index, then **backfill** existing incidents via `ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY created_at, id)` and seed each org's counter to its max (data-model §1, RLS-safe).
- [X] T010 [US1] Allocate the number atomically in `apps/core-api/src/incidents/incidents.service.ts` `create()` — `UPDATE organizations SET incident_counter = incident_counter + 1 … RETURNING` inside the existing `withTenant` transaction; set the new incident's `number` (FR-002/FR-006).
- [X] T011 [US1] Surface `number` (+ optional `displayId`) in the incident read model: extend `getState`/`refreshReadModel` in `incidents.service.ts` and the incident state DTO (contracts/api.md §1).
- [X] T012 [US1] Web: consume `number`/`displayId` in `apps/web/src/api/incidents.ts` + `apps/web/src/hooks/useIncidentMeta.ts`.
- [X] T013 [US1] Web: edit `apps/web/src/features/warroom/WarRoomHeader.tsx` to render **only** the display id and **remove** the raw-uuid renders (current lines 34 & 46) (FR-001).
- [X] T014 [P] [US1] Web: edit `apps/web/src/incidents/LiveIncident.tsx` (line 123) to show the display id instead of the full raw UUID (FR-021).

**Checkpoint**: the top bar reads "{org} {number}", no raw hash is visible, numbers are stable/unique/backfilled.

---

## Phase 4: User Story 2 - Right-edge collapsible side menu for the former top-bar actions (Priority: P1)

**Goal**: the former top-bar nav/actions live in a right-edge menu that reuses the chat's collapse/persist/resize model, is closed by default, and coexists with the right-docked chat.

### Tests for User Story 2 ⚠️
- [X] T015 [P] [US2] `apps/web/src/features/warroom/SideMenu.test.tsx`: with no saved preference the menu **defaults closed** (only the rail visible) (FR-010/SC-004); opening reveals the former top-bar actions (Status page/Postmortem/Comms/Integrations + Share/Voice/Start) (SC-005); collapsing returns to the rail.
- [X] T016 [P] [US2] `apps/web/src/features/warroom/state/menuLayout.test.ts`: `loadMenuLayout` defaults `{ width: null, collapsed: true }`; clamp mirrors the chat clamp; round-trips localStorage `landfall.warroom.menuLayout`.

### Implementation for User Story 2
- [X] T017 [US2] Extend `apps/web/src/features/warroom/state/warroomStore.ts` with `menuCollapsed` (default true) / `menuWidth` + `toggleMenu()` / `setMenuWidth()`, mirroring `roomCollapsed`/`chatWidth` (contracts/web-components.md §1).
- [X] T018 [US2] Add `apps/web/src/features/warroom/state/menuLayout.ts` (localStorage `landfall.warroom.menuLayout`, default collapsed) mirroring `chatLayout.ts`; seed the store initial state.
- [X] T019 [US2] Create `apps/web/src/features/warroom/SideMenu.tsx`: thin right-edge rail when collapsed; open state hosting the relocated nav (`href.*`) + Share-with-agent / Voice / Start-investigation handlers moved from `WarRoomHeader`; keyboard-operable with `aria-expanded` + focus management (FR-022).
- [X] T020 [US2] ⚑ Layout in `apps/web/src/features/warroom/warroom.css` + `apps/web/src/pages/WarRoomPage.tsx`: mount `<SideMenu>` at the extreme right edge alongside the right-docked chat so both coexist without overlap — push on wide viewports, overlay/drawer on narrow (D3, FR-011/SC-006); add the `.wr-resizer`-style handle for menu resize.
- [X] T021 [US2] Remove the relocated nav LinkButtons + Share/Voice/Start buttons from `apps/web/src/features/warroom/WarRoomHeader.tsx` (they now live only in `<SideMenu>`) while preserving each action's existing confirm/approval/dry-run behavior (FR-008/FR-012/SC-005).

**Checkpoint**: menu closed by default, opens/closes like the chat, hosts all former actions, and coexists with the chat with no overlap.

---

## Phase 5: User Story 3 - Connected-user icon opening a profile settings area (Priority: P2)

**Goal**: a small current-user initials icon opens a settings surface to view/edit the display name, saved via a self-scoped, sanitized endpoint.

### Tests for User Story 3 ⚠️
- [X] T022 [P] [US3] `apps/core-api/test/integration/me.integration-spec.ts` (Testcontainers): `GET /me` denied unauthenticated (guard); `PATCH /me` updates only `req.user.sub` (a body-supplied id cannot retarget); invalid display names (empty/whitespace/no-letter/over-length) → 400/422 with the stored value unchanged; valid → sanitized + persisted (FR-015/FR-016/SC-008).
- [X] T023 [P] [US3] `apps/web/src/ds/UserIcon.test.tsx`: renders initials from `displayName`; falls back to email-local-part initials when null; renders no raw id; hidden/disabled when no current user (FR-013/FR-017/FR-018).

### Implementation for User Story 3
- [X] T024 [US3] Backend: add `apps/core-api/src/onboarding/me.controller.ts` (`GET /me`, `PATCH /me`) + `me.service.ts`, guarded by `SessionAuthGuard`; target = `req.user.sub`; sanitize via `sanitizeDisplayName` before persisting `User.display_name` (contracts/api.md §2). Register the controller in the module.
- [X] T025 [US3] Web: implement `apps/web/src/api/me.ts` `getMe()`/`updateProfile()` and add `apps/web/src/app/useCurrentUser.ts` (hook/context fed by `GET /me`, exposing `{ displayName, email, initials, loading }`).
- [X] T026 [US3] Web: create `apps/web/src/ds/UserIcon.tsx` (small initials mark for the current user; fallback + hidden-when-unresolved per FR-017/FR-018) and mount it in the war-room chrome.
- [X] T027 [US3] Web: create `apps/web/src/features/settings/ProfileSettings.tsx` (view email, edit display name) copying the `GuestJoinConfig.tsx` card pattern; wire save → `updateProfile()` → refresh `useCurrentUser` + `UserIcon`; show validation errors keeping the prior value. Open it from the user icon (modal per D4, or add a `settings` route in `app/routes.ts` + `App.tsx`).

**Checkpoint**: the icon shows the user's initials; settings edits the display name; invalid input rejected; no raw id shown.

---

## Phase 6: User Story 4 - Consistent top-right back button on sub-pages (Priority: P2)

**Goal**: one shared top-right back control on every sub-page.

### Tests for User Story 4 ⚠️
- [X] T028 [P] [US4] `apps/web/src/ds/BackButton.test.tsx` + per-sub-page checks: the shared control is positioned **top-right** on Postmortem/Comms/Status and the canvas sub-investigation view; it is a single shared component; it never appears on the left (FR-019/FR-020/SC-009).

### Implementation for User Story 4
- [X] T029 [US4] Create `apps/web/src/ds/BackButton.tsx` — one shared top-right control (`onBack | href`, consistent label/shape) per contracts/web-components.md §5.
- [X] T030 [US4] Replace the left-placed `← Back to War Room` in `apps/web/src/features/shared/DocShell.tsx` (`.doc-back`, line ~32) with the shared `<BackButton>` rendered top-right (used by Postmortem/Comms/Status via DocShell).
- [X] T031 [US4] Standardize the canvas sub-investigation back control in `apps/web/src/features/warroom/CanvasPanel.tsx` (line ~150, `onExitSub`) to the shared `<BackButton>` at top-right.

**Checkpoint**: back is top-right on 100% of sub-pages via one shared control.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T032 [P] Sweep for any remaining user-facing raw-identifier renders (incident UUID or user id/subject) across `apps/web/src/*` and bring them to the display id / display name + initials (FR-021/SC-010).
- [X] T033 [P] Accessibility pass: keyboard operation + focus management + `aria-expanded`/labels for the side-menu rail, the open menu, the user icon, and the back button (FR-022/SC-011).
- [X] T034 [P] Update docs (`README.md` and/or the web UI notes) describing the minimal chrome (clean id, right-edge menu, user icon/settings, top-right back).
- [X] T035 Run quickstart.md end-to-end validation across all four slices.

---

## Dependencies & Execution Order

- **Setup (Phase 1)** → **Foundational (Phase 2)** → user stories.
- **US1 (P1)** and **US2 (P1)** are the MVP; both can proceed after Foundational. US1 has a backend prerequisite chain: T008 (schema) → T009 (migration/backfill) → T010 (allocation) → T011 (read model) → T012–T014 (web).
- **US2** is web-only and independent of US1's backend (can run in parallel), touching `warroomStore`/`SideMenu`/`warroom.css`/`WarRoomPage` — note T021 edits `WarRoomHeader.tsx` which T013 (US1) also edits, so sequence those two.
- **US3 (P2)** is independent (backend `/me` + web icon/settings/hook).
- **US4 (P2)** is web-only and independent.
- **Polish (Phase 7)** after the desired stories.

### Within each story
- Tests first (must fail), then implementation; models/migration before services; services before UI.

### Parallel opportunities
- T002/T003 (Setup) in parallel; T004 formatter (Foundational).
- US1 tests T005/T006/T007 in parallel; US2 tests T015/T016 in parallel; US3 tests T022/T023 in parallel.
- US2, US3, US4 can be built in parallel by different developers after Foundational (watch the shared `WarRoomHeader.tsx` edit between US1 T013 and US2 T021).

## Notes — decisions to confirm before implementing flagged (⚑) tasks
- **D1 (T008/T009/T010)** — per-org counter mechanism (column on Organization vs dedicated counter row) and whether `number` rides the `incident.opened` event or is a projected attribute.
- **D2 (T004)** — incident id format: "Acme 42" vs "Acme #42" vs an org short code.
- **D3 (T020)** — side-menu ↔ chat layout: push vs overlay on wide viewports; menu is the outermost right-edge element.

**Total: 35 tasks** — Setup 3, Foundational 1, US1 10 (3 tests), US2 7 (2 tests), US3 6 (2 tests), US4 4 (1 test), Polish 4.
