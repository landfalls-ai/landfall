# Implementation Plan: Minimal UI Reorganization (Clean Top Bar, Right-Edge Side Menu, User Icon + Profile Settings, Consistent Back Button)

**Branch**: `031-minimal-ui-reorg` | **Date**: 2026-07-26 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/031-minimal-ui-reorg/spec.md`

## Summary

Reorganize the Landfall war-room chrome to be minimal, in four independently-shippable slices. Today the top bar (`apps/web/src/features/warroom/WarRoomHeader.tsx`, `.wr-header`) is crowded and — the one non-cosmetic problem — it renders the **raw incident UUID** to users (`incident.slice(0, 8)` at lines 34 & 46), which violates the identity guardrail. This feature:

1. **Clean top bar (US1)** — the bar shows only a **human-readable incident id** = `{organization name} {per-org incremental number}` (e.g. "Acme 42"), mapping under the hood to the incident UUID. This requires a **backend change**: a per-organization, tenant-isolated, stable incident number (no such number exists today — the incident model is just `id (uuid7)`, `tenantId`, `createdAt`, and projected `status/severity/title`).
2. **Right-edge side menu (US2)** — the former top-bar nav/actions (Status page, Postmortem, Comms, Integrations links + Share-with-agent, Voice, Start-investigation) move into a right-edge collapsible menu that **reuses the chat's collapse/persist/resize model** (`useWarroomStore` + `chatLayout.ts` localStorage + `.wr-resizer` pointer-capture + collapsed rail), is **closed by default**, and **coexists with the right-docked chat** (which today owns the right edge via `.wr-body { flex-direction: row-reverse }`).
3. **User icon + profile settings (US3)** — a small current-user initials icon opening a settings surface to view/edit `User.displayName`. This is net-new end-to-end: there is no `/me` endpoint, no current-user hook/context in the web app, and no write path to `displayName` (it exists in the DB but is only set by Keycloak/SCIM/guest-join). Reuses feature-024 identity helpers (`sanitizeDisplayName`, `initialsOf`/`initials`).
4. **Consistent top-right back button (US4)** — one shared `BackButton` control pinned top-right, replacing the current left-placed `← Back to War Room` in `DocShell.tsx` and standardizing the canvas sub-investigation back control.

**Reuse-over-build posture (Principle I):** no new infrastructure. The incident number reuses the existing `withTenant` RLS transaction, the established `@@unique([tenantId, key])` schema precedent (Role/Membership), Prisma migrations, and the event-sourced `incident.opened` flow. The profile endpoint reuses `SessionAuthGuard` + `verifyLandfallToken` + `@landfall/contracts`. The side menu reuses the chat's own state/persistence/resize primitives verbatim. The back button is one shared React component. The only genuinely new persisted data is one integer column on the incident (+ an atomic per-org counter) — a Landfall-core, tenant-isolated concern, not infra plumbing.

**Three decisions flagged for confirmation before implementation** (recorded in research.md, not constitution deviations): (D1) the incident-number **generation + backfill mechanism**; (D2) the incident-id **presentation format**; (D3) the **side-menu ↔ chat layout reconciliation** (push vs overlay; outermost element).

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: Web — React SPA (`apps/web`), zustand (`useWarroomStore`), the existing DS primitives (`apps/web/src/ds/*`), `apps/web/src/lib/format.ts` (`initials`/`participantName`). Backend — NestJS 11 (`apps/core-api`), `@landfall/persistence` (Prisma + `withTenant` RLS), `@landfall/auth` (`verifyLandfallToken`, `SessionAuthGuard`), `@landfall/contracts` (DTOs), `@landfall/edge-consolidation` (`sanitizeDisplayName`, `initialsOf`)
**Storage**: PostgreSQL (event store + projections, tenant-isolated via RLS on `app.tenant_id`). One new column on `incidents` (the per-org number) + an atomic per-org counter (a column on `organizations` or a dedicated counter row) + a backfill migration. No change to the User table shape (`display_name` already exists).
**Testing**: Web — component/interaction tests (top bar renders only the incident id + no raw UUID; side menu defaults closed; back button top-right; user icon shows initials). Backend — Jest unit tests for the display-id formatter + numbering allocator; core-api Testcontainers integration for per-org number uniqueness/stability/backfill under RLS, and the profile `GET/PATCH me` guard + sanitization.
**Target Platform**: Modern browsers (React SPA); Linux containers for core-api (stateless, multi-replica behind LB)
**Project Type**: Web application — NestJS backend services + React SPA in one monorepo; this feature touches web chrome + a small backend numbering/profile surface
**Performance Goals**: Top bar shows exactly the incident id (SC-001); side menu closed on first visit 100% (SC-004); back button top-right on 100% of sub-pages (SC-009)
**Constraints**: 0 raw identifiers shown to users (SC-001/SC-010); 100% stable + unique-per-org numbers, 0 un-numbered incidents incl. backfill (SC-002/SC-003); 0 overlap between open side menu and open chat (SC-006); invalid display names rejected 100% (SC-008); keyboard-operable chrome (SC-011)
**Scale/Scope**: Web-chrome reorg + one small backend column/counter + one small profile endpoint pair; reuses existing stateless core-api + RLS tenancy unchanged

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. No infrastructure is built. The incident-number counter and the profile endpoint are **Landfall-core, application-level** data/behavior, not infra-shaped capabilities — they reuse the adopted stack (PostgreSQL sequences/atomic updates under Prisma + RLS, NestJS Guards, Keycloak-issued tokens). The side menu reuses the app's own chat-chrome primitives rather than introducing a UI framework. Buy-vs-build evidence (why a DB counter/`@@unique` over any bespoke id service, and why no new UI/state library) recorded in research.md.
- **II. Security & Multi-Tenant Isolation**: PASS — **and this is the feature's headline control.** (1) **No-raw-identifier rule**: incidents are shown by human-readable id and users by display name + initials; the current raw-UUID exposure in `WarRoomHeader.tsx`/`LiveIncident.tsx` is *removed* (FR-001/FR-013/FR-021, SC-001/SC-010) — a net identity-posture improvement consistent with feature 024. (2) **Tenant isolation**: the per-org incident number is allocated and read only inside `withTenant('app.tenant_id')` under the existing FORCE-RLS `tenant_isolation` policy; an org's numbering cannot be read from or influenced by another (FR-004). (3) **Profile edit is default-deny + self-scoped**: `PATCH /me` is guarded by `SessionAuthGuard`; the target is always `req.user.sub` (a client never supplies a user id), and the value is sanitized before persist (FR-015/FR-016). (4) No new identifier is surfaced; the UUID stays internal (FR-003/FR-021).
- **III. Built for Scale & Statelessness**: PASS. The number allocator is an atomic per-org increment inside the existing tenant transaction (no in-memory counter, no single-node assumption) so it is correct under concurrent creation across replicas (FR-006). The profile endpoint is stateless; all durable state stays in Postgres. The web chrome state (menu open/closed) is per-browser localStorage, mirroring the chat — no server state added.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. The incident UUID and the `incident.opened` event remain the authoritative identity/creation record; the per-org number is an additional stable attribute assigned at creation and projected into the read model (like `title`/`status`) — it does not replace or mutate the event log. Display id is a pure projection of (stored number + current org name). The profile-update action is auditable via the existing audit-by-default interceptor (actor = the user, target = own profile). Attribution keeps display-name/kind provenance, never a raw id (FR-021).
- **V. Human-in-the-Loop**: PASS. Relocating actions into the side menu changes only *placement*; every state-changing action it hosts (e.g. Start investigation, remediation entry points reached via nav) keeps its existing approval/dry-run gate — the relocation bypasses nothing (FR-012). Editing one's own display name is a self-service, non-incident, reversible profile change (not a state-changing incident action) and needs no approval gate.
- **VI. Monorepo & NestJS Discipline**: PASS. Backend work is a small NestJS `MeController` (or extension of the onboarding module) using existing Guards + a Prisma migration in `@landfall/persistence`; the display-id formatter + numbering allocator live in shared/lib code with the existing sanitizer reused. Web work uses the established `apps/web` structure (`features/warroom`, `ds/`, `state/`, `api/`). No bespoke framework primitives.
- **VII. Spec-Driven, Test-Backed**: PASS. specify→plan→tasks→analyze→implement; tests requested (Principle VII): web tests that the top bar renders only the incident id and no raw hash, the side menu defaults closed, and the back button is top-right; a pure unit test of the display-id formatter; and a backend Testcontainers test of per-org number **uniqueness + stability + backfill** and the profile guard/sanitization. Contracts for the display-id + profile endpoints published under `contracts/`.

**Result: PASS — no violations, Complexity Tracking not required.** (The three flagged items are design decisions in research.md, not constitution deviations.)

## Project Structure

### Documentation (this feature)

```text
specs/031-minimal-ui-reorg/
├── plan.md              # This file
├── research.md          # Phase 0 — numbering+backfill, id format, side-menu/chat layout, profile save path, shared back button (buy-vs-build)
├── data-model.md        # Phase 1 — incident per-org number (+ counter) & backfill; display-id projection; profile view/edit shape; chrome state
├── quickstart.md        # Phase 1 — how to see: clean id, closed-by-default menu, user icon/settings, top-right back
├── contracts/           # Phase 1 — incident display-id (in incident state) + profile GET/PATCH me; web component contracts
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created by plan)
```

### Source Code (repository root)

```text
# ---- Backend: per-org incident number + display id (US1) ----
libs/persistence/prisma/schema.prisma        # EXTEND — Incident: add `number Int` (per-org) + `@@unique([tenantId, number])`;
                                             #          per-org counter (column on Organization e.g. `incidentCounter Int @default(0)`
                                             #          OR a dedicated counter row) — decision D1
libs/persistence/prisma/migrations/          # NEW migration — add column(s) + unique index + BACKFILL existing incidents
                                             #          (per-org, ordered by created_at) inside RLS-safe SQL
apps/core-api/src/incidents/incidents.service.ts   # EXTEND — allocate next per-org number atomically in create() (inside withTenant);
                                             #          include number in getState/read-model (refreshReadModel)
apps/core-api/src/incidents/incident-display-id.ts # NEW — pure formatter: (orgName, number) → "Acme 42" (unit-tested; D2 format)
libs/contracts/                              # EXTEND — incident state DTO carries `number` (+ optional precomputed displayId); NO raw uuid added to any user-facing DTO field it didn't already expose

# ---- Backend: current-user profile (US3) ----
apps/core-api/src/onboarding/me.controller.ts      # NEW (or MeModule) — GET /me (displayName, email, initials-derivable) + PATCH /me (displayName)
                                             #          guarded by SessionAuthGuard; target = req.user.sub; sanitizeDisplayName before persist
apps/core-api/src/onboarding/me.service.ts         # NEW — read/update the User row for req.user.sub
libs/contracts/                              # EXTEND — MeProfile + UpdateProfile DTOs (displayName rules)

# ---- Web: clean top bar + human-readable id (US1) ----
apps/web/src/features/warroom/WarRoomHeader.tsx    # EDIT — remove raw-uuid render (lines 34,46); show only the display id;
                                             #          move the nav LinkButtons + Share/Voice/Start actions OUT to the side menu
apps/web/src/incidents/LiveIncident.tsx            # EDIT — stop rendering the full raw uuid (line 123); show display id
apps/web/src/api/incidents.ts / hooks/useIncidentMeta.ts # EDIT — surface `number`/displayId from incident state
apps/web/src/lib/incidentDisplayId.ts              # NEW — web-side formatter mirroring the backend one (or consume server-provided displayId)

# ---- Web: right-edge side menu (US2), reusing chat chrome ----
apps/web/src/features/warroom/SideMenu.tsx         # NEW — the right-edge collapsible menu hosting the former top-bar actions
apps/web/src/features/warroom/state/warroomStore.ts # EXTEND — add `menuCollapsed`/`menuWidth` (mirror roomCollapsed/chatWidth) + toggleMenu/setMenuWidth
apps/web/src/features/warroom/state/menuLayout.ts  # NEW — localStorage `landfall.warroom.menuLayout` (mirror chatLayout.ts; default collapsed=true); reuse clampChatWidth-style clamp
apps/web/src/features/warroom/warroom.css          # EDIT — layout so the edge menu + right-docked chat coexist (D3: push vs overlay); collapsed rail styling
apps/web/src/pages/WarRoomPage.tsx                 # EDIT — mount <SideMenu/> at the right edge alongside <RoomPanel/> (chat) & <CanvasPanel/>

# ---- Web: connected-user icon + settings (US3) ----
apps/web/src/ds/UserIcon.tsx                       # NEW — small initials/avatar mark for the current user (reuse initials())
apps/web/src/features/settings/ProfileSettings.tsx # NEW — settings surface (view email, edit displayName) — copy the GuestJoinConfig card pattern
apps/web/src/api/me.ts                             # NEW — getMe()/updateProfile() via fetchJson + authHeaders
apps/web/src/app/useCurrentUser.ts                 # NEW — current-user hook/context (none exists today) fed by GET /me
apps/web/src/app/routes.ts + App.tsx               # EDIT — add a `settings` route kind + href builder + switch case (or a modal opened from the icon)

# ---- Web: consistent top-right back button (US4) ----
apps/web/src/ds/BackButton.tsx                     # NEW — one shared top-right back control
apps/web/src/features/shared/DocShell.tsx          # EDIT — replace the left `← Back to War Room` with the shared top-right BackButton
apps/web/src/features/warroom/CanvasPanel.tsx      # EDIT — standardize the sub-investigation back control to the shared BackButton / top-right

# ---- Tests ----
apps/core-api/test/integration/incident-number.integration-spec.ts  # NEW — per-org uniqueness/stability/backfill under RLS
apps/core-api/test/integration/me.integration-spec.ts               # NEW — GET/PATCH me guard + sanitization
apps/core-api/src/incidents/incident-display-id.spec.ts             # NEW — formatter unit test
apps/web/src/features/warroom/WarRoomHeader.test.tsx                # NEW — renders only the id, no raw uuid
apps/web/src/features/warroom/SideMenu.test.tsx                     # NEW — defaults closed; opens/closes; hosts former actions
apps/web/src/ds/BackButton.test.tsx                                 # NEW — top-right placement/behavior
```

**Structure Decision**: Web-application layout. The bulk is `apps/web` chrome changes reusing the established `features/warroom` + `ds/` + `state/` + `api/` structure and, crucially, the chat's own collapse/persist/resize primitives (`useWarroomStore`, `chatLayout.ts`'s pattern, `.wr-resizer`) so the side menu is a faithful mirror rather than a new mechanism. The one backend addition — the per-org incident number — lands in `@landfall/persistence` (schema + migration + backfill) and `apps/core-api/src/incidents` (atomic allocation in `create()` inside the existing `withTenant` transaction, projected into the read model), with a pure display-id formatter. The profile surface is a small NestJS `MeController` reusing `SessionAuthGuard`. No new deployable service, no new infra component.

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
