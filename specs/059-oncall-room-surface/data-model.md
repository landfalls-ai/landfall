# Phase 1 Data Model: On-call room surface — now / next / handoff warning

No migration, no new Prisma model, no new tenant-data table. Every shape
below is either a new timeline event payload (persisted, immutable,
event-sourced per Principle IV) or a pure in-memory projection/composition
type derived from the timeline plus story #212's `readSchedules()` result.

## New persisted field (`libs/persistence/prisma/schema.prisma`)

### `Organization.onCallHandoffWarningMinutes`

The one genuinely persisted addition this feature needs (spec FR-010: the
warning window "MUST be configurable per organization"). Mirrors the
established pattern of a dedicated, nullable/defaulted column per org
setting (`guestJoinEnabled`, `edgeAutoAttachEnabled`) rather than a new
table — this is org **configuration**, not incident timeline truth, so it
does not fall under Principle IV's event-sourcing requirement (that
principle governs the incident record, not tenant settings, and every
existing org-setting column in this schema is a plain mutable column for
the same reason).

| Field | Type | Notes |
|---|---|---|
| `onCallHandoffWarningMinutes` | `Int?` | `NULL` = use the platform default (30, spec Assumptions). No admin endpoint to set it ships in this feature (Assumptions/follow-up) — the column exists so a future admin surface needs no further migration, and so the sweep/warning logic already reads a genuinely per-org value today. |

## New types (`libs/oncall/src/types.ts`)

### `ScheduleShift` (mirrors #212's `ScheduleShift` — REUSED shape, not
redefined; `libs/oncall` re-exports it so this feature's own types don't
duplicate the field list)

| Field | Type | Notes |
|---|---|---|
| `responders` | `OnCallResponder[]` (existing, unchanged) | Usually one; more than one only for a stacked override (spec Edge Cases). |
| `startsAt` | `string` | ISO8601, verbatim from PagerDuty via #212. |
| `endsAt` | `string` | ISO8601, verbatim from PagerDuty via #212. |

### `ScheduleResolutionOutcome`

```ts
type ScheduleResolutionOutcome = 'resolved' | 'no-coverage' | 'lookup-failed';
```

Mirrors `ResolutionOutcome`'s honesty discipline (feature 028): `resolved`
carries `current`/`next`; `no-coverage` means the read succeeded but reports
a gap (spec Story 1 Scenario 2); `lookup-failed` means the read itself
failed or no schedule is configured/linked (spec Story 1 Scenario 3). The
room surface intentionally renders `no-coverage` and `lookup-failed` with
the same "unavailable" copy (spec Edge Cases) while the underlying event
keeps them distinct for audit (FR-009).

### `ScheduleResolution`

Persisted via `oncall.schedule.resolved`; the current-value projection folds
to the latest one per schedule reference (mirrors `RosterHistory`/
`rosterHistory()`).

| Field | Type | Notes |
|---|---|---|
| `lookupSeq` | `number` | Timeline seq this resolution landed at (mirrors `OnCallResolution.lookupSeq`). |
| `outcome` | `ScheduleResolutionOutcome` | See above. |
| `scheduleRef` | `string` | The PagerDuty schedule id resolved (FR-009 provenance). |
| `current` | `ScheduleShift \| null` | `null` only when `outcome !== 'resolved'`, or when resolved with an honest coverage gap. |
| `next` | `ScheduleShift \| null` | `null` only when `outcome !== 'resolved'`, or when PagerDuty reports no next shift in the requested window. |
| `query` | `string` | Human-readable record of the `readSchedules()` call (mirrors `OnCallResolution.query`). |
| `at` | `string` | ISO8601 resolution timestamp. |
| `detail` | `string \| undefined` | Honest failure detail, present only for `lookup-failed` (mirrors `OnCallResolution.detail`). |

### `HandoffWarning` (NOT persisted — computed at render/query time)

