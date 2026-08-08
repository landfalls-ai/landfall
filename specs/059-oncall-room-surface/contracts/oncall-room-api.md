# Contract: on-call schedule room API + manager-brief input

## `POST /o/:slug/incidents/:incidentId/oncall/schedule/resolve`

Mirrors `POST .../oncall/resolve` exactly (same guard stack:
`SessionAuthGuard`, `PoliciesGuard`, `RequirePermission('member', ...)`).

**Request body**:

```ts
interface ResolveScheduleArgs {
  scheduleIds: string[]; // required, non-empty — mirrors #212's ScheduleQuery.scheduleIds
  handoffHorizonMinutes?: number; // optional — defaults to the org's configured warning window (spec FR-010)
}
```

**Response** (200): the freshly-appended `ScheduleResolution` (data-model.md),
with `lookupSeq` set to its landing seq — same response shape convention as
`POST .../oncall/resolve`'s `OnCallResolution` response.

**Failure modes**: never a 4xx/5xx for "no PagerDuty configured" or "no
coverage" — those are 200 responses with `outcome: 'lookup-failed'` /
`'no-coverage'` respectively (spec FR-002's honesty guarantee applies at the
API boundary, not just the room UI). A malformed/empty `scheduleIds` is the
one genuine 400.

## `GET /o/:slug/incidents/:incidentId/oncall/schedule`

Mirrors `GET .../oncall` (`getRoster`) — read-only projection, no PagerDuty
call, folds the timeline for the latest `oncall.schedule.resolved` per
requested/linked schedule.

**Response** (200): `ScheduleResolution | null` (`null` only when no
resolution has ever been attempted for this incident — distinct from
`outcome: 'lookup-failed'`, which means a resolution WAS attempted and
failed). The room widget treats both `null` and `lookup-failed` as the same
"unavailable" display state (spec Edge Cases) but the API preserves the
distinction for callers that care (e.g. deciding whether to show a "resolve
now" action).

## `GET /o/:slug/incidents/:incidentId/oncall/handoff-warning`

New, room-widget-facing endpoint. Computes `dueHandoffWarning()`
(data-model.md) against the latest schedule resolution and the org's
warning-window setting, using the request-time clock (server `now`) — this
is the ONE place server wall-clock time is read directly, consistent with
this repo's existing convention of injecting `now` everywhere else for
testability (mirrors how `apps/core-api`'s existing SLO/escalation endpoints
read the clock at the HTTP boundary, not inside a pure lib function).

**Response** (200): `HandoffWarning | null`.

## Widget wiring

`OnCallService`'s room-facing read (`getScheduleResolution` +
`getHandoffWarning`, composed) feeds `planOnCallWidget()`
(`libs/dashboard-engine`) to produce the `w-oncall` widget-plan entry,
appended/upserted via the same `widgetExecuted`-style event the existing
`w-status`/`w-remediation` widgets use (`STATUS_WIDGET_ID`-equivalent fixed
`widgetId: 'w-oncall'` so the room UPSERTs one card rather than
accumulating a new card per resolution) — reuses the existing widget-append
machinery in `apps/core-api/src/diagnosis/` unchanged; this feature only
supplies the composer function, not a new append pathway.

## Manager-brief input contract (`libs/mcp-gateway`)

The manager-brief assembly caller (wherever `BriefInput` is constructed for
a given incident — the existing feature-042 assembly site, unchanged file
otherwise) is extended to additionally read the latest
`oncall.schedule.resolved` from the timeline and populate
`BriefInput.onCallSchedule` when `outcome === 'resolved'`:

```ts
onCallSchedule: resolution?.outcome === 'resolved'
  ? { current: resolution.current?.responders[0]?.displayName ?? '', next: resolution.next?.responders[0]?.displayName ?? '' }
  : undefined
```

When `undefined`, `brief.ts`'s existing `UNKNOWN_ONCALL` logic is
byte-for-byte unchanged (spec Story 3 Scenario 2) — this feature adds a
populated-case branch, it does not touch the existing unknown-case branch.
