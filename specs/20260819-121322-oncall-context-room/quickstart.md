# Quickstart: On-Call Context In The Room

## Prerequisites

- A tenant with the PagerDuty integration configured (`apiToken`) and the `oncall-read` capability
  already working (i.e. `GET /oncalls` already resolves for this org today), **plus the org's new
  default `escalationPolicyIds` set** (FR-012) — without it, every surface below stays empty by
  design (FR-008), since the platform has no per-incident/per-service PagerDuty mapping.
- At least one PagerDuty schedule with rendered coverage in the near future, and (optionally) an
  escalation policy with at least one schedule-backed level, to exercise the handoff-warning path.
- An open incident.

## Verify the adapter reads (unit/contract level, no live PagerDuty call)

```bash
pnpm nx test integrations --testPathPattern=pagerduty
```

Confirms `readSchedules`/`readEscalationPolicy` against fake fixtures: happy path, no-coverage,
HTTP error, missing-token-never-calls.

## Verify the pure projections

```bash
pnpm nx test oncall
```

Confirms `projectScheduleResolution`, `dueHandoffWarning`, `handoffIdempotencyKey`, and the two new
event builders — all pure, no fixtures beyond plain arrays/objects.

## Exercise the room read path (manual, against a real dev PagerDuty-configured org)

Reachability was closed as option (A) in plan.md's CLOSED DECISION (senior design review,
2026-08-19): with the org's `escalationPolicyIds` default set (see Prerequisites), step 1 below runs
automatically on room load — the manual `POST` shown is only for isolating/debugging the resolution
step itself, not a required precondition for the feature to work end to end.

1. Open the incident's war room — `OnCallPanel` triggers `OnCallService.resolveSchedule` on load
   using the org's default `escalationPolicyIds`. To exercise the same step in isolation:
   `POST /o/:slug/incidents/:incidentId/oncall/schedule-resolution` (body optional — omitted, it
   falls back to the org default) — confirm a `ScheduleResolution` with `current`/`next` matching
   what PagerDuty's UI shows for that schedule right now.
2. `GET /o/:slug/incidents/:incidentId/oncall/schedule-resolution` — confirm the same resolution is
   readable back (pure fold of the appended event).
3. Open the incident's war room in `apps/web` — confirm the on-call panel renders current/next with
   real display names/initials, and (if a shift boundary falls inside the org's
   `onCallHandoffWarningMinutes` window, default 30) the "hands off in NN minutes" warning.
4. Advance past a shift boundary while the incident stays open (or shorten the org's window to force
   it) and wait for the next `OnCallHandoffSweepService` tick (every 10 minutes) — confirm exactly one
   `oncall.handoff.occurred` event appears on the incident timeline, and the room shows it.

## Exercise the manager brief

```bash
curl .../o/:slug/incidents/:incidentId/manager-brief
```

Confirm the response includes an `onCallSchedule` key with `confidence: 'established'` when a
schedule resolution exists for the incident, and NO `onCallSchedule` key at all (byte-identical to
pre-feature output) when it does not — assert this in
`apps/core-api/test/integration/mcp-connector.integration-spec.ts`, mirroring the existing
`expect(brief).not.toHaveProperty('orgHistory')` assertion for the absent case.

## Full regression sweep before PR

```bash
pnpm nx run-many -t typecheck
pnpm nx run-many -t test --projects=integrations,oncall,mcp-gateway,core-api,web
```

Note the per-project spec-file conventions (verified, senior design review 2026-08-19) — they are
not uniform, and a file in the wrong shape simply never runs:

| Project | Location | Suffix |
|---|---|---|
| `libs/integrations` | `test/` | `*.spec.ts` **or** `*-spec.ts` (so `*.contract-spec.ts` is picked up) |
| `libs/oncall` | `test/` | `*.spec.ts` only (`<module>.spec.ts` for folds, `<family>-events.spec.ts` for builders) |
| `libs/mcp-gateway` | `test/` | `*.spec.ts` |
| `apps/core-api` | beside the source | `*.spec.ts`; integration specs under `test/integration/` |
| `apps/web` | **beside the source — there is no `test/` directory** | `*.test.ts` / `*.test.tsx` |
