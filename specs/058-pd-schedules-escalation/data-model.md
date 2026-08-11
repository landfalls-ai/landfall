# Phase 1 Data Model: PD adapter — read schedules + escalation policies

Nothing in this feature is persisted — no migration, no new Prisma model, no new tenant-data table,
no new timeline event type. Every shape below is an **in-memory read result**, returned directly
from a `PagerDutyIntegrationAdapter` method call and owned entirely by the caller (which is where
any future persistence/event-sourcing belongs — see `libs/oncall`'s existing `resolveOnCall` for
the pattern #210/#213 are expected to follow). Types marked "**REUSED**" already exist in the repo
today and are not redefined by this feature — they are the reason this feature's shapes are
designed the way they are.

## New types (added to `libs/integrations/src/pagerduty-adapter.ts`, exported from `libs/integrations/src`)

### `ScheduleQuery`

Input to `readSchedules`.

| Field | Type | Notes |
|---|---|---|
| `scheduleIds` | `string[]` | Required, non-empty. One or more PagerDuty schedule ids to resolve. |
| `sinceIso` | `string` | Required. ISO8601 start of the handoff-horizon window (caller-supplied — spec Assumptions). |
| `untilIso` | `string` | Required. ISO8601 end of the window. |

### `ScheduleShift`

One resolved shift boundary — either the current or the next on-call period for a schedule.

| Field | Type | Notes |
|---|---|---|
| `responders` | `OnCallResponder[]` (**REUSED**, `libs/oncall/src/types.ts`) | Usually one entry; more than one only if PagerDuty reports overlapping simultaneous coverage for the same period (edge case: stacked override). |
| `startsAt` | `string` | ISO8601, verbatim from PagerDuty (no timezone conversion — research.md R2). |
| `endsAt` | `string` | ISO8601, verbatim from PagerDuty. |

### `ScheduleResolution`

One schedule's result within `ScheduleReadResult.schedules`.

| Field | Type | Notes |
|---|---|---|
| `scheduleId` | `string` | Echoes the requested id (FR-010: results keyed distinctly per schedule). |
| `current` | `ScheduleShift \| null` | `null` = honest "no coverage right now" (spec Edge Cases), never omitted/undefined. |
| `next` | `ScheduleShift \| null` | `null` = honest "no next shift found in the requested window" (spec Edge Cases). |

### `ScheduleReadResult`

Return type of `readSchedules`.

| Field | Type | Notes |
|---|---|---|
| `schedules` | `ScheduleResolution[]` | One entry per requested `scheduleIds` element, same order. |

### `EscalationPolicyQuery`

Input to `readEscalationPolicy`.

| Field | Type | Notes |
|---|---|---|
| `policyId` | `string` | Required. One PagerDuty escalation policy id — the adapter resolves one policy per call (mirrors how `#210`/`buildEscalationChain` consumes exactly one `policyRef` at a time; no batch need is named by any acceptance criterion). |

### `EscalationPolicyReadResult`

Return type of `readEscalationPolicy`. Deliberately shaped to satisfy
`buildEscalationChain({ policyRef, policyLevels })`'s input contract with no reshaping.

| Field | Type | Notes |
|---|---|---|
| `policyRef` | `string` | Echoes `policyId` — maps directly onto `buildEscalationChain`'s `policyRef` arg. |
| `levels` | `EscalationLevel[]` (**REUSED**, `libs/oncall/src/types.ts`) | Ascending order, 1-based, matches `buildEscalationChain`'s `policyLevels` arg exactly (FR-007/SC-004). Empty array = honest "no usable policy" (FR-009), never thrown for this case. |

## Reused types (no change — the contract this feature must slot into)

### `OnCallResponder` (`libs/oncall/src/types.ts`, unchanged)

```ts
interface OnCallResponder {
  responderId: string;
  displayName: string;
  email?: string;          // left undefined for escalation-policy user_reference targets (research.md R4)
  slackHandle?: string;    // never populated by this adapter — that is OnCallService's job (028)
  slackReachable: SlackReachable; // this adapter sets 'unmatched' — Slack resolution is out of scope here
  role: 'primary' | 'secondary' | 'other';
  escalationPolicyRef: string;
  provenance: { lookupSeq: number; query: string };
  // provenance.lookupSeq is a placeholder (-1) here, same convention `readOnCall`'s
  // mapResponders() already uses — the CALLER stamps the real timeline seq on append,
  // exactly as OnCallService.appendResolvedEvent already does for readOnCall's output.
}
```

### `EscalationLevel` / `EscalationChain` (`libs/oncall/src/types.ts`, unchanged)

```ts
interface EscalationLevel {
  level: number;               // 1-based, ascending
  responders: OnCallResponder[];
}
```

`readEscalationPolicy`'s `levels` field is exactly `EscalationLevel[]` — no adapter type of its own
duplicates this shape.

## Why no new persisted entity

Both new operations are, by construction, the same kind of thing `readOnCall` already is: a
read-through mapping from a live PagerDuty response to a Landfall-shaped in-memory result, with
zero opinion about persistence. Precedent: `OnCallService.resolveOnCall` (feature 028) is the
caller that turns `readOnCall`'s result into an event-sourced `oncall.resolved` timeline event —
this feature does not need (and per FR-012, must not add) an equivalent caller for schedules/
escalation policies; that responsibility belongs to #213 and #210 respectively, each of which will
define its own event type(s)/projection(s) for whatever it persists, in its own spec.
