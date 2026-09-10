# Quickstart: Maintenance / Suppression Windows

## Prerequisites

- `pnpm install`, `pnpm dev:up` (Postgres/Redis/NATS/OpenFGA running locally).
- `pnpm nx run persistence:db:generate` after the new migration lands.
- `pnpm nx serve core-api`.
- An organization where you're an admin, and its trigger ingest token (`POST
  /o/:slug/triggers/ingest-token` if you don't have one — see `triggers.controller.ts`) or any
  other automated-trigger credential (Datadog/CloudWatch/etc.) already configured.

## 1. Create a recurring window (admin)

```bash
curl -s -X POST "http://localhost:3000/o/<slug>/maintenance-windows" \
  -H "Content-Type: application/json" \
  --cookie "<your session cookie>" \
  -d '{
    "name": "Nightly staging deploy",
    "scopeServiceId": "staging-api",
    "recurrenceKind": "recurring",
    "recurringDaysOfWeekUtc": [0,1,2,3,4,5,6],
    "recurringStartMinuteUtc": 120,
    "recurringDurationMinutes": 60
  }' | jq
```

Expect `201` with the created window, `active: true`/`false` depending on the current UTC time
relative to 02:00–03:00.

## 2. Confirm it's listed and, if active, shows in the summary

```bash
curl -s "http://localhost:3000/o/<slug>/maintenance-windows" --cookie "<...>" | jq
curl -s "http://localhost:3000/o/<slug>/maintenance-windows/active" --cookie "<...>" | jq
```

## 3. Send a matching automated trigger during the window

Using the manual ingest-token path against a payload whose resolved entity is `staging-api`
(adjust to whichever provider payload you have configured — Datadog/CloudWatch/generic webhook
all resolve an entity the same scope filter matches):

```bash
curl -s -X POST "http://localhost:3000/triggers" \
  -H "Authorization: Bearer <ingest token>" \
  -H "Content-Type: application/json" \
  -d '{ "source": "datadog", "title": "staging-api high latency", ... }' | jq
```

**Expected, only while the window is active and scope matches**: `outcome: "suppressed"`, no
`incidentId`, and (nit fix: `GET /o/:slug/audit` returns `{items, nextCursor}`, not a bare array —
`.items[]`, not `.[]`):

```bash
curl -s "http://localhost:3000/o/<slug>/maintenance-windows/suppressed" --cookie "<admin session cookie>" | jq
curl -s "http://localhost:3000/o/<slug>/audit?actorType=system" --cookie "<...>" | jq \
  '.items[] | select(.action == "trigger.suppressed")'
```

Both should show the delivery. `GET /maintenance-windows/suppressed` is admin-gated (S3 — matches
FR-007/SC-003's own wording), so use an admin's session cookie there. Send the same payload again
with a `scopeServiceId` that does NOT match (or outside the window's active hours) and confirm an
ordinary incident opens instead (`outcome: "opened"`).

## 4. Confirm a human trigger is never suppressed

**Nit fix**: an earlier draft of this step curled `POST /o/:slug/incidents` — that route
(`IncidentsController.create`) never touches `TriggersService` at all (research.md R2b), so it
"passes" trivially without exercising anything this feature added. The route that actually
exercises the `suppressible: false` gate is the manual trigger endpoint, `ingestManual`'s own:

```bash
curl -s -X POST "http://localhost:3000/o/<slug>/triggers" \
  -H "Content-Type: application/json" \
  --cookie "<your session cookie>" \
  -d '{ "title": "staging-api high latency", "entityHint": "staging-api" }' | jq
```

Expect a normal `201` (`outcome: "opened"`) regardless of any active window scoped to
`staging-api` or to any source — `ingestManual` passes `suppressible: false` explicitly (M1 fix;
never inferred from `ingestPath`).

## 4b. Confirm a human declaring a vendor-status match is never suppressed (M1 regression)

With a vendor-status match in `notified` state (US5 of `specs/20260825-vendor-status-watch`) and
an active window scoped to match its resolved entity:

```bash
curl -s -X POST "http://localhost:3000/o/<slug>/vendor-status/matches/<matchId>/declare" \
  --cookie "<your session cookie>" | jq
