# Quickstart: Manual Declare Appends `incident.opened`

Manual verification steps once T-tasks are implemented. No new env vars, no new service to start —
this is a behavior change inside `apps/core-api`'s existing incident-creation path.

## Prerequisites

Standard local dev setup (see repo root `README.md`): `pnpm install && pnpm dev:up && pnpm nx run
persistence:db:generate && pnpm nx serve core-api`.

## 1. Verify the manual-declare path now opens with a real event

```bash
# Sign in / obtain a session cookie for an org member first (existing onboarding flow),
# then, scoped to that org's slug:
curl -s -X POST http://localhost:3000/o/<slug>/incidents \
  -H "Cookie: <session cookie>" | jq '{id, status, severity, number}'
```

**Before this change**: `status: null`.
**After this change**: `status: "open"` (`severity` stays `null` — correct, untriaged).

Then read the timeline directly to confirm the event landed at seq 0:

```bash
curl -s http://localhost:3000/o/<slug>/incidents/<id>/state \
  -H "Cookie: <session cookie>" | jq '.events[0] // .timeline[0]'
```

Expect `{ "type": "incident.opened", "seq": 0, ... }` (exact response shape per the existing state
endpoint — adjust the `jq` path to match).

## 2. Verify via the UI

1. Sign into an org, land on the org dashboard.
2. Click "+ Declare incident".
3. Confirm you land in the war room as before (no visible UX change).
4. Navigate back to the org dashboard — the new incident's tile should be eligible to show a
   status-derived affordance (if the dashboard renders one) rather than being treated as
   status-less.

## 3. Verify the org-metrics rollup picks it up (SC-003)

```bash
curl -s http://localhost:3000/o/<slug>/metrics \
  -H "Cookie: <session cookie>" | jq '.byStatus'
```

The just-declared incident's status (`open`) should be reflected in the count — declare one,
diff the `byStatus.open` count before/after.

## 4. Verify the other four `create()` callers are untouched (regression)

- Trigger path: run the existing trigger-ingest flow (e.g. an Opsgenie/PagerDuty webhook fixture
  per `apps/core-api/src/triggers/*.spec.ts`) and confirm `incident.triggered` is still the event
  at seq 0 — unchanged.
- Self-monitoring path: trigger (or simulate) a CloudWatch alarm on Landfall's own infrastructure
  and confirm `SelfmonService`'s own first append still succeeds at seq 0.
- First-run demo path: sign into a brand-new org (first-run demo seeding, `DemoSeedService`) and
  confirm the seeded incident still seeds successfully (no 409), with `demo.marked` still the
  event immediately following creation.
- Bulk demo-incident seeder: with `SEED_DEMO_INCIDENTS` enabled, exercise
  `IncidentsService.seedDemoIncidents()` (via the onboarding flow that calls it) and confirm every
  seeded demo incident still has its own full scripted story (title, severity, status
  transitions) — this is the path a naive `source`-keyed gate would have silently broken (see
  spec.md's Revision Note / research.md R5).

## 5. Automated tests

```bash
pnpm nx test core-api --testPathPattern=incidents
pnpm nx run-many -t test:integration --projects=core-api   # or the scoped equivalent per README.md
pnpm nx test org-metrics
```

All of the above MUST pass, including the new assertions this feature adds (FR-008, SC-003) and
every pre-existing trigger/demo test unmodified (SC-004).
