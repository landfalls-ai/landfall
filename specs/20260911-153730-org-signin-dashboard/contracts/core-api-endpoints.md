# Contract: New core-api Endpoints

All four new endpoints follow patterns already shipped elsewhere in `apps/core-api` — see
`research.md` R2 and R5 for the precedent each one extends. None of these routes are new
externally-facing integrations (Constitution's Integration Definition of Done is N/A — see plan.md).

## 1. `POST /auth/edge-refresh`

Thin sibling of `POST /auth/cli-refresh` (`cli-refresh.controller.ts:25`) and `POST
/auth/session-refresh` (`session-refresh.controller.ts:33`) — delegates 100% of its logic to the same
`CliRefreshService`. No `SessionAuthGuard` (must work when the access token has already expired, same
reasoning as its two siblings).

**Request**:
```json
{ "refreshToken": "lf_refresh_..." }
```

**Response 200**:
```json
{
  "accessToken": "<jwt>",
  "refreshToken": "lf_refresh_...",
  "expiresAt": "2026-09-18T12:00:00.000Z"
}
```
(New refresh token — rotation happens on every call, per `CliRefreshService.refresh()`.)

**Response 401**: refresh token unknown, expired, or reuse-detected (chain revoked). Client must fall
back to FR-011's sign-in prompt.

## 2. `POST /auth/edge-logout`

Thin sibling of `POST /auth/cli-logout` (`cli-refresh.controller.ts:48`). Revokes the refresh chain
server-side. Called by the daemon on explicit sign-out (FR-007) before clearing the local Keychain
entry.

**Request**:
```json
{ "refreshToken": "lf_refresh_..." }
```

**Response 204**: no body. Idempotent — an already-revoked or unknown token still returns 204.

## 3. `GET /o/:slug/postmortems`

New. Same guard stack as `GET /o/:slug/incidents`:
`@UseGuards(SessionAuthGuard, PoliciesGuard)` + `@RequirePermission('member', {objectType:
'organization', param: 'slug'})`.

**Query params**: `cursor?`, `limit?` (keyset pagination, matching `IncidentsController`'s existing
list route).

**Response 200**:
```json
{
  "items": [
    {
      "incidentId": "uuid",
      "number": 42,
      "title": "Cache stampede on checkout",
      "postmortemStatus": "draft",
      "postmortemUpdatedAt": "2026-09-10T08:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

Backed by `IncidentMetrics.postmortemStatus`/`postmortemUpdatedAt` (data-model.md §3) — a derived,
rebuildable projection, filtered to `postmortemStatus IS NOT NULL`. **Corrected after senior review**:
`postmortemStatus` has exactly one possible non-null value, `"draft"`, folded from the single
`scribe.postmortem.drafted` event this codebase actually emits (`libs/scribe/src/types.ts:367-369`) —
there is no `"finalized"` state; no finalize/publish event exists anywhere in this codebase today.

## 4. `GET /o/:slug/members`

New. **Same** OpenFGA-gated stack as incidents/postmortems above (deliberately not the weaker
plain-RBAC pattern `GET /o/:slug/admins`/`GET /o/:slug/invitations` use today — research.md R5).

**Response 200**:
```json
{
  "items": [
    { "userId": "uuid", "displayName": "Alex Rivera", "role": "admin" },
    { "userId": "uuid", "displayName": "Sam Lee", "role": "member" }
  ]
}
```

**Corrected after senior review**: no `email` field. `spec.md`'s own Assumptions define the directory
as "who is in the organization and their role," and `organizations.controller.ts:29-33`'s existing
`GET /o/:slug/admins` route already deliberately "exposes names only" — this response matches both.
`displayName` (nullable on `User`, `schema.prisma:307`) needs a non-email fallback; `role` is resolved
via `roleId → Role.key` (`schema.prisma:492`), the same join `org-admin.ts:62` already performs.

Reads `Membership` filtered to `status = 'active'` for the org — no schema change, just a new route
over an existing table with a broader filter than the two existing admin/invitation routes apply.
A guest edge-ticket principal is refused before the OpenFGA check by `SessionAuthGuard`'s own
incidentId-param mismatch (neither this route nor `/o/:slug/postmortems` carries one) — cover this with
an explicit test.

## Reused, unmodified endpoints

- `POST /auth/cli-handoff` + `POST /auth/cli-handoff/poll` — Edge's `signIn()` already calls these
  (`apps/edge/src/daemon/control-plane/auth.ts`). Zero changes.
- `GET /me/organizations`, `POST /auth/switch-organization` — called as-is for FR-006a (research.md
  R6).
- `GET /o/:slug/incidents` — called as-is for the dashboard's incidents sub-view.
