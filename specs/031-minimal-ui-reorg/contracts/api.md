# Contracts: Minimal UI Reorganization — Backend API

Two backend contract surfaces: (1) the **incident display identity** carried on the existing incident state read surface; (2) a new **current-user profile** GET/PATCH pair. Both respect the no-raw-identifier rule (FR-021): no user-facing field surfaces the incident UUID or the user subject/id for display.

## 1. Incident display identity (extends existing incident state)

The incident state/read surface (served by `IncidentsService.getState` and consumed by the web `api/incidents.ts` + `useIncidentMeta`) gains the per-organization number so the client can render the human-readable id.

```
GET /o/:slug/incidents/:id/state        # (existing) — response body EXTENDED
```
Response (relevant fields):
```jsonc
{
  "id": "…uuid…",          // internal identifier — the CLIENT MUST NOT render this to a user
  "number": 42,             // NEW — per-organization incremental number (stable, unique per org)
  "displayId": "Acme 42",  // OPTIONAL NEW — server-computed convenience = format(org.name, number)
  "title": "…",            // projected read-model
  "status": "open",
  "severity": "sev2"
}
```
- **`number`**: integer, assigned at incident creation, unique within the org (`@@unique([tenantId, number])`), stable for the incident's life (FR-002/FR-003).
- **`displayId`**: optional server-side convenience computed as `formatIncidentDisplayId(organization.name, number)` (research D2). The web may compute it client-side instead; either way the raw UUID is never the display value (FR-001).
- **Tenant scope**: read under the existing `withTenant('app.tenant_id')` RLS path; `number` is meaningful only within its org (FR-004).
- **No new endpoint** is required for US1 — this is an additive field on an existing read surface.

## 2. Current-user profile — NEW `GET /me` and `PATCH /me`

A small self-scoped surface (research D4). Guarded by the existing `SessionAuthGuard`; the target user is **always** `req.user.sub` — a client never supplies a user id (Principle II, default-deny + self-scoped).

### GET /me
```
GET /me
Authorization: Bearer <token>
```
- Unauthenticated / invalid token ⇒ **401** (guard denies), no profile returned.
- 200 response:
```jsonc
{
  "displayName": "Ada Lovelace",   // may be null if never set
  "email": "ada@example.com",
  "kind": "member"                  // for the identity model; no raw subject/id for display
}
```
- The client derives initials from `displayName` (or, if null, from the email local-part — FR-017); the response carries no id to display (FR-013/FR-021).

### PATCH /me
```
PATCH /me
Authorization: Bearer <token>
Content-Type: application/json

{ "displayName": "Ada L." }
```
- **Validation/sanitization** (before persist, via `sanitizeDisplayName` — FR-016): trim; MUST be non-empty and contain ≥1 letter; MUST be ≤ max length (~60); control characters/markup stripped.
- Invalid ⇒ **400/422**, stored value **unchanged** (SC-008).
- Valid ⇒ **200** with the updated profile (same shape as `GET /me`); persisted to `User.display_name` for `req.user.sub` only.
- **Audit**: the update is recorded by the existing audit-by-default interceptor (actor = the user; action = profile update; target = own profile).
- **Scope**: only `req.user.sub` is ever updated; any `id`/`sub` in the body is ignored (never trusted).

### DTOs (`@landfall/contracts`)
```ts
interface MeProfile   { displayName: string | null; email: string; kind?: 'member' }
interface UpdateProfile { displayName: string }   // validated per FR-016
```

## 3. Invariants (tested)

- `GET /me` returns the caller's own profile; **0** ability to read another user's profile (no id parameter exists).
- `PATCH /me` updates only `req.user.sub`; a body-supplied id cannot retarget the update (Principle II).
- Invalid display names rejected (400/422) with the stored value unchanged; valid ones sanitized then persisted (FR-016/SC-008).
- Incident state exposes `number` (unique per org, stable); the web renders `displayId`, never the raw `id` (FR-001/FR-021, SC-001/SC-010).