| Field | Type | Notes |
|---|---|---|
| `outgoing` | `OnCallResponder` | The current primary (from `ScheduleResolution.current`). |
| `incoming` | `OnCallResponder` | The next primary (from `ScheduleResolution.next`). |
| `handoffAt` | `string` | ISO8601 — equals `current.endsAt`. |
| `minutesUntil` | `number` | `handoffAt - now`, computed with an injected clock (never `Date.now()` inside a pure function — mirrors this repo's existing clockless-fold convention). |

Derived purely from `ScheduleResolution` + an injected `now` + the org's
configured warning-window minutes (spec FR-010) — no new persisted shape;
`libs/oncall/src/handoff.ts`'s `dueHandoffWarning()` returns
`HandoffWarning | null`.

### `HandoffRecord`

Persisted via `oncall.handoff.occurred`. Immutable, one per actual boundary
crossing (spec FR-004).

| Field | Type | Notes |
|---|---|---|
| `seq` | `number` | Timeline seq this record landed at. |
| `scheduleRef` | `string` | Which schedule produced this handoff (FR-009). |
| `outgoingResponderId` | `string` | The primary who handed off. |
| `outgoingDisplayName` | `string` | Denormalized at append time (mirrors how `oncall.resolved` denormalizes responder display names — never a raw id lookup at read time). |
| `incomingResponderId` | `string` | The primary who took over. |
| `incomingDisplayName` | `string` | Denormalized, as above. |
| `handoffAt` | `string` | ISO8601 — the shift boundary's `endsAt`/`startsAt` instant. |
| `sourceLookupSeq` | `number` | The `ScheduleResolution.lookupSeq` that informed this handoff — audit trail back to the PagerDuty read (FR-009). |
| `idempotencyKey` | `string` | Deterministic — `${incidentId}:${scheduleRef}:${handoffAt}` (spec FR-004's "exactly once" guarantee; sweep checks the timeline for an existing event with this key before appending, same OCC-retry shape as every other `oncall.*` append). |

## New event types (`libs/oncall/src/events.ts`)

Added to `ONCALL_EVENT_TYPES`:

- `scheduleResolved: 'oncall.schedule.resolved'` — payload = `ScheduleResolution` (minus `lookupSeq`, stamped on append, exactly like `resolvedEvent()`).
- `handoffOccurred: 'oncall.handoff.occurred'` — payload = `HandoffRecord` (minus `seq`, stamped on append).

Both event types are additive to the existing `ONCALL_EVENT_TYPES` const and
the existing `isOnCallEvent()` type guard picks them up automatically (no
guard logic changes needed — it already matches on the const's values).

## Widget-plan composition (`libs/dashboard-engine/src/widget-plan/oncall-widget.ts`)

### `OnCallWidget`

| Field | Type | Notes |
|---|---|---|
| `widgetId` | `string` | Fixed `'w-oncall'` (mirrors `STATUS_WIDGET_ID` — one UPSERT-in-place card per incident, not one per resolution). |
| `type` | `'oncall'` | New widget-body type (routed in `apps/web/src/widgets/WidgetCard.tsx`). |
| `data.outcome` | `ScheduleResolutionOutcome` | Drives which of the three room states renders (resolved / no-coverage / unavailable — spec FR-002). |
| `data.current` | `{ displayName: string; initials: string } \| null` | Never a raw id (spec FR-001/SC-002). |
| `data.next` | `{ displayName: string; initials: string } \| null` | As above. |
| `data.handoffWarning` | `{ outgoingName: string; incomingName: string; minutesUntil: number } \| null` | Present only when `dueHandoffWarning()` returns non-null (spec FR-003). |
| `stale` | `boolean` | Set when the underlying resolution is older than one polling interval — mirrors the `ErrorBudgetStatWidget.stale` convention exactly. |

`planOnCallWidget(resolution: ScheduleResolution, warning: HandoffWarning | null, now: string): OnCallWidget`
is pure and framework-free (no I/O), matching `planErrorBudgetWidgets()`'s
signature style.

## Manager brief additions (`libs/mcp-gateway/src/brief.ts` / `types.ts`)

`BriefInput` gains one new optional field:

| Field | Type | Notes |
|---|---|---|
| `onCallSchedule` | `{ current: string; next: string } \| null \| undefined` | Display names only (never a raw id — same rule as the room surface). `undefined`/`null`/absent all mean "no resolution available" — the brief falls through to the existing `UNKNOWN_ONCALL` unknown unchanged (spec Story 3 Scenario 2). |

`ManagerBriefView` gains one new optional field, `onCallSchedule`, populated
via `recordedFact()` exactly like `severity`/`lifecycle` are today, only
when `input.onCallSchedule` is present (spec FR-007). No existing
`BriefInput`/`ManagerBriefView` field changes shape.

## Why no new persisted *incident* entity beyond the two event types

Both `ScheduleResolution` and `HandoffRecord` are event-sourced timeline
facts, not independently-mutated rows — exactly the shape every other
`oncall.*` fact already takes (Principle IV). The widget-plan and brief
types are pure, unpersisted projections computed on demand, following
`libs/dashboard-engine`'s and `libs/mcp-gateway`'s existing conventions.
The one persisted addition in this feature (`Organization.onCallHandoffWarningMinutes`,
above) is deliberately NOT an exception to this — it is tenant
**configuration**, the same category as `guestJoinEnabled`/
`edgeAutoAttachEnabled`, not incident timeline truth, so it sits outside
Principle IV's scope by the same reasoning every other org-setting column
in this schema already does.
