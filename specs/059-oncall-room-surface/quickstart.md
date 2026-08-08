# Quickstart: On-call room surface — now / next / handoff warning

## Prerequisite

Story #212 (`specs/058-pd-schedules-escalation/`) must be merged so
`PagerDutyIntegrationAdapter.readSchedules()` exists. Until then, exercise
this feature's pure logic (folds, widget composer, brief fields, handoff
decision function) directly against fixture `ScheduleResolution`/
`ScheduleReadResult` objects — no adapter call needed for those tests.

## Exercise the pure fold + widget composer (no server needed)

```ts
import { resolutionFromSchedule } from '@landfall/oncall'; // libs/oncall/src/schedule.ts
import { dueHandoffWarning } from '@landfall/oncall'; // libs/oncall/src/handoff.ts
import { planOnCallWidget } from '@landfall/dashboard-engine'; // widget-plan/oncall-widget.ts

const resolution = resolutionFromSchedule(/* fixture ScheduleReadResult */);
const warning = dueHandoffWarning(resolution, /* now */ '2026-08-08T07:35:00Z', /* windowMinutes */ 30);
const widget = planOnCallWidget(resolution, warning, '2026-08-08T07:35:00Z');
// widget.data.handoffWarning is non-null when the fixture's `current.endsAt`
// is within 30 minutes of the injected `now`.
```

## Exercise end-to-end against a running stack (once #212 has landed)

1. `pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api`
2. Configure a PagerDuty connection for a test org (feature 018/041 wizard),
   or set up LocalStack/fixture config per the existing `libs/integrations`
   test conventions.
3. Open an incident, then:
   ```bash
   curl -X POST http://localhost:3000/o/<slug>/incidents/<id>/oncall/schedule/resolve \
     -H 'Content-Type: application/json' \
     -d '{"scheduleIds": ["PSCHED123"]}'
   ```
4. `GET .../oncall/schedule` should return the same resolution (read-only
   projection).
5. `GET .../oncall/handoff-warning` returns non-null once the resolved
   schedule's current shift is within the org's warning window.
6. In `apps/web`, open the war room for that incident — the `w-oncall`
   widget card should render current/next on-call by name, and the
   handoff-warning banner once within the window.
7. Wait for (or manually trigger, in a test) the `OncallHandoffSweepProvider`
   tick past the shift boundary — confirm exactly one
   `oncall.handoff.occurred` event appears on the timeline
   (`GET .../timeline`), even if you had multiple browser tabs open on the
   room.
8. Generate the manager brief for the incident (existing feature-042
   MCP/brief endpoint) — confirm the current/next on-call names appear as
   recorded facts.

## Run the tests

```bash
pnpm nx test oncall               # libs/oncall unit tests (schedule.spec.ts, handoff.spec.ts)
pnpm nx test dashboard-engine      # oncall-widget composer test
pnpm nx test mcp-gateway           # brief.ts on-call field test
pnpm nx run core-api:test:integration --testPathPattern=oncall  # sweep idempotency + endpoint honesty
```
