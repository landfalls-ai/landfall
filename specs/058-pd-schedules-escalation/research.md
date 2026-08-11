# Phase 0 Research: PD adapter — read schedules + escalation policies

## R1. Buy-vs-build evidence (Constitution Principle I)

**Decision**: No new dependency. Both new operations are implemented through the already-adopted
official `@pagerduty/pdjs` client (`libs/integrations/src/pagerduty-adapter.ts` already imports
`api` from `@pagerduty/pdjs` and uses it for `readOnCall`/`verify`), via the same
constructor-injected `PdClientFactory`/`PdClientLike.get()` seam.

**Rationale**: `@pagerduty/pdjs` is a thin, official REST wrapper — it does not model
schedules/escalation-policies as first-class objects, so there is nothing PagerDuty-specific left
to "adopt" beyond the client already in use. Hand-rolling a second HTTP client for these two
endpoints would violate Principle I in the opposite direction (bypassing the already-adopted
client for no reason).

**Alternatives considered**: A dedicated `@pagerduty/pdjs`-adjacent schedules SDK — none exists;
PagerDuty's REST API is the schedules/escalation-policies interface. Rejected as unnecessary.

## R2. Which PagerDuty endpoint answers "current + next on-call per schedule with shift boundaries"

**Decision**: Call `GET /schedules/{id}` per requested schedule id, with `since`/`until` query
params set to the caller-supplied window, and parse
`schedule.final_schedule.rendered_schedule_entries` — each entry is `{ start, end, user }` in the
schedule's own timezone-normalized ISO8601 form. Partition entries by the resolution instant
(`ctx.nowMs`, defaulting to wall-clock `Date.now()` if unset, mirroring how the rest of the adapter
already treats `ctx`): the entry whose `[start, end)` contains "now" is **current**; the entry with
the smallest `start` that is `>= now` (regardless of contiguity with the current entry — see edge
case below) is **next**. This literally matches the story's own endpoint name (`GET /schedules`)
and gives one call per requested schedule id, so results are naturally already keyed by schedule
(FR-010) with no extra grouping step.

**Rationale / Alternatives considered**: PagerDuty also exposes on-call periods via
`GET /oncalls?schedule_ids[]=<id>&since=&until=` (without `earliest: true`) — the existing
`readOnCall` operation already calls a close cousin of this endpoint (`GET /oncalls` with
`earliest: true`, which collapses to "who's on call right now" only). Widening it to the full
window would also yield each on-call period with explicit `start`/`end`. Rejected as the primary
mechanism for two reasons: (1) `/oncalls` returns a flat list of periods across every escalation
level of every matching schedule in one array — regrouping by `schedule.id` *and* deciding which
periods represent the "next" shift boundary for a given level is strictly more caller-side logic
than one call to `/schedules/{id}` returning that schedule's own rendered timeline; (2) the story
text explicitly names `GET /schedules` as the endpoint to add, and there is no correctness or
simplicity reason to diverge from that. `/oncalls` remains the right (and already-used) tool for
"who is on call right now across possibly many schedules/policies with no shift-boundary need,"
which is exactly what `readOnCall` already does — this feature does not change that operation.

