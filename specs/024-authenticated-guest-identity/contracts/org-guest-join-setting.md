# Contract — Org "Guest Join" Setting (admin)

Mirrors the existing SSO/SCIM admin-setting pattern (`apps/core-api/src/sso/sso.controller.ts`).

## Endpoints

`GET /o/:slug/guest-join` — read current setting.
`PUT /o/:slug/guest-join` — set it.

Both guarded by `@UseGuards(SessionAuthGuard, PoliciesGuard)` + `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` (OpenFGA `admin` relation on `organization:<id>`). Non-admins → `403`.

### DTOs (`libs/contracts/src/dto/organizations.ts`)
```
GuestJoinView   { guestJoinEnabled: boolean }
SetGuestJoin    { guestJoinEnabled: boolean }
```
`OrganizationSchema` also gains optional `guestJoinEnabled` (like `ssoEnabled`).

### Behavior
- `PUT` persists `Organization.guestJoinEnabled` and emits an **audit entry**: `{ actor: <admin sub>, action: 'org.guest_join.changed', target: 'organization:<id>', outcome: 'success', before, after, at }`.
- Change takes effect immediately for subsequent joins/redeems (enforced server-side in the redeem path — see `edge-join-and-guest.md`).
- Turning OFF does **not** retroactively expel present guests (spec assumption); it only refuses new unauthenticated joins.

## Web (admin)

`apps/web/src/admin/GuestJoinConfig.tsx` (new) — load/save via `fetchJson`, following `SsoConfig.tsx`. Renders a labeled **Toggle** (new `ds` `Toggle`/`Switch` primitive) with helper copy:
> "Guest join — when on, people without a Landfall account can join a war room as named guests via a share link. When off, only signed-in members can join."
- Client shows a friendly message on `403` (not an admin); real gating is the server guard.
- Surfaced in the org/admin settings area (same mounting approach as `SsoConfig`).
