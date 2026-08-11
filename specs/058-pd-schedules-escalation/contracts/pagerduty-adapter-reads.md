# Contract: `PagerDutyIntegrationAdapter` new read operations

This is a **library contract** (TypeScript method signatures on
`libs/integrations/src/pagerduty-adapter.ts`'s `PagerDutyIntegrationAdapter` class), not an HTTP/
OpenAPI contract — this feature adds no core-api route. Both methods sit alongside the existing
`readOnCall` and follow its exact calling convention.

## `readSchedules`

```ts
async readSchedules(
  config: IntegrationConfigValues,
  q: ScheduleQuery,
  ctx: VerifyContext,
): Promise<ScheduleReadResult>
```

**Behavior**:
1. Read `config.apiToken`. Missing/empty → `throw new Error('apiToken required')` before any client
   call (matches `readOnCall`).
2. For each `q.scheduleIds` entry, call the injected client:
   `this.clientFactory(token).get('/schedules/${scheduleId}', { data: { since: q.sinceIso, until: q.untilIso } })`.
3. `res.ok === false` on any call → `throw new Error('PagerDuty GET /schedules/{id} HTTP ${status}')`
   (matches `readOnCall`'s error-shape convention) — the whole operation fails, no partial result.
4. Parse `res.data.schedule.final_schedule.rendered_schedule_entries` (array of
   `{ start: string; end: string; user: { id, summary, email? } }`). Resolve `now` from
   `ctx.nowMs ?? Date.now()`.
   - `current` = the entry where `start <= now < end`, or `null` if none.
   - `next` = the entry with the smallest `start >= now` (independent of whether it is contiguous
     with `current`), or `null` if none exists in the window.
5. Map each resolved entry's `user` to an `OnCallResponder` the same way `readOnCall`'s
   `mapResponders`-adjacent logic does today (`displayName` from `user.summary ?? user.name ?? id`,
   `email` from `user.email` when present, `role: 'other'` — a schedule shift has no PagerDuty
   escalation-level concept, unlike `/oncalls`), `escalationPolicyRef: ''` (a schedule read has no
   policy context), `provenance.lookupSeq: -1` (caller stamps the real seq on append, same
   convention as `readOnCall`).

**Never**: fabricates a responder when PagerDuty reports no coverage; silently drops a requested
schedule id from the result (every id in `q.scheduleIds` MUST have a corresponding
`ScheduleResolution` in the output, even if both `current`/`next` are `null`).

## `readEscalationPolicy`

```ts
async readEscalationPolicy(
  config: IntegrationConfigValues,
  q: EscalationPolicyQuery,
  ctx: VerifyContext,
): Promise<EscalationPolicyReadResult>
```

**Behavior**:
1. Same missing-token guard as `readSchedules`/`readOnCall`.
2. `this.clientFactory(token).get('/escalation_policies/${q.policyId}')`.
3. `res.ok === false` → throw (same convention).
4. Parse `res.data.escalation_policy.escalation_rules` (ordered array; each rule has `targets:
   Array<{ id: string; type: string; summary?: string }>`).
5. For each rule (index `i`, 0-based), build one `EscalationLevel` with `level: i + 1`:
   - `type === 'user_reference'` target → one `OnCallResponder` directly from the reference
     (`responderId: id`, `displayName: summary ?? id`, `email: undefined`,
     `role: roleForLevel(i + 1)`, `escalationPolicyRef: q.policyId`).
   - `type === 'schedule_reference'` target → resolve the CURRENT on-call for that schedule id by
     internally calling the same current-shift resolution `readSchedules` uses (a private helper
     shared by both public methods — not a second public call to `readSchedules` itself, to avoid
     a second credential/error round-trip for one already-open call), contributing zero, one, or
     more `OnCallResponder`s to the level.
   - Any other `type` → contributes nothing (skipped, not thrown — research.md R4).
   - A rule whose targets resolve to **zero** responders contributes **no level** to the output
     (mirrors `libs/oncall/src/escalation.ts`'s own `usableLevels()` filter, which already drops
     empty levels — so this adapter's output needs no separate "usable" pass by the caller).
6. Levels are renumbered `1..N` over only the **usable** (non-empty) rules, in original rule order
   — i.e., dropping an empty rule does not leave a gap in the numbering, exactly matching
   `buildEscalationChain`'s own renumbering contract so the caller never has to re-derive levels.

**Never**: throws for an empty/all-unresolvable policy (FR-009) — returns `{ policyRef: q.policyId,
levels: [] }`. Throws only for a genuine transport/HTTP failure or missing credential.

## Compatibility check (SC-004)

```ts
import { buildEscalationChain } from '@landfall/oncall';

const result = await adapter.readEscalationPolicy(config, { policyId: 'PABC123' }, ctx);
const chain = buildEscalationChain({ policyRef: result.policyRef, policyLevels: result.levels });
// chain.source === 'pagerduty-policy' whenever result.levels.length > 0 — asserted in a unit test.
```

## Explicitly unchanged

- `verify(config, ctx)` — unchanged.
- `readOnCall(config, q, ctx)` — unchanged, same signature, same behavior, same tests untouched.
- `capabilities` — unchanged (`['paging', 'oncall-read']`); no new capability id is introduced (spec
  Assumptions).
- `configSchema` — unchanged; no new config field.
