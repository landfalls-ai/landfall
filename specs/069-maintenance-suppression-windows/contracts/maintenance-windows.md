# Contract: Maintenance Windows API

All routes are under the existing per-organization slug prefix, consistent with
`IntegrationsController`/`TriggersController` conventions.

## Admin-gated CRUD

Guarded by `SessionAuthGuard, PoliciesGuard` + `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` — identical gating to `IntegrationsController`.

### `POST /o/:slug/maintenance-windows`

Create a window. Body:

```jsonc
{
  "label": "Staging nightly deploy",
  "scope": { "source": "cloudwatch", "service": "staging-checkout" }, // at least one of source/service
  "recurrence": {
    "kind": "weekly",
    "daysOfWeek": [0, 1, 2, 3, 4, 5, 6],
    "startTime": "02:00",
    "endTime": "03:00"
  }
  // OR: "recurrence": { "kind": "once", "startsAt": "2026-08-10T02:00:00Z", "endsAt": "2026-08-10T04:00:00Z" }
}
```

- 201 with the created window (including `id`) on success.
- 400 with a specific reason on any FR-011 validation failure (empty scope, `endsAt <= startsAt`, empty `daysOfWeek`, malformed time).
- 403 for a non-admin caller (existing `PoliciesGuard` behavior — no new response shape).

### `GET /o/:slug/maintenance-windows`

List the organization's windows (admin only), each including a computed `active: boolean` for the instant of the request.

### `PATCH /o/:slug/maintenance-windows/:id`

Edit label/scope/recurrence. Same validation as create. 404 if `id` does not belong to the caller's organization (never distinguishable from "does not exist at all" — standard tenant-isolation response shape, Constitution II).

### `DELETE /o/:slug/maintenance-windows/:id`

Soft-delete (sets `deletedAt`). 204 on success; already-suppressed `SuppressedTrigger` rows are untouched (Edge Cases).

Every one of the four routes above appends an `AuditService.record()` entry (`action` values `maintenance_window.created` / `.updated` / `.deleted`), mirroring `trigger.ingest_token.issued`'s pattern.

## Member-readable

Guarded by the ordinary member session guard (no `admin` permission required) — everyone in the room needs to see suppression is active, not just the administrator who configured it (research.md Decision 5).

### `GET /o/:slug/maintenance-windows/active`

Returns every currently-active window for the organization, minimally:

```jsonc
{
  "windows": [
    { "id": "…", "label": "Staging nightly deploy", "scope": { "source": "cloudwatch", "service": "staging-checkout" }, "activeUntil": "2026-08-10T03:00:00Z" }
  ]
}
```

`windows: []` when nothing is active — the frontend renders nothing in that case (FR-010/US3 scenario 2).

## Admin-readable suppression history

### `GET /o/:slug/maintenance-windows/suppressed?since=&until=&windowId=`

Admin-gated (same guard as CRUD). Paginated list of `SuppressedTrigger` rows for the organization, optionally filtered by time range or a specific window id — satisfies FR-007/SC-003 ("retrievable by an administrator after the fact").

## Internal (not HTTP): the suppression check itself

Not a network contract — `MaintenanceWindowsService.checkSuppression(tenantId, normalizedTrigger, resolvedEntity)` is called synchronously from `TriggersService`'s three automated entry points (research.md Decision 1) and returns either `{ suppressed: false }` or `{ suppressed: true, matchedWindowIds: string[] }`. On `suppressed: true`, the caller writes one `SuppressedTrigger` row and returns a `TriggerResult`-shaped response indicating suppression rather than calling `ingest()` — the exact response shape (a `suppressed: true` field alongside the existing `TriggerResult` fields, vs. a distinct type) is an implementation detail for `/speckit-tasks` to resolve against each controller's existing response contract, not re-litigated here.
