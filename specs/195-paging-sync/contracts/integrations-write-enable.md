# Contract: Paging Write-Enable Toggle (195)

**Revised 2026-09-11** post senior design review. Extends
`apps/core-api/src/integrations/integrations.controller.ts` /
`integrations.service.ts`, one route pair per paging provider.

## Toggle (admin-only)

`POST /o/:slug/integrations/pagerduty/write-enable` (and the `opsgenie` equivalent)

```jsonc
{ "enabled": true, "writeAsEmail": "responder@example.com" }  // writeAsEmail: PagerDuty only, required when enabling
```

Guarded by `@RequirePermission('admin', ...)` — the real pattern (**nit fix**: an earlier draft
of this contract referenced a nonexistent `AdminOnly` decorator; the actual pattern is
`@UseGuards(SessionAuthGuard, PoliciesGuard)` + `@RequirePermission('admin', { objectType:
'organization', param: 'slug' })`, exactly as the rest of `IntegrationsController` already uses).

On enable:

1. **Single-connection check (S1, NEW)**: refused (`400 {error: 'multiple-connections',
   provider}`) when the tenant has more than one connection configured for that provider.
   Multi-connection paging writes are an explicit v1 non-goal (research.md R12).
2. Validates `writeAsEmail` is present for PagerDuty (`400` if missing).
3. **PagerDuty only, NEW (M7)**: resolves `writeAsEmail` to a real PD user id via the read-only
   `GET /users?query=<email>` endpoint, using the tenant's already-stored REST token. `400
   {error: 'writeAsEmail-not-found'}` if no PD user matches — this is real pre-validation of the
   email, which the original draft explicitly said it would not attempt; M7's own fix (Landfall
   needs the id for echo-suppression regardless) makes doing this validation free.
4. Does **not** re-validate the existing stored REST token/GenieKey's general write scope (no
   side-effect-free way to check that — unchanged from the original design).
5. Persists the marker row (`data-model.md` §2, including `writeAsUserId` for PagerDuty) and an
   audit entry via the existing audit interceptor.

On disable: clears the flag; in-flight drafted-but-unsent `pd-action`/`og-action` messages are
left as-is — they will resolve an explicit `failed` outcome at send time (never
`simulated: true`, S7 — see `contracts/comms-paging-writeback.md`).

→ `200 { provider, writeEnabled, writeAsEmail? }` (non-secret fields only; `writeAsUserId` is
never returned to the client — it exists only for the inbound-suppression comparison).

## Read (member-readable status, S2/FR-015, NEW ROUTE)

`GET /o/:slug/integrations/paging-writes` — a **new**, narrower route (not the full admin-only
`GET /o/:slug/integrations` listing), decorated with a method-level `@RequirePermission('member',
{ objectType: 'organization', param: 'slug' })` override on `IntegrationsController` — the exact
pattern `escalation-config.controller.ts`'s `GET` already uses to override its controller's
admin-only default. **Nit fix / S2 resolution**: an earlier draft assumed the existing admin-only
`GET /o/:slug/integrations` route could serve this need "unchanged" — it cannot, since a war-room
member (not an admin) needs to know whether to render the paging action buttons at all, and the
existing route would 403 them. A separate, narrower, member-readable route avoids widening the
admin-only listing's exposure just to answer one boolean per provider.

```jsonc
{
  "pagerDuty": { "configured": true, "writeEnabled": true },
  "opsgenie": { "configured": false, "writeEnabled": false }
}
```

The existing admin-only `GET /o/:slug/integrations` response also gains
`pagerDutyWriteEnabled`/`opsgenieWriteEnabled` booleans for admin-facing display, unchanged in
spirit from the original draft.

## Failure surfaced back to the admin

When a real write attempt returns a provider permission error (PD `403` on a read-only-scoped key;
OG `403` lacking `Update Access`), the write path does **not** silently retry or flip the flag off
automatically mid-incident-response (S8 — spec and contract now agree on this; an earlier draft of
the spec said the opposite) — it surfaces the provider's error verbatim on that one `failed` send.
The integrations panel separately reflects a "needs reconnection for writes" state, computed from
the most recent failed-with-permission-error write for that provider (read from the audit trail,
not a new persisted status field) — read-only functionality is entirely unaffected.
