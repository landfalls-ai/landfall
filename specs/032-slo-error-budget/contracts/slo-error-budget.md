# Contracts: SLO & Error-Budget Engine (Slice A + B)

## REST — `apps/core-api` `SloModule`, mounted under `/o/:slug/slo`

All endpoints require `SessionAuthGuard` + `PoliciesGuard` (mirrors every other `/o/:slug/...`
surface); mutating endpoints require `RequirePermission('admin', { objectType: 'organization', param: 'slug' })`
(same admin gate as `guest-join.controller.ts`) since defining what counts as a service's SLO is an
admin-level decision. Reads require only org membership.

### `POST /o/:slug/slo` (admin)

Create an SLO Definition.

Request body:
```jsonc
{
  "name": "checkout-availability",
  "source": "cloudwatch",           // must be a source PluginRegistry.list() reports as connected
  "operation": "getMetricStatistics",
  "params": { /* provider-shaped, per that operation's OperationDescriptor hints */ },
  "totalCountPath": "Datapoints[].SampleCount",
  "badCountPath": "Datapoints[].Errors",
  "objectiveBps": 9990,             // 99.90%
  "windowDays": 30
}
```

Response `201`: the created `SloDefinition` (id, tenantId omitted from the body — implicit from
`:slug`, per the platform's "never expose the raw tenant id" posture — same pattern as other
org-scoped resources).

Errors: `400` invalid body (zod-validated via `ZodValidationPipe`, mirrors every other controller);
`403` non-admin; `404` unknown `source` (validated against the live `PluginRegistry.list()` at
create time — fail fast rather than accepting an SLO that can never evaluate).

### `GET /o/:slug/slo` (member)

List SLO Definitions for the org. Tenant-scoped via `withTenant` — never returns another org's rows
(SC-002).

### `GET /o/:slug/slo/:id` (member)

Read one SLO Definition.

### `GET /o/:slug/slo/:id/burn-rate` (member)

Return the latest cached `BurnRateResult` for that SLO (see data-model.md). If the evaluator has not
yet run for this SLO (just created, before the first tick), returns `404 Not Found` (same
not-yet-available convention used elsewhere in this controller) — the widget treats this the same as
its "not yet evaluated" empty state, distinct from `stale` (which means it WAS evaluated but the
signal read failed this tick).

Response `200`:
```jsonc
{
  "sloId": "...",
  "evaluatedAt": "2026-07-27T10:00:00.000Z",
  "remainingBudgetFraction": 0.42,
  "burnMultiple": 1.1,
  "projectedBreachMs": null,
  "stale": false,
  "windows": [
    { "window": { "label": "fast", "longMs": 3600000, "shortMs": 300000 }, "burnMultiple": 1.3, "indeterminate": false },
    { "window": { "label": "slow", "longMs": 21600000, "shortMs": 1800000 }, "burnMultiple": 1.05, "indeterminate": false }
  ],
  "provenance": [{ "source": "cloudwatch", "operation": "getMetricStatistics", "fetchedAt": "2026-07-27T09:59:50.000Z" }]
}
```

### `DELETE /o/:slug/slo/:id` (admin)

Delete an SLO Definition. The evaluator stops evaluating it on its next tick (no orphaned cache entry
survives past the next tick — implementation detail, not a hard real-time guarantee).

## Widget data contract — `w-error-budget`

Not a new `WidgetType` (see data-model.md) — rendered as up to three `stat` widgets per SLO shown:

| Stat | `value` | `unit` | `trend` |
|---|---|---|---|
| Remaining budget | `remainingBudgetFraction * 100` | `%` | `down` if decreasing vs. prior render, else `flat` |
| Burn multiple | `burnMultiple` | `x` | `up` if `> 1`, else `flat` |
| Time to breach | `projectedBreachMs` converted to a display unit (hours/days) | — | — (omitted/`—` when `projectedBreachMs` is `null`) |

When `stale: true`, the widget host renders the last-known values (per the platform's existing
graceful-degradation convention) with a visible "stale" badge — this is a display-layer concern, not
a new contract field (the contract's `stat.trend`/`value` are unchanged; staleness is surfaced by the
widget-plan layer choosing to keep showing the last successful `BurnRateResult` and annotating it,
consistent with how other live widgets already handle a degraded read per feature 002/005's FR-010
pattern).

## Non-goals (explicitly NOT part of this contract)

- No endpoint opens/closes/re-severities an incident (Slice C).
- No endpoint triggers paging or comms (Slice C).
- No SLO management UI contract (Slice D) — the endpoints above are consumed directly (e.g. via
  `curl`/a test) until a UI slice lands, exactly as 018's provider config API preceded its wizard UI.
