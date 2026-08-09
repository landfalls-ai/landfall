# Phase 1 Data Model: Maintenance / Suppression Windows Per Organization

## MaintenanceWindow

A per-organization, admin-authored suppression rule. Maps to spec.md's "Maintenance Window" key
entity (FR-001–FR-003, FR-011).

| Field | Type | Notes |
|---|---|---|
| `id` | `String` (uuid v7) | PK, matches the repo's existing id convention (`@default(uuid(7))`). |
| `tenantId` | `String` (uuid) | FK → `Organization.id`. RLS-scoped, indexed, mirrors every other tenant-scoped table. |
| `label` | `String` | Human-meaningful name ("Staging nightly deploy"), required — FR-011 rejects an unnamed window at the API layer even though the column itself is non-null with no other constraint. |
| `scopeSource` | `String?` | One of `TriggerSourceSchema`'s values (`datadog`\|`cloudwatch`\|`pagerduty`\|`opsgenie`; deliberately excludes `manual`/`edge-investigation` — those are the human-initiated sources FR-008 always exempts, so they can never appear in a scope filter that would suppress them). Nullable. |
| `scopeService` | `String?` | Matches `ResolvedEntity.id` (research.md Decision 3). Nullable. |
| `recurrenceKind` | `String` | `'once'` \| `'weekly'` — which of the two shapes below is populated. |
| `startsAt` | `DateTime?` | Set iff `recurrenceKind = 'once'`. |
| `endsAt` | `DateTime?` | Set iff `recurrenceKind = 'once'`; must be `> startsAt` (FR-011). |
| `recurDaysOfWeek` | `Int[]` | Set iff `recurrenceKind = 'weekly'`; values `0`–`6` (Sunday–Saturday), at least one entry. |
| `recurStartTime` | `String?` | `HH:mm` in **UTC** (no per-organization timezone exists in the schema — spec.md Assumptions), set iff `recurrenceKind = 'weekly'`. |
| `recurEndTime` | `String?` | `HH:mm` in UTC, set iff `recurrenceKind = 'weekly'`; if `<= recurStartTime`, the window is interpreted as crossing midnight (spans into the next day) rather than rejected — matches the spec's own "02:00–03:00" example, which does not cross midnight, and generalizes to the case that does. |
| `createdByUserId` | `String` | FK → `User.id`. The administrator who created it (FR-004). |
| `createdAt` / `updatedAt` | `DateTime` | Standard. |
| `deletedAt` | `DateTime?` | Soft delete — a deleted window's past suppressions remain explainable (a `SuppressedTrigger` keeps its `windowIds` even after the window is gone), matching Edge Cases' "nothing already suppressed is retroactively un-suppressed." |

**Validation rules** (FR-011, enforced in `MaintenanceWindowsService`, not the database):
- Exactly one of `scopeSource`/`scopeService` must be non-null, or both — never neither.
- `recurrenceKind = 'once'` ⇒ `startsAt`/`endsAt` set, both recurrence fields null, `endsAt > startsAt`.
- `recurrenceKind = 'weekly'` ⇒ `recurDaysOfWeek`/`recurStartTime`/`recurEndTime` set, both one-off fields null, `recurDaysOfWeek` non-empty, times match `HH:mm`.

**Indexes**: `@@index([tenantId, deletedAt])` (list/active-lookup), `@@index([tenantId, scopeSource, scopeService])` (match query).

## SuppressedTrigger

A durable record of one automated trigger a window silenced. Maps to spec.md's "Suppressed
Trigger Record" key entity (FR-007, SC-003).

| Field | Type | Notes |
|---|---|---|
| `id` | `String` (uuid v7) | PK. |
| `tenantId` | `String` (uuid) | FK → `Organization.id`. RLS-scoped. |
| `windowIds` | `String[]` | Every `MaintenanceWindow.id` this trigger matched (Edge Cases: overlapping windows recorded once, all matches named). |
| `source` | `String` | The trigger's `TriggerSource` value. |
| `entityHint` | `String?` | The resolved entity identifier that matched (or was present), for human review. |
| `rawSummary` | `String` | Same short human summary `NormalizedTrigger.rawSummary` already carries. |
| `occurredAt` | `DateTime` | From the trigger itself (`NormalizedTrigger.occurredAt`). |
| `suppressedAt` | `DateTime` | When Landfall evaluated and suppressed it. |

**Indexes**: `@@index([tenantId, suppressedAt])` (chronological review, FR-007).

**Deliberately not modeled**: no relation to `Incident` (none is created — that's the entire
point) and no relation to the timeline event log (Constitution IV's event log is about incidents;
a suppression is a fact about the *absence* of one, recorded in its own table exactly as
`OpsgenieAlertLink` records a fact that isn't incident-timeline-shaped either).

## Non-persisted: window-match evaluation

`isWindowActive(window, now, tz)` and `matchesScope(window, trigger)` are pure functions —
`now`/`tz` passed in explicitly (never read from the system clock inside the function), matching
this repo's established pattern of clockless, table-driven-testable predicates (e.g. `resolveTrigger`,
`StreamingTranscriptAssembler` from feature 048). No new runtime state; every evaluation is a
plain function of the row plus the instant being evaluated.
