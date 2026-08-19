# Data Model: On-Call Context In The Room

Every shape below is either (a) already present on `dev` and reused verbatim, or (b) new and
deliberately scoped to exactly one layer, following `libs/integrations` / `libs/oncall`'s existing
adapter-flat-shape vs. projection-typed-shape split (research.md R2).

## 1. Adapter-layer shapes (new, `libs/integrations/src/pagerduty-adapter.ts`)

Flat, `libs/integrations`-local. Deliberately NOT the `libs/oncall` types — see research.md R2 for
why `libs/integrations` cannot and must not import `@landfall/oncall`.

```ts
export interface PdScheduleShift {
  responders: OnCallReadResponder[]; // reuses the existing flat responder shape (lines 15-22)
  startsAt: string; // ISO8601, passed through verbatim from PagerDuty
  endsAt: string;
}

export type PdScheduleOutcome = 'resolved' | 'no-coverage' | 'lookup-failed';

export interface PdScheduleResult {
  scheduleId: string;
  outcome: PdScheduleOutcome;
  current: PdScheduleShift | null;
  next: PdScheduleShift | null;
}

export interface ScheduleQuery {
  scheduleIds: string[];
  /**
   * Horizon for the "next" shift lookahead. BOTH are optional and BOTH are defaulted BY THE
   * ADAPTER when absent — `since` to the resolution instant (`ctx.nowMs ?? Date.now()`), `until`
   * to `since + LOOKAHEAD_HOURS` — because `GET /schedules/{id}` returns no
   * `final_schedule.rendered_schedule_entries` at all without a window, so a "caller supplies it"
   * rule would make the no-argument call silently useless.
   *
   * (Senior design review, 2026-08-19: this comment previously read "defaults applied by the
   * caller, not the adapter", which directly contradicted step 3 of
   * contracts/pagerduty-adapter-reads.md. The contract's behavior is authoritative; this is now
   * aligned to it. `LOOKAHEAD_HOURS` is an adapter-local const — pick one value, name it, and
   * assert it in the contract spec.)
   */
  sinceIso?: string;
  untilIso?: string;
}

export interface PdEscalationLevel {
  level: number; // 1-based, ascending, matches PagerDuty's own escalation_rules order
  responders: OnCallReadResponder[];
}

export interface PdEscalationPolicyResult {
  policyId: string;
  levels: PdEscalationLevel[];
}

export interface EscalationPolicyQuery {
  policyIds: string[];
}
```

