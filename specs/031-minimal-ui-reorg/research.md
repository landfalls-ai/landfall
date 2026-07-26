# Research: Minimal UI Reorganization

Phase 0 decisions. Each records the choice, the buy-vs-build / reuse-over-build rationale (Principle I), and alternatives. Three decisions (D1, D2, D3) are **flagged for product-owner confirmation before implementation**; they do not block planning.

## D1 — Per-organization incident number: generation + backfill ⚑ CONFIRM

**Context.** No per-org incident number exists today. The `Incident` model is `id (uuid7)`, `tenantId`, `createdAt`, plus projected `status/severity/title` (`libs/persistence/prisma/schema.prisma:234-250`). Incidents are created by `IncidentsService.create(slug, actor)` via a bare `tx.incident.create({ data: { tenantId } })` **already inside `withTenant`** (`apps/core-api/src/incidents/incidents.service.ts:65-84`); the lifecycle "opened" is the event-sourced `incident.opened` timeline event. Tenant isolation is Postgres FORCE-RLS on `tenant_id` via the `app.tenant_id` GUC set by `withTenant` (`libs/persistence/src/tenant/with-tenant.ts`). The schema already uses tenant-scoped uniqueness (`Role` `@@unique([tenantId, key])`, `Membership` `@@unique([tenantId, userId])`).

**Decision (recommended).** Store the number **on the incident** as `number Int`, with `@@unique([tenantId, number])`, and allocate it **atomically inside the existing `withTenant` create transaction** using a per-org counter. Two viable counter mechanisms:

- **(a) Atomic counter column on `Organization`** — `incidentCounter Int @default(0)`; in `create()`, `UPDATE organizations SET incident_counter = incident_counter + 1 WHERE id = :tenant RETURNING incident_counter` and use the returned value as the new incident's `number`. Single-statement atomic increment (row-locked), correct under concurrency across replicas, stable, and tenant-isolated by RLS. **Recommended** — simplest, one extra column, no new table.
- **(b) Dedicated per-org counter row / Postgres sequence-per-org** — more moving parts; rejected as heavier than needed for the volume.

**Rejected: compute `MAX(number)+1` at insert** — a read-then-write race that duplicates numbers under concurrent creation (violates FR-006) unless serialized with locking, at which point (a) is strictly simpler.

**Backfill.** A migration assigns numbers to pre-existing incidents deterministically: for each organization, order its incidents by `created_at` (tie-break by `id`) and assign `1..N` via a windowed update (`ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY created_at, id)`), then set each org's `incidentCounter` to its `N`. This guarantees full coverage (SC-003), per-org uniqueness (SC-002), and correct continuation of the counter for new incidents. The migration runs as RLS-safe SQL (superuser migration context or per-tenant application; recorded as an implementation note).

**Buy-vs-build (Principle I).** This is application-level, tenant-scoped data — not an infra capability. It reuses PostgreSQL atomic updates + Prisma migrations + the existing `withTenant` RLS path and the established `@@unique([tenantId, …])` precedent. No bespoke id/sequence *service* is built (that would be reinventing what the database gives us).

**⚑ To confirm:** counter mechanism (a vs b), and whether `number` also propagates onto the `incident.opened` event payload (nice for pure replay) or lives purely as a projected read-model attribute assigned at create.

## D2 — Incident-id presentation format ⚑ CONFIRM

**Decision (recommended default).** Render `"{organization name} {number}"` with a single space and no prefix symbol → e.g. **"Acme 42"**. A pure formatter `formatIncidentDisplayId(orgName, number)` lives server-side (`apps/core-api/src/incidents/incident-display-id.ts`) and is mirrored (or the value is served) to the web (`apps/web/src/lib/incidentDisplayId.ts`). Long org names truncate in the UI with the full value on hover/`title` (never falling back to the UUID). The number is not zero-padded.

**Alternatives (cosmetic, equally valid):** a leading `#` ("Acme #42"); zero-padded ("Acme 0042"); an org **short code** instead of the full name ("ACME-42"). These change only presentation, not uniqueness or the UUID mapping.

**⚑ To confirm:** separator/prefix ("Acme 42" vs "Acme #42" vs a short code). Trivial to change; called out so the visible id matches the product owner's intent.

## D3 — Right-edge side menu ↔ right-docked chat layout reconciliation ⚑ CONFIRM

**Context.** Feature 024 already docks the **chat on the right edge** as an *in-flow flex panel* (not a drawer): `.wr-body { flex-direction: row-reverse }` paints `RoomPanel` (chat) on the right with a `border-left`, beside `CanvasPanel`. The chat's collapse/persist/resize model is: zustand `useWarroomStore` (`roomCollapsed`, `chatWidth`, `toggleRoom`, `setChatWidth`), localStorage `landfall.warroom.chatLayout` (via `chatLayout.ts`, with `clampChatWidth` + a 56px collapsed rail), and a `.wr-resizer` handle using Pointer Events + pointer capture. The new menu must **reuse this exact model** (FR-009) yet **not fight the chat for the right edge** (FR-011).