**A genuine constraint recorded, not resolved here**: `rendered_schedule_entries` in PagerDuty's
real API is time-zone-normalized to the schedule's own `time_zone` field, not necessarily UTC. This
feature's contract returns whatever ISO8601 offset PagerDuty's response carries verbatim (no
timezone conversion) — converting/normalizing display timezones is a UI concern for whichever
caller (#213) renders "hands off in NN minutes," not an adapter concern.

## R3. How "next" is determined when the window has a gap after the current shift

**Decision**: "Next" is the earliest entry with `start >= now` in the requested window, full stop
— even if there is a coverage gap between the end of the current shift and the start of that entry.
The adapter does not attempt to detect or flag a gap as an error condition; it is an honest fact
about the schedule (spec Edge Cases: "no next shift found in window" is reported only when *no*
such entry exists at all in `[now, until]`, distinct from a genuine gap that still resolves to an
eventual next shift).

**Rationale**: PagerDuty schedules can legitimately have coverage gaps (e.g. an unassigned rotation
slot); a caller downstream (#213) is better placed to decide whether a gap itself is worth a
warning. Inventing a "gap" outcome here would be speculative product behavior with no consumer yet.

## R4. How escalation policy levels are resolved to named responders

**Decision**: Call `GET /escalation_policies/{id}` once per requested policy id. Its
`escalation_rules` array is already ordered (PagerDuty preserves rule order — it is the escalation
order) — map each rule to one `EscalationLevel`, `level = ruleIndex + 1` (matching the renumbering
convention `libs/oncall/src/escalation.ts`'s `usableLevels()` already applies, so the two are
consistent even though this adapter emits its own numbering independently). For each rule's
`targets`:
- `type: 'user_reference'` → resolve directly from the reference's own `id`/`summary` (PagerDuty
  escalation-policy targets are lightweight references, not full user objects — `email` is **not**
  guaranteed present on a `user_reference`; `OnCallResponder.email` is already optional in
  `libs/oncall/src/types.ts`, so this adapter leaves it `undefined` rather than issuing a second
  `GET /users/{id}` call per target, which would multiply request volume for no requirement this
  story names).
- `type: 'schedule_reference'` → resolve to whoever is **currently** on-call for that schedule id,
  by internally reusing the same schedule-resolution logic as R2 (current-only; a schedule target
  inside an escalation rule does not need "next," since the rule fires now, not at a future shift
  boundary) — this is FR-008. If that schedule currently has no on-call coverage, the target
  contributes no responder to the level (consistent with FR-009's "empty is honest, not an error").
- Any other/unknown target `type` is skipped (contributes no responder) rather than throwing, so an
  unrecognized future PagerDuty target type degrades gracefully instead of failing the whole read.

`role` per responder is derived the same way the adapter's existing `roleForLevel()` helper already
derives it for `/oncalls` (`1 → primary`, `2 → secondary`, else `other`), reusing that helper
against the rule's 1-based position — kept purely for shape-consistency with `OnCallResponder`
(which requires a `role`), not because PagerDuty's escalation-rule model has a "role" concept of
its own.

**Rationale**: This shape is chosen specifically so `readEscalationPolicy`'s result plugs into
`buildEscalationChain({ policyRef, policyLevels })` (`libs/oncall/src/escalation.ts`) with the
caller doing nothing more than `{ policyRef: policy.id, policyLevels: result.levels }` — verified
by SC-004's test. **Alternatives considered**: resolving `user_reference` targets via an extra
`GET /users/{id}` call for `email` — rejected as unnecessary request volume for an optional field
no acceptance criterion asks for.

## R5. Fail-closed credential + error posture

**Decision**: Both new operations open with the exact same guard `readOnCall` uses today —
`const token = String(config.apiToken ?? ''); if (!token) throw new Error('apiToken required');`
— before any client call, and propagate (`throw`) any `res.ok === false` from the injected client
exactly like `readOnCall`'s `PagerDuty GET /... HTTP ${status}` pattern. No new config field, no new
capability id (`oncall-read` already covers "read on-call reality from PagerDuty" and Epic #193
itself groups schedules + escalation policies under the same read-only surface — spec Assumptions).

**Rationale**: Consistency with the existing operation is the entire point (spec FR-003/FR-004/
FR-006) — a caller (or a future maintainer) should not have to learn a second failure contract for
the same adapter.

## R6. Testing approach

**Decision**: Two new Jest contract-spec files under `libs/integrations/test/`, one per operation,
following `pagerduty-oncall.contract-spec.ts`'s exact pattern (a `fakePd()` helper builder + a
recorded fixture response object per scenario). No Testcontainers/integration suite — this mirrors
how `readOnCall` itself has no integration-level test; the only I/O boundary is the injected client,
which unit tests already fully exercise.

**Rationale**: Matches Constitution Principle VII's test-backed delivery without inventing new test
infrastructure for a pure library change with an already-established test pattern one directory
over.
