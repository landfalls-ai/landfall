# Quickstart: Heartbeat Sweep

**Prerequisite**: sibling story `specs/066-tenant-heartbeats/` merged (or landed on the same branch,
`199-tenant-heartbeats`), so the `heartbeats` table and ping endpoint exist.

1. `pnpm nx run persistence:db:generate && pnpm nx run persistence:db:migrate:dev` (after both
   `0064_heartbeats` and `0065_heartbeat_sweep_tenant_discovery` land).
2. `BACKGROUND_ROLES=sweeps pnpm nx serve core-api` (or run `pnpm nx serve background-worker` if
   testing the real per-process split — `heartbeat-sweep` only fires where `sweeps` is an owned
   role, per research.md R4).
3. In a second terminal, `pnpm nx serve core-api` with `BACKGROUND_ROLES=none` to serve the
   tenant-facing routes (mirrors the real deployment split).
4. Register a heartbeat with a short interval (e.g., 60s) and grace (e.g., 30s) via #224's
   `POST /o/:slug/heartbeats`.
5. Wait past the interval+grace window without pinging. Within one sweep interval (5 minutes in
   production; trigger it immediately in a test via `ScheduledJobRegistry.fireNow('heartbeat-sweep')`
   rather than waiting), a new incident appears at `GET /o/:slug/incidents`, `externalRef.system ===
   'heartbeat'` on its `incident.triggered` entry.
6. `POST /o/:slug/heartbeats/:name/ping` with the org's ingest token. The incident's timeline
   (`GET /o/:slug/incidents/:id`) shows a `trigger.recovered` entry; its `status` field is
   unchanged.
7. `GET /o/:slug/heartbeat-sweep/coverage` (its own top-level path segment — sibling story #224's
   `GET /o/:slug/heartbeats/:name` route otherwise collides with a `coverage` suffix nested under
   `heartbeats`, research.md R6/S1) shows `sweepStale: false` and a recent `lastSweepAt` (read
   from the shared `KV_STORE` stamp, not from `GET /health/jobs`).
8. Manually close the incident through the war room. Let the same heartbeat go silent again (stop
   pinging past interval+grace again) — verify a **second**, distinct incident is opened. This is
   NOT primarily because the `externalRef.deliveryId` anchor changed (it does change — the
   heartbeat's `lastSeenAt` moved when it recovered in step 6 — but a changed deliveryId alone
   would only make this fresh silence a non-replay against the SAME incident if that incident were
   still open). The real reason: `decideForExternalRef`'s lookup excludes any incident whose status
   is resolved/archived, so once the incident from step 8's manual close is in an ended status,
   there is no "existing open incident" for this `externalRef.id` to attach to at all — `!decision.
   existingIncidentId` is true, and `kind === 'trigger'` opens a genuinely new incident (FR-007).

## Run the suites

```bash
pnpm nx run core-api:test -- heartbeat-sweep
pnpm dev:up
pnpm nx run core-api:test:integration -- heartbeat-sweep
```

Unit: `isHeartbeatSilent` (research.md R1a) exhaustively; the `NormalizedTrigger`/`externalRef`
builder produces the exact stable-anchor `deliveryId` shape (research.md R2/R3); a sweep pass that
throws partway through does not update the `KV_STORE` stamp (FR-010, against a mocked Prisma
client).

Integration: the full lifecycle in contracts/heartbeat-sweep.md's "Shared invariant test" section,
against real Postgres + Redis (`KV_STORE`, `DISTRIBUTED_LOCK`) — this is where the value is, since
this feature's own new code is thin and the composition with `TriggersService`'s existing
dedup/recovery pipeline is what needs proving.

## What "done" looks like

- [x] Unit suite green.
- [x] Integration suite green, covering all 7 scenarios in contracts/heartbeat-sweep.md.
- [x] Migration `0065_heartbeat_sweep_tenant_discovery` applies cleanly on top of `0064_heartbeats`.
- [x] `apps/core-api/src/jobs/no-cron-outside-registry.spec.ts` is left UNCHANGED (research.md R4's
      S3 correction: its hardcoded `JOB_CLASSES` list is already missing `VendorStatusPollJob`, a
      pre-existing gap this feature does not fix; adding `HeartbeatSweepJob` there half-heartedly
      would be worse than leaving it, since the test's own list-based assertion does not fail either
      way). The source-scan half of that same spec (no bare `@Cron`/`@Interval` outside `src/jobs/`)
      DOES apply and must stay green.
- [x] `apps/core-api/src/triggers/resolve.ts` has a `heartbeat` arm (M1) and a dedicated unit test
      proving a heartbeat-silence trigger's `severityBasis` never contains `cloudwatch`.
- [x] `libs/contracts/test/incident-category.spec.ts` and
      `libs/contracts/test/trigger-events.spec.ts` (M2) both pass with `'heartbeat'` added to
      `INTERNAL_TRIGGER_SOURCES` and `EXPECTED['heartbeat'] === null` — run individually and confirm.
- [x] `triggers.service.dedup.spec.ts`/`triggers.service.vendor-status.spec.ts` (the existing
      regression suites this feature's own dedup/recovery behavior rides on) are unaffected — run
      them and confirm no diff was needed.
- [x] Zero new timeline event types were added (confirm against data-model.md — this feature reuses
      `incident.triggered`/`trigger.repeated`/`trigger.recovered` verbatim).