**Decision (recommended).** Introduce the side menu as a **thin, always-present icon rail pinned at the extreme right edge** (outermost), with the chat panel immediately inboard of it. Closed by default it is just the rail (mirroring the chat's collapsed 56px rail). Opening it reveals a drawer/panel **to the left of the rail**:
- On wide viewports: the open menu **pushes** the layout (chat + canvas reflow left) so nothing is occluded (SC-006).
- On narrow viewports: the open menu **overlays** as a drawer with a scrim, degrading gracefully without permanently hiding content (edge case).

State mirrors the chat verbatim: add `menuCollapsed`/`menuWidth` to `useWarroomStore`, a `menuLayout.ts` writing `landfall.warroom.menuLayout` (default `collapsed: true` → FR-010), and a `.wr-resizer`-style handle. The two rails sit side-by-side at the right edge; neither's collapsed rail overlaps the other.

**Alternatives.** (i) Menu overlays the chat as a floating drawer always (simpler CSS, but can occlude the chat — weaker on FR-011/SC-006). (ii) Put the menu *inboard* of the chat (chat stays outermost) — rejected because the product owner specified the menu at the **right edge**. (iii) Merge menu+chat into one right container with tabs — rejected: conflates two distinct affordances and changes chat behavior.

**Reuse-over-build.** No new UI/state library; the menu is a faithful reuse of the chat's own store fields, localStorage idiom, `clampChatWidth`-style clamp, `.wr-resizer` pointer-capture handle, and collapsed-rail render.

**⚑ To confirm:** push-vs-overlay on wide viewports, and that the menu (not the chat) is the outermost right-edge element.

## D4 — Current-user profile read/update (US3)

**Decision.** Add a small NestJS surface: `GET /me` (returns the current user's `displayName`, `email`, and enough to derive initials) and `PATCH /me` (updates `displayName` only), guarded by the existing `SessionAuthGuard` — the target is always `req.user.sub`, never a client-supplied id. Validate/sanitize with the existing `sanitizeDisplayName` (trim, require ≥1 letter, cap ~60 chars, strip control/markup) before persisting to `User.display_name`. DTOs go in `@landfall/contracts`.

**Why net-new.** Confirmed there is **no** `/me`, `/users`, or profile endpoint today; `display_name` is written only by Keycloak token sync / SCIM / guest-join, never by the user. The web app has **no** current-user hook/context — only a bearer token in `localStorage['landfall.accessToken']`. So the web app gains a `useCurrentUser` hook/context fed by `GET /me`, and a `getMe()/updateProfile()` API pair (mirroring `api/guestJoin.ts`).

**Reuse-over-build.** Copy the guarded GET/PUT shape of `organizations/guest-join.controller.ts`; reuse `SessionAuthGuard`, `verifyLandfallToken`, `sanitizeDisplayName`, `initialsOf`/`initials`, and the `GuestJoinConfig.tsx` card pattern for the settings form. No new auth or identity source (feature-024 identity is the single source of truth).

**Surface form.** The settings area can be either a dedicated `settings` route (new kind in `app/routes.ts` + `App.tsx`, matching the query-param routing style) or a modal opened from the user icon (reusing `ds/Modal`). Recommended: a modal for minimal chrome, with a route as the alternative — an implementation choice, not a guardrail.

## D5 — Shared top-right back button (US4)

**Decision.** One shared `ds/BackButton` component, always rendered top-right, used by every sub-page. It replaces the current **left-placed** `← Back to War Room` in `DocShell.tsx:32` (`.doc-back`, sitting after `<Brand/>` on the left) and standardizes the canvas sub-investigation control (`CanvasPanel.tsx:150` `← back to the shared canvas`) to the same top-right placement/shape. "Back" navigates to the parent view within the app's existing query-param navigation model (full-page `href` nav — no react-router today; the button uses the same `href.*` builders / `onExitSub` handler it replaces).

**Reuse-over-build.** A single DS component instead of per-page bespoke links; reuses existing `href.*` route builders and the DS button styling. No routing library introduced.

## D6 — Testing approach (Principle VII)

- **Pure unit:** `formatIncidentDisplayId` (formatter) — long names, large numbers, format stability.
- **Backend integration (Testcontainers, RLS):** per-org number **uniqueness** (no two incidents in an org share a number, incl. concurrent creation), **stability** (re-read returns the same number), **backfill** (all pre-existing incidents numbered, ordered by creation), **tenant isolation** (org A's numbering independent of org B); and `GET/PATCH me` — guard denies unauthenticated, updates only `req.user.sub`, rejects invalid/ sanitizes display names (FR-016/SC-008).
- **Web component/interaction:** top bar renders **only** the display id and **no raw UUID** (SC-001/SC-010); side menu **defaults closed** (SC-004) and opens/closes + hosts the former actions (SC-005); back button is **top-right** on sub-pages (SC-009); user icon shows initials, not a raw id (SC-007/SC-010).

## Summary of decisions

| # | Decision | Status |
|---|----------|--------|
| D1 | Per-org `number` on incident + atomic counter on Organization; windowed backfill by `created_at` | ⚑ Confirm mechanism |
| D2 | Display id = "{org name} {number}" (space, no prefix) via a pure formatter | ⚑ Confirm format |
| D3 | Menu = thin right-edge rail (outermost) reusing chat's collapse/persist/resize; push on wide, overlay on narrow; closed by default | ⚑ Confirm push-vs-overlay |
| D4 | `GET/PATCH /me` guarded by SessionAuthGuard (self-scoped) + sanitizer; new web `useCurrentUser` + settings surface | Recorded |
| D5 | One shared `ds/BackButton`, top-right, replacing left-placed doc back + canvas back | Recorded |
| D6 | Pure formatter unit + backend RLS integration (uniqueness/stability/backfill + profile guard) + web chrome tests | Recorded |
