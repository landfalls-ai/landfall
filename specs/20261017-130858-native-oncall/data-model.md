# Data Model: Native On-Call (migration 0079)

All tables have FORCE ROW LEVEL SECURITY and a `tenant_isolation` policy on `tenant_id`, with grants to `landfall_app` following migration 0070.

## oncall_schedules
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid | |
| name | text | 1 to 100 characters, unique per tenant among non-archived |
| time_zone | text | IANA, validated with `Intl.supportedValuesOf` and luxon |
| archived_at | timestamptz null | |
| created_by, updated_by | uuid | user ids |
| created_at, updated_at | timestamptz | |

## oncall_layers
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid | |
| schedule_id | uuid FK | cascade on schedule delete (schedules are archived, not deleted, in normal use) |
| name | text | |
| precedence | int | higher wins; unique per schedule |
| starts_at_local | text | `YYYY-MM-DDTHH:mm`, in the schedule zone |
| ends_at_local | text null | |
| shift_kind | text | `daily`, `weekly` or `hours` |
| shift_hours | int null | 1 to 336, when `shift_kind = hours` |
| handoff_time | text | `HH:mm` |
| member_user_ids | uuid[] | ordered, at most 50 |
| restrictions | jsonb | `[{days: string[], from: 'HH:mm', to: 'HH:mm'}]`, at most 14 |

## oncall_overrides
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid | |
| schedule_id | uuid FK | |
| user_id | uuid | who covers |
| starts_at, ends_at | timestamptz | `ends_at > starts_at`, at most 31 days |
| created_by | uuid | |
| created_at | timestamptz | the newest wins on overlap |

Index `(tenant_id, schedule_id, ends_at)`.

## oncall_escalation_policies
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid | |
| name | text | |
| steps | jsonb | `[{targets: [{kind: 'schedule' \| 'user', id}], waitMinutes: 1..60}]`, 1 to 10 steps, 1 to 10 targets each |
| repeat | int | 0 to 5 |
| archived_at | timestamptz null | |
| created_by, updated_by, created_at, updated_at | | |

## organizations (two new nullable columns)
- `oncall_source text null`: `derived` or `landfall`.
- `oncall_default_policy_id uuid null`.

## Referential rules (enforced in the service)

- A schedule cannot be archived while a non-archived policy targets it.
- A policy cannot be archived while it is the org default.
- Member ids must be active members of the tenant.
- Archiving keeps rows, so history and handoff provenance still resolve.

## Engine types (`libs/oncall/src/native-schedule.ts`)

```ts
type Segment = { start: string; end: string; userId: string | null; source: 'layer' | 'override' | 'gap'; layerId?: string; overrideId?: string };
whoIsOnCall(schedule, atIso): { userId: string | null; source; layerId?; overrideId?; segmentEnd: string }
shifts(schedule, fromIso, toIso): Segment[]   // merged, bounded
```
