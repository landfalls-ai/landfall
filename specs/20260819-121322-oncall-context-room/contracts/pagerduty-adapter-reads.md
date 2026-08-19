# Contract: PagerDuty Adapter — Schedules & Escalation Policies (read-only)

Extends `libs/integrations/src/pagerduty-adapter.ts`'s existing `PagerDutyIntegrationAdapter`. Both
operations below follow `readOnCall`'s exact contract (research.md R1): injectable `PdClientLike`
seam, fail-closed credential guard, throw-not-fabricate on HTTP/transport error, `void`/light use of
`VerifyContext`, no change to `capabilities`/`verify()`/`readOnCall`. `configSchema` gains one new
optional field, for a separate reason — see below.

## `readSchedules`

```ts
async readSchedules(
  config: IntegrationConfigValues,
  q: ScheduleQuery,
  ctx: VerifyContext,
): Promise<PdScheduleResult[]>
```

**Behavior**:
1. `token = String(config.apiToken ?? '')`; if empty, `throw new Error('apiToken required')` before
   any client call.
2. `now = new Date(ctx.nowMs ?? Date.now())` (uses the existing optional injected clock —
   `VerifyContext.nowMs`, `libs/integrations/src/types.ts` line 40 — not a new field). Use `??`,
   not a truthiness check: `nowMs: 0` is a legitimate injected value in a test and a `?` test would
   silently discard it for the wall clock. (Senior design review, 2026-08-19 — research.md R1
   already wrote `??`; this line said `?`.)
3. For each `scheduleId` in `q.scheduleIds`: `this.clientFactory(token).get('/schedules/${scheduleId}', { data: { since: q.sinceIso ?? now.toISOString(), until: q.untilIso ?? <since + horizon> } })`.
4. `res.ok === false` → `throw new Error('PagerDuty GET /schedules HTTP ${res.status ?? 'error'}')`.
5. Parse `schedule.final_schedule.rendered_schedule_entries` (`{ start, end, user }[]`). `current` =
   the entry whose `[start, end)` contains `now`; `next` = the entry with the smallest `start >= now`
   (both `null` when absent — never fabricated).
6. Map each entry's `user` the same way `readOnCall` maps `oc.user` (`id`, `name` from
   `user.summary ?? user.name ?? id`, `email` if present) — role is always `'primary'` for a
   schedule-shift responder (a schedule shift has no escalation level).
7. `outcome`: `'resolved'` if `current` or `next` is non-null, else `'no-coverage'`.

**Never**: writes to PagerDuty; returns a `libs/oncall` type; retries on error (the caller decides
retry policy, same as `readOnCall` today).

## `readEscalationPolicy`

```ts
async readEscalationPolicy(
  config: IntegrationConfigValues,
  q: EscalationPolicyQuery,
  ctx: VerifyContext,
): Promise<PdEscalationPolicyResult[]>
```

**Behavior**:
1. Same credential guard as above.
2. For each `policyId`: `this.clientFactory(token).get('/escalation_policies/${policyId}')`.
3. `res.ok === false` → throw, same message shape.
4. Map `escalation_rules` (ordered) to levels 1..N (skipping any rule that resolves to zero
   responders, then renumbering — matches `buildEscalationChain`'s own renumbering contract in
   `libs/oncall/src/escalation.ts` line 65, research.md R11):
   - `targets[].type === 'user_reference'` → resolved directly from the reference (`id`, `summary` as
     `name`; no extra `GET /users/{id}` call).
   - `targets[].type === 'schedule_reference'` → resolved via the same current-shift logic
     `readSchedules` uses (private helper, shared).
   - any other/unknown target type → skipped, not thrown.

**Never**: writes to PagerDuty; performs escalation-chain selection or timeline folding (that's
`libs/oncall/src/escalation.ts`, out of scope for this feature per research.md R11 — issue #191's
concern).

## Explicitly unchanged

`verify()`, `readOnCall()`, `capabilities` (`['paging', 'oncall-read']`, line 58), the
`PdClientLike`/`PdClientFactory` seam shape (lines 36-42). All verified line-exact against the live
adapter by the senior design review (2026-08-19).

## `configSchema` — one new optional field (reachability closure, plan.md CLOSED DECISION, 2026-08-19)

There is no incident→service→escalation-policy mapping anywhere in the platform (research.md R6),
so `configSchema.fields` (lines 62-74) gains one new optional entry so an org can supply a default:

```ts
{
  key: 'escalationPolicyIds',
  label: 'Default escalation policy IDs (comma-separated)',
  type: 'text' as const,
  required: false,
  help: "Used for the war room's on-call/handoff context and the manager brief. Find a policy's id in its PagerDuty URL: app.pagerduty.com/escalation_policies/<id>.",
}
```

Read via the same `IntegrationConfigValues` path as `apiToken` — no new credential type, no new
storage mechanism. Unset behaves exactly like "PagerDuty not configured" for this feature's
room/sweep/brief surfaces (spec.md FR-008/FR-012). `capabilities`, `verify()`, `readOnCall()`, and
the client seam are unaffected by this addition.

## Test contract (mirrors `libs/integrations/test/pagerduty-oncall.contract-spec.ts`)

Per operation, at minimum:
1. Happy path — a fake client returning a realistic response body resolves to the expected mapped
   shape.
2. Empty/no-coverage response → honest `no-coverage`/`levels: []`, not an error.
3. `{ ok: false, status }` response → throws with the HTTP status in the message.
4. Missing `apiToken` → throws BEFORE any client call (`expect(pd.calls).toHaveLength(0)`).

## Sibling-PR coordination note (issue #191, P0-2)

Issue #191 (acknowledgement + escalation loop, a separate worktree) also touches this file and
`apps/core-api/src/integrations/integrations.service.ts`/`OnCallModule`, and consumes
`readEscalationPolicy`'s output as the input to `libs/oncall/src/escalation.ts`'s
`buildEscalationChain`. This contract is written so either PR can land first: `readEscalationPolicy`
is purely additive (a new method, no change to any existing adapter surface), and its output type
(`PdEscalationLevel[]`, mapped 1:1 to `EscalationLevel[]` by the caller) is exactly the shape
`buildEscalationChain` already expects. Whichever PR merges second resolves any textual merge
conflict in `pagerduty-adapter.ts`/`integrations.service.ts`/`oncall.module.ts`; neither PR should
assume the other's file state going in.
