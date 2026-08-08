# Quickstart: PD adapter — read schedules + escalation policies

This feature has no UI, no route, and no environment/credential setup of its own — it is a pure
library extension exercised entirely by unit tests. There is nothing to run against a live
PagerDuty account or LocalStack.

## Run the new tests

```bash
pnpm nx test integrations
```

or, scoped to just the new files once they exist:

```bash
pnpm nx test integrations --testPathPattern='pagerduty-(schedules|escalation-policy)'
```

## Exercise the adapter directly (e.g. in a Node REPL / scratch script)

```ts
import { PagerDutyIntegrationAdapter } from '@landfall/integrations';

// Inject a fake client — no real pagerduty.com call, same as the contract-spec tests.
const fakeClient = {
  async get(resource: string, params?: { data?: Record<string, unknown> }) {
    if (resource.startsWith('/schedules/')) {
      return {
        ok: true,
        data: {
          schedule: {
            final_schedule: {
              rendered_schedule_entries: [
                { start: '2026-08-08T00:00:00Z', end: '2026-08-08T08:00:00Z', user: { id: 'PUSER1', summary: 'Dana Ops', email: 'dana@acme.example' } },
                { start: '2026-08-08T08:00:00Z', end: '2026-08-08T16:00:00Z', user: { id: 'PUSER2', summary: 'Ravi On', email: 'ravi@acme.example' } },
              ],
            },
          },
        },
      };
    }
    if (resource.startsWith('/escalation_policies/')) {
      return {
        ok: true,
        data: {
          escalation_policy: {
            escalation_rules: [
              { targets: [{ id: 'PUSER1', type: 'user_reference', summary: 'Dana Ops' }] },
              { targets: [{ id: 'PSCHED1', type: 'schedule_reference', summary: 'Primary Rotation' }] },
            ],
          },
        },
      };
    }
    throw new Error(`unexpected resource ${resource}`);
  },
};

const adapter = new PagerDutyIntegrationAdapter(() => fakeClient);

const schedules = await adapter.readSchedules(
  { apiToken: 'tok' },
  { scheduleIds: ['PSCHED1'], sinceIso: '2026-08-08T00:00:00Z', untilIso: '2026-08-08T23:59:59Z' },
  { tenantId: 't', nowMs: new Date('2026-08-08T02:00:00Z').getTime() },
);
console.log(schedules.schedules[0].current); // Dana Ops, 00:00–08:00
console.log(schedules.schedules[0].next);    // Ravi On, 08:00–16:00

const policy = await adapter.readEscalationPolicy(
  { apiToken: 'tok' },
  { policyId: 'PABC123' },
  { tenantId: 't', nowMs: new Date('2026-08-08T02:00:00Z').getTime() },
);
console.log(policy.levels); // level 1: Dana Ops (user_reference); level 2: whoever readSchedules resolves as current for PSCHED1
```

## Verify the escalation-chain handoff (SC-004)

```ts
import { buildEscalationChain } from '@landfall/oncall';

const chain = buildEscalationChain({ policyRef: policy.policyRef, policyLevels: policy.levels });
console.assert(chain.source === 'pagerduty-policy');
console.assert(chain.levels.length === policy.levels.length);
```

## Regression check (SC-005)

```bash
pnpm nx test integrations --testPathPattern='pagerduty-oncall.contract-spec'
```

Must pass unmodified — this feature must not touch `readOnCall`'s behavior or its existing test.
