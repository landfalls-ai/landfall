# Contract: HTTP routes (native on-call)

Prefix `/o/:slug/oncall/native`. Guards: `SessionAuthGuard` and `PoliciesGuard`. Reads require `member`; writes require `admin`, except that a member may create or delete an override naming themselves. Another organization's ids return 404.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/schedules` | | `{items: [{id, name, timeZone, now: {userId, displayName, until} \| null, next: {...} \| null, gapNow: boolean}]}` |
| POST | `/schedules` | `{name, timeZone}` | schedule (201) |
| GET | `/schedules/:id` | | `{id, name, timeZone, layers: Layer[], overrides: Override[] (upcoming), memberIssues: [{userId, reason: 'not-a-member'}]}` |
| PATCH | `/schedules/:id` | `{name?, timeZone?}` | schedule |
| POST | `/schedules/:id/archive` | | 204, or 409 `{reason: 'in-use', policyIds}` |
| PUT | `/schedules/:id/layers` | `{layers: LayerInput[]}` (the whole ordered set; precedence comes from order, first = highest) | schedule |
| GET | `/schedules/:id/shifts?from&to` | | `{timeZone, segments: [{start, end, userId, displayName, source}]}` (at most 90 days) |
| GET | `/schedules/:id/timeline?from&to` | | member-readable; at most 31 days, default the current week (Monday start) in the schedule zone. `{timeZone, from, to, final: Seg[], layers: [{id, name, segments: Seg[]}], overrides: Seg[]}` with `Seg = {start, end, userId, displayName, source}`; `final` is merged with gaps, each layer is its own rotation (unmerged, no overrides, no gaps), `overrides` are the rows touching the window |
| POST | `/schedules/:id/overrides` | `{userId, startsAt, endsAt}` | override (201) |
| DELETE | `/schedules/:id/overrides/:overrideId` | | 204 |
| GET | `/policies` | | `{items: Policy[]}` |
| POST | `/policies` | `{name, steps, repeat}` | policy (201) |
| PATCH | `/policies/:id` | `{name?, steps?, repeat?}` | policy |
| POST | `/policies/:id/archive` | | 204, or 409 `{reason: 'is-default'}` |
| GET | `/source` | | `{source: 'derived' \| 'landfall', defaultPolicyId: string \| null, complete: boolean, derivedProvider: string \| null}` |
| PUT | `/source` | `{source, defaultPolicyId?}` (admin) | the same as GET |

## Validation

- `LayerInput` = `{name, startsAtLocal, endsAtLocal?, shift: {kind, hours?}, handoffTime, memberUserIds, restrictions}`, validated with zod (`libs/contracts/src/dto/native-oncall.ts`).
- Time zones are validated against `Intl.supportedValuesOf('timeZone')`.
- Override windows must satisfy `endsAt > startsAt` and be at most 31 days long.
- Every write calls `AuditService.record`.
