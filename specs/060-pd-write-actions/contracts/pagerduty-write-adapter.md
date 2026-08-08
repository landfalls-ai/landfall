# Contract: `PagerDutyWriteAdapter` (WriteAdapter)

Registered in `RemediationService`'s existing `adapters` list (mirrors
`AwsRemediationAdapter`'s registration). Reached ONLY through the existing
`/remediation` propose→approve→execute routes and the existing
`canExecute()` guard — this adapter is never invoked directly.

## `supports(actionType): boolean`

Returns `true` for exactly `pagerduty.incident.create`,
`pagerduty.incident.acknowledge`, `pagerduty.incident.resolve`. Returns
`true` regardless of whether `writeApiToken` is configured — credential
absence is an `execute()`-time honest failure (FR-005), not a "no adapter"
guard rejection, so a tenant sees "PagerDuty write not configured" rather
than the generic "no adapter registered for this action type".

## `execute(action, ctx): Promise<AdapterResult>`

| actionType | Behavior |
|---|---|
| `pagerduty.incident.create` | Reads `writeApiToken` for `ctx.tenantId`; if absent → honest `not-configured` failure. Otherwise calls the PD incident-creation API with `params.title`/`params.serviceRef`(/`params.urgency`). On success, appends `pagerduty.incident.linked{incidentId: ctx.incidentId, pdIncidentId}` to the timeline (OCC-retry, mirrors every other `oncall.*`/`remediation.*` append in this codebase) and returns `AdapterResult{ok:true, output: pdIncidentId}`. On PagerDuty-side failure, returns an honest `AdapterResult{ok:false, error: <detail>}` — no incident-link event is appended. |
| `pagerduty.incident.acknowledge` | Validates `params.pdIncidentId` matches the incident's currently-linked PD incident (re-read from the timeline at execute time, not trusted from the proposal alone — defense in depth); mismatch → honest failure, never silently acks the wrong PD incident. Calls PD's acknowledge API. Success/failure map directly to `AdapterResult`. |
| `pagerduty.incident.resolve` | Same validation + call shape as acknowledge, targeting PD's resolve API. |

## Propose-time validation (in `RemediationService`, not the adapter)

Before accepting an `pagerduty.incident.acknowledge`/`.resolve` proposal
(i.e., before appending `remediation.proposed`), `RemediationService` reads
the incident's linked PD incident id from the timeline (R3). If none
exists, the propose call is rejected (spec FR-006) — the proposal is never
created, so there is nothing pending to later fail confusingly at execute
time. A `create` proposal has no such precondition.

## Guarantees

- Never reads `apiToken` (the read-only credential) for any write call
  (spec FR-004 — structurally testable: `PagerDutyWriteAdapter`'s source
  references only `writeApiToken`).
- Every write outcome — success or honest failure — is the `AdapterResult`
  the existing `remediation.executed`/`remediation.failed` event builders
  already persist verbatim; this adapter introduces no separate audit path.
- `create`'s PD-incident-link side effect is idempotent in effect: if the
  same approved proposal's execute is somehow invoked twice (guarded against
  by `canExecute()`'s `already-executed` check, so this is defense in depth,
  not the primary guarantee), the second call would fail
  `canExecute()` before ever reaching the adapter.
