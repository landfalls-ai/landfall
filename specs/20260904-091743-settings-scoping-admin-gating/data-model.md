# Data Model: Organization Settings for Admins, Personal Settings for Members

One additive index migration on `audit_log_entries` (`tenant_id, occurred_at desc`); no table or column change.

## 1. Organization role (existing)

`Membership.role.key`: `owner | admin | billing_admin | responder | viewer`, or no role
(`libs/persistence/src/seed/default-roles.ts:10-16`; `Membership.roleId` nullable). Client reads it
from `GET /me/organizations` (`role: string | null`, the raw key). `isAdmin = role ∈ {owner, admin}`.
Display labels: Owner, Admin, Billing admin, Responder, Viewer, and "Member" when null.

## 2. Admins list (new read)

`GET /o/:slug/admins` → `[{ displayName: string }]`, active memberships whose role key is owner or
admin, sorted by name. Any active member may read. Display name falls back to the email's local
part, never a raw id.

## 3. Audit entry (existing table, extended view)

`AuditLogEntry` rows (`audit_log_entries`). The list view adds `actorDisplayName?` (human actors
only, resolved from `users`). Filters: `from`, `to` (ISO), `actorId`, `actorType`, `outcome`
(`allowed | denied`), `incidentId` (metadata path). Without `limit`/`cursor` the route keeps its
existing bare-array ascending response (existing callers). With `limit` (1–500) or `cursor`
(opaque, `base64(occurredAt|id)`): order `occurredAt desc, id desc`, response `{ items, nextCursor }`.
New index: `@@index([tenantId, occurredAt(sort: Desc)])` on `audit_log_entries` (migration).

## 4. Audit export (new action, recorded)

`GET /o/:slug/audit/export?format=csv|json&<filters>`: up to `AUDIT_EXPORT_CAP = 10000` entries,
same order. CSV columns: `occurredAt, actorType, actorId, actorDisplayName, action, targetType,
targetId, outcome, incidentId`. JSON: array of the list-view entries. Recorded as an audit entry
`action: 'audit.exported'`, `targetType: 'organization'`, `metadata: { format, filter, count, capped }`,
actor = the admin: rows are queried first, then the entry is recorded, then the body is sent (so
the file never contains its own entry). A refused export records `action: 'audit.exported',
outcome: 'denied'`.

## 5. Routes (client)

- `?me=1&slug=<slug>&tab=profile|assistants|api-keys` → Your settings (every member).
- `?org=1&slug=<slug>&tab=settings&section=audit&from=&to=&actor=&outcome=&incident=` → Audit log
  (admins); the filter lives in the address.
