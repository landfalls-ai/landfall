# Data Model: Minimal UI Reorganization

This feature is UI-first. It adds **one persisted attribute** (a per-organization incident number) plus a **per-org counter**, and it **reads/updates one existing field** (`User.display_name`). Everything else — the display id, the user's initials, the chrome open/collapsed state — is **derived or client-local**, never a new persisted identifier. No raw identifier is added to any user-facing surface (FR-021).

## 1. Persisted changes (PostgreSQL, tenant-isolated via RLS)

### Incident — NEW `number` (per-organization)
`libs/persistence/prisma/schema.prisma` — `Incident` model.

| Field | Type | Notes |
|---|---|---|
| `id` | UUIDv7 (existing) | internal/authoritative identifier — **never shown to users** |
| `tenantId` | UUID (existing) | org / RLS tenant |
| `createdAt` | timestamptz (existing) | used for deterministic backfill ordering |
| `status`/`severity`/`title` | string? (existing) | projected read-model columns |
| **`number`** | **Int (NEW)** | per-organization incremental number; **stable** once assigned; assigned at create |

- Constraint: **`@@unique([tenantId, number])`** (per-org uniqueness — FR-002/FR-004; follows the `Role`/`Membership` `@@unique([tenantId, …])` precedent).
- The read-model projection (`getState`/`refreshReadModel`) surfaces `number` alongside `title`/`status`/`severity`.

### Organization — NEW `incidentCounter` (per-org allocator)
`libs/persistence/prisma/schema.prisma` — `Organization` model. (Mechanism per research D1(a); alternative = dedicated counter row.)

| Field | Type | Notes |
|---|---|---|
| `id` | UUIDv7 (existing) | IS the RLS tenant id |
| `name` | string (existing) | the **display prefix** of the incident id (may change on rename) |
| `slug` | citext (existing) | route key |
| **`incidentCounter`** | **Int (NEW, default 0)** | last-issued number for this org; atomically incremented per new incident |

### Allocation (atomic, concurrency-safe — FR-006)
Inside the existing `withTenant(prisma, tenantId, tx => …)` transaction in `IncidentsService.create()`:
```
UPDATE organizations SET incident_counter = incident_counter + 1
  WHERE id = :tenantId RETURNING incident_counter;   -- row-locked, atomic
-- use the returned value as the new incident's `number`
```
Row-level lock on the org row serializes concurrent allocations per org (independent across orgs → still tenant-isolated). No read-then-write race; no in-memory counter (Principle III).

### Backfill (migration, deterministic — FR-005/SC-003)
For each organization, number existing incidents by creation order, then set the org counter to the max:
```
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY created_at, id) AS n
  FROM incidents
)
UPDATE incidents i SET number = r.n FROM ranked r WHERE i.id = r.id;

UPDATE organizations o
  SET incident_counter = COALESCE((SELECT MAX(number) FROM incidents WHERE tenant_id = o.id), 0);
```
Guarantees: every incident numbered (0 un-numbered), per-org uniqueness, counter continues correctly for new incidents. Runs RLS-safe (migration/superuser context).

### User — display_name (EXISTING, now writable by the user)
`libs/persistence/prisma/schema.prisma` — `User.displayName String? @map("display_name")`. **No schema change.** This feature adds the *write path* (`PATCH /me`) and reads it for the icon/settings. Not tenant-scoped (a user spans orgs). Validated/sanitized on write.

## 2. Derived / projection values (NOT persisted as identifiers)

### IncidentDisplayId (presentation)
`displayId = formatIncidentDisplayId(organization.name, incident.number)` → e.g. `"Acme 42"` (research D2). A pure function of the org's **current** name + the incident's **stable** number. On org rename the prefix updates while the number is unchanged (FR-007). Maps 1:1 to the incident UUID within the org (FR-003). The raw UUID is never part of it.

### User initials (presentation)
`initials(displayName)` (web `apps/web/src/lib/format.ts`) / `initialsOf(displayName)` (`@landfall/edge-consolidation`). Derived, never stored, never a raw id. Fallback when `displayName` is null: derive a safe name from the email local-part (FR-017), then its initials.

## 3. Client-local chrome state (localStorage, per browser — no server state)

Mirrors the chat's existing model (`useWarroomStore` + `chatLayout.ts` / key `landfall.warroom.chatLayout`).

### Right-edge side menu state
| Field | Type | Notes |
|---|---|---|
| `menuCollapsed` | boolean | **default `true`** (closed on first visit — FR-010/SC-004) |
| `menuWidth` | number \| null | px width when open; null = default; clamped like `chatWidth` |

- Store: new `useWarroomStore` fields + actions `toggleMenu()` / `setMenuWidth()`.
- Persistence: `landfall.warroom.menuLayout` via a new `menuLayout.ts` mirroring `chatLayout.ts`; `loadMenuLayout()` seeds initial state (default collapsed), `saveMenuLayout()` on toggle/resize.

## 4. API DTOs (contracts)

- **Incident state DTO** (`@landfall/contracts`, consumed by `apps/web/src/api/incidents.ts` + `useIncidentMeta`): add `number: number` (and optionally a server-computed `displayId: string`). It MUST NOT introduce a new user-facing field carrying the raw UUID beyond the internal `id` already present in the API layer — the UI stops rendering that `id` to users (FR-001/FR-021).
- **MeProfile** (`GET /me`): `{ displayName: string | null, email: string, kind?: 'member' }` — enough to render the icon (initials derived client-side) and the settings view. No raw subject/id in the payload beyond what is needed; the client never displays an id.
- **UpdateProfile** (`PATCH /me`): `{ displayName: string }` — validated (non-empty, ≥1 letter, ≤ max length, sanitized). Invalid ⇒ rejected, stored value unchanged (FR-016/SC-008).

## 5. Invariants (unit + integration tested)

1. **Uniqueness**: no two incidents in the same org share a `number`, including under concurrent creation (FR-002/FR-006, SC-002).
2. **Stability**: an incident's `number` never changes after assignment; re-read returns the same value (FR-002, SC-002).
3. **Coverage**: every incident (incl. pre-existing) has a `number` after backfill (FR-005, SC-003).
4. **Tenant isolation**: org A's numbering is independent of org B's; allocation/read only under `withTenant` RLS (FR-004).
5. **Mapping**: `displayId` ⇄ incident UUID is 1:1 within an org (FR-003, SC-003).
6. **Rename stability**: org rename changes the prefix, not the number (FR-007).
7. **No raw id**: `0` raw incident UUIDs / user ids/subjects rendered to a user across the chrome (FR-021, SC-010).
8. **Self-scoped profile**: `PATCH /me` only ever updates `req.user.sub`; a client-supplied id is ignored/rejected (FR-015, Principle II).
9. **Sanitized profile**: invalid display names rejected without mutating the stored value; valid ones sanitized then persisted (FR-016, SC-008).
10. **Menu default**: `menuCollapsed` defaults to `true` on first visit (FR-010, SC-004).

## 6. Migration summary

- Add `incidents.number Int` + `@@unique([tenantId, number])`.
- Add `organizations.incident_counter Int NOT NULL DEFAULT 0` (or a dedicated counter table — D1).
- Backfill existing incidents (windowed by `created_at`) and seed each org's counter.
- No change to the `users` table shape (display_name already exists).