**Validation / honesty rules** (mirrors `readOnCall`'s existing posture):
- Missing `apiToken` → throw before any client call (never a silent empty result).
- `res.ok === false` → throw (`PagerDuty GET /schedules HTTP ${status}`), never return a stale/empty
  shape.
- A schedule with nobody currently rostered → `outcome: 'no-coverage'`, `current: null`, honest, not
  an error.
- An `escalation_rules` target of an unrecognized type is skipped, not thrown on; an empty/no-level
  policy returns `levels: []`.

## 2. `libs/oncall` projection shapes — ALREADY ON `dev`, reused verbatim (no changes)

Source: `libs/oncall/src/types.ts` (verified, research.md R3). Listed here for completeness only —
this feature does not redefine any of these.

| Type | Shape |
|---|---|
| `ScheduleResolutionOutcome` | `'resolved' \| 'no-coverage' \| 'lookup-failed'` |
| `ScheduleShift` | `{ responders: OnCallResponder[]; startsAt: string; endsAt: string }` |
| `ScheduleResolution` | `{ lookupSeq: number; outcome: ScheduleResolutionOutcome; scheduleRef: string; current: ScheduleShift \| null; next: ScheduleShift \| null; query: string; at: string; detail?: string }` |
| `HandoffWarning` | `{ outgoing: OnCallResponder; incoming: OnCallResponder; handoffAt: string; minutesUntil: number }` (derived, not persisted) |
| `HandoffRecord` | `{ seq: number; scheduleRef: string; outgoingResponderId: string; outgoingDisplayName: string; incomingResponderId: string; incomingDisplayName: string; handoffAt: string; sourceLookupSeq: number; idempotencyKey: string }` |
| `EscalationLevel` / `EscalationChain` / `EscalationStep` / `EscalationChainSource` | unchanged — this feature's `readEscalationPolicy` output feeds `EscalationLevel[]` for issue #191's consumer, per research.md R11 |

**Lifecycle**: `ScheduleResolution` is a fold of `oncall.schedule.resolved` events, latest-wins for
"current", full history retained (mirrors `roster.ts`'s `projectRoster`/`rosterHistory` split).
`HandoffWarning` is a pure derived view (never persisted) computed at read time from a
`ScheduleResolution` + the org's warning window + `now`. `HandoffRecord` is a fold of
`oncall.handoff.occurred` events — append-only, at most one per
`(incidentId, scheduleRef, handoffAt)` triple (its `idempotencyKey`).

## 3. New timeline event types (`libs/oncall/src/events.ts`)

| Constant | Type string | Payload | Builder |
|---|---|---|---|
| `scheduleResolved` | `oncall.schedule.resolved` | `Omit<ScheduleResolution, 'lookupSeq'>` (caller stamps `lookupSeq` to the landing seq, same pattern as `resolvedEvent`) | `scheduleResolvedEvent(r)` |
| `handoffOccurred` | `oncall.handoff.occurred` | `Omit<HandoffRecord, 'seq'>` | `handoffOccurredEvent(r)` |

Both added by hand to the `||` chain in `isOnCallEvent` (`events.ts` lines 161-170) — confirmed NOT
automatic (research.md R4).

## 4. `apps/core-api` service-layer additions

- `OnCallService.resolveSchedule(slug, incidentId, args?: { escalationPolicyIds?: string[] })`:
  resolves the effective policy id set — `args.escalationPolicyIds` if the (future, e.g. #191's)
  caller supplies one, else the org's configured `configSchema.escalationPolicyIds` default
  (reachability closure, plan.md CLOSED DECISION) — calls `IntegrationsService.readEscalationPolicy`
  then `readSchedules` for each schedule-backed level, catches a throw into an honest
  `lookup-failed` resolution, appends `oncall.schedule.resolved` via the existing OCC-retry-append
  pattern (mirrors `resolveOnCall`, `oncall.service.ts` lines 94-143). Returns/records nothing (an
  honest absence, not an error) when the org has no default configured — FR-008/FR-012.
- `OnCallService.getScheduleResolution(slug, incidentId)`: pure read, folds the incident's timeline
  with `projectScheduleResolution` (mirrors `getRoster`, lines 181-183), then also computes the live
  `HandoffWarning` (if any) via `dueHandoffWarning(resolution, warningMinutes, now)`, reading
  `warningMinutes` from `Organization.onCallHandoffWarningMinutes ?? 30` (research.md R7). Returns
  `{ resolution, handoffWarning }` — the client never receives the raw org config value, only the
  already-derived warning.
- `OnCallHandoffSweepService.sweep(now: Date = new Date())`: `@Cron(EVERY_10_MINUTES)`, org-first
  discovery (skipping any org with no `escalationPolicyIds` default configured), per-incident: skip
  if not open, re-resolve, append `oncall.handoff.occurred` via the `appendAckIfAbsent`-style
  re-check-inside-OCC-retry idempotency pattern (research.md R5) if the previously-recorded current
  shift's `endsAt` has passed.

No new Prisma model, no new migration — both persistence surfaces already exist
(`timeline_events`, `organizations.on_call_handoff_warning_minutes`). The new
`escalationPolicyIds` org default lives in the existing per-org integration config storage (the same
place `apiToken`/`webhookSecret` already live), not a new column.

## 5. Manager brief field (`libs/mcp-gateway`)

```ts
// libs/mcp-gateway/src/types.ts — declared LOCALLY, see the layering note below.
export type BriefOnCallRole = 'primary' | 'secondary' | 'other';

// BriefInput (brief.ts) — one new optional field, absent-safe like `orgHistory`
onCallSchedule?: {
  current: { displayName: string; role: BriefOnCallRole }[];
  next: { displayName: string; role: BriefOnCallRole; startsAt: string }[];
  handoffWarning?: { outgoingDisplayName: string; incomingDisplayName: string; minutesUntil: number };
} | null;

// ManagerBriefView (types.ts) — mirrors the input field, wrapped by recordedFact()
onCallSchedule?: Classified<{...same shape...}>;
```

**Layering rule (senior design review, 2026-08-19 — this shape originally said `OnCallRole`, a
`@landfall/oncall` type, and that would have been wrong).** `libs/mcp-gateway/src` imports
**nothing** from `@landfall/*` — verified by grep across the whole directory, and its
`package.json` declares no dependencies at all. Every shape `BriefInput` already consumes
(`OrgMemoryBriefEntry`, `OwnershipView`, `ClaimLike`, `PendingDecisionView`) is declared locally in
`libs/mcp-gateway/src/types.ts`. Importing `OnCallRole` would make this the first `@landfall/*`
import into a deliberately self-contained pure library — the same layering error §1 of this
document (and research.md R2) correctly refuses for `libs/integrations`. Declare the union locally
and convert at the assembly boundary in `incident-reader.ts`, which already imports
`@landfall/oncall` (line 38). This is also why the field is `displayName`-shaped rather than
carrying `OnCallResponder`: the brief has never seen a responder id and must not start.

**Both new keys are absent-when-empty**, via the same conditional-spread idiom `orgHistory` uses at
`brief.ts` line 258 — that is what satisfies FR-010/SC-005, and it is assertable exactly like the
existing `expect(brief).not.toHaveProperty('orgHistory')` at
`apps/core-api/test/integration/mcp-connector.integration-spec.ts` line 570.

Assembled in `incident-reader.ts`'s `managerBrief()` by folding the SAME already-read
`tl.events` array through `projectScheduleResolution` — no second timeline read, no new
`McpGatewayModule -> OnCallModule` edge (research.md R8).

## 6. Room UI shapes (`apps/web`)

Presentational-only; server is the source of truth. `OnCallPanel` renders
`{ current, next, handoffWarning }` sourced from `GET .../oncall/schedule-resolution`, using
`initialsOf()` from `@landfall/edge-consolidation` for display (never a raw PagerDuty id — feature
024's rule, research.md R9). Returns `null` when the org has no PagerDuty schedule data for the
incident (mirrors `StagingPanel`'s `if (!claims.gateEnabled) return null;`).