```

Expect a normal `201`-shaped `{outcome: "opened", incidentId: "...", ...}` response and the match's
`outcome` updated to `incident-opened` — never `outcome: "suppressed"`, and never a permanently
undeclarable match on a later retry. This is the exact M1 regression the senior design review
flagged: `declare()` calls the SAME `TriggersService.ingestVendorStatus` the automated poller
calls, but with `humanInitiated: true`.

## 5. Edit and delete

```bash
curl -s -X PATCH "http://localhost:3000/o/<slug>/maintenance-windows/<id>" \
  --cookie "<...>" -d '{"enabled": false}' -H "Content-Type: application/json" | jq
curl -s -X DELETE "http://localhost:3000/o/<slug>/maintenance-windows/<id>" --cookie "<...>" -i
```

Confirm `/maintenance-windows/suppressed` still shows the earlier suppression record after the
window is deleted (its `windowId` becomes `null`, `matchedWindowIds` still names it).

## 6. UI

- Visit the org dashboard's **Incidents tab** (`/o/<slug>?tab=incidents`) during an active window
  — a suppression banner should appear directly above the incident list, naming the window and its
  scope, and disappear within ~30s of the window ending (S4/S5 fix: it polls, no manual refresh
  needed — it is NOT on the Overview tab, which is where an earlier draft of this quickstart/plan
  would have had you look).
- Visit **Settings → Maintenance windows** (`/o/<slug>?tab=settings&section=maintenance-windows`)
  — S2 fix: this is a section of the existing settings tab (the same mechanism Governance/Security/
  Billing already use), not a separate page — to create/edit/delete windows from the UI instead of
  `curl`, and to review suppression history (admin-only, S3).

## Automated test entry points (for `/speckit-tasks` to enumerate)

- `apps/core-api/src/maintenance-windows/window-schedule.spec.ts` — pure evaluator unit tests
  (one-off, recurring same-day, recurring crossing UTC midnight, disabled window, AND scope
  matching).
- `apps/core-api/src/maintenance-windows/maintenance-windows.service.spec.ts` — CRUD validation
  (FR-003/FR-011 rejection cases against the corrected S1 zod contract), audit calls,
  `isSuppressed`/`recordSuppressed`.
- `apps/core-api/src/maintenance-windows/maintenance-windows.controller.spec.ts` — guard
  enforcement (non-admin refused on write routes AND on `/suppressed`, S3; a member allowed on the
  window list and `/active`).
- **M1 regression** — `apps/core-api/src/vendor-status/vendor-status.service.spec.ts` (extended):
  `declare()` during an active, scope-matching window still opens/attaches an incident; its
  `humanInitiated: true` call into `ingestVendorStatus` is asserted directly.
  `vendor-status-poll.job.spec.ts` (extended): the poller's own calls pass `humanInitiated: false`
  and ARE suppressed when scope matches.
- **M2 regression** — one test added per fixed call site: `triggers.service.alertmanager.spec.ts`
  (or the existing alertmanager spec, extended), `github.service.spec.ts`,
  `pagerduty.service.spec.ts`, `opsgenie-webhook.controller.spec.ts` — each stubs/mocks the
  underlying `TriggersService` ingest call to return a `'suppressed'` `TriggerResult` and asserts
  the caller's own response shape (`status`/`outcome`) reads `'suppressed'`, not
  `'created'`/`'opened'`, with no audit-as-created row and no empty `incidentId` read as success.
- **M3 regression** — `apps/core-api/src/selfmon/selfmon.service.spec.ts` (extended): a
  `createIncident` call during an active, scope-matching window (`source: 'cloudwatch'`,
  `entityId: 'landfall-<environment>'`) is suppressed (no incident row, a `SuppressedTrigger` +
  `trigger.suppressed` audit row instead); `append_raise`/`append_recover`/`circuit_breaker` are
  unaffected by the same active window.
- `apps/core-api/src/triggers/triggers.service.suppression.spec.ts` (or added to the existing
  dedup spec file) — `ingest()`'s new guard: suppressed when matched and `suppressible: true`, not
  suppressed when `suppressible: false` (M1 — never keyed on `ingestPath`), not suppressed when no
  `MaintenanceWindowsService` is wired (fail-open), not suppressed for an attach/repeat/recovery on
  an already-open incident.
- Testcontainers integration test (new, `apps/core-api/test/integration/maintenance-windows.integration-spec.ts`):
  create a window via the real HTTP API, POST a matching automated trigger, assert no incident row
  exists and a `SuppressedTrigger` + audit row do; POST a non-matching trigger and assert an
  ordinary incident opens; POST via `ingestManual` (`POST /o/:slug/triggers`) during the same
  active window and assert it opens regardless.
