# Quickstart: PD incident create/ack/resolve from the room (approval-gated)

## Exercise the adapter directly (no server needed)

```ts
import { PagerDutyWriteAdapter } from '../pagerduty-write-adapter'; // apps/core-api/src/remediation/

const adapter = new PagerDutyWriteAdapter(/* fake PdClientFactory injected */);
adapter.supports('pagerduty.incident.create'); // true, regardless of credential state
await adapter.execute(
  { actionType: 'pagerduty.incident.create', params: { title: 'API 5xx spike', serviceRef: 'PSERVICE1' }, description: '...' },
  { tenantId: 't1', incidentId: 'inc1', executor: 'user@example.com' },
);
// { ok: false, error: 'pagerduty write credential not configured' } when writeApiToken is absent for t1
```

## Exercise end-to-end against a running stack

1. `pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api`
2. Configure the existing PagerDuty provider for a test org, including the
   new `writeApiToken` field (feature 018/041 wizard).
3. Open an incident (or one already linked via a PD trigger — story #206).
4. Propose a create action via the existing `/remediation` propose endpoint:
   ```bash
   curl -X POST http://localhost:3000/o/<slug>/incidents/<id>/remediation/propose \
     -H 'Content-Type: application/json' \
     -d '{"actionType":"pagerduty.incident.create","params":{"title":"Test","serviceRef":"PSERVICE1"},"description":"test create"}'
   ```
5. Approve it via the existing approve endpoint (as a different, human
   session — approver-not-human is rejected by the existing guard).
6. Execute it via the existing execute endpoint — confirm the timeline shows
   `remediation.proposed` → `remediation.approved` → `remediation.executing`
   → `remediation.executed` (or `.failed`) plus, on success,
   `pagerduty.incident.linked`.
7. Propose an `acknowledge` for the same incident — confirm it targets the
   now-linked PD incident id automatically found from the timeline.
8. Remove the org's `writeApiToken` and repeat step 4-6 — confirm the
   execute outcome is an honest `not-configured` failure, never a use of
   the read-only `apiToken`.

## Run the tests

```bash
pnpm nx test integrations   # libs/integrations write-method unit tests
pnpm nx test core-api       # PagerDutyWriteAdapter unit tests
pnpm nx run core-api:test:integration --testPathPattern=remediation  # full propose→approve→execute flow
```
