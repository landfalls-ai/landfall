# Quickstart: Heartbeat Sweep

**Prerequisite**: sibling story #224 (`specs/066-tenant-heartbeats/`) merged, so the `heartbeats`
table and ping endpoint exist. Until then, this feature's own module (sweep service, event types,
coverage read) can be built and unit-tested against a fixture heartbeat table, but the reactive
recovery hook and the integration suite's full lifecycle cannot run end-to-end.

1. `pnpm nx run persistence:db:generate && pnpm nx run persistence:db:migrate:dev` (after #224's
   migration lands).
2. `pnpm nx serve core-api`.
3. Register a heartbeat with a short interval (e.g., 60s) and grace (e.g., 30s) via #224's
   `POST /o/:slug/heartbeats`.
4. Wait past the interval+grace window without pinging. Within one sweep interval
   (`EVERY_5_MINUTES` in production; a shorter interval is used in the integration test harness —
   see tasks.md), a new incident appears at `GET /o/:slug/incidents` attributed to the heartbeat.
5. `POST /o/:slug/heartbeats/:name/ping` with the org's ingest token. The incident's timeline
   (`GET /o/:slug/incidents/:id`) shows a `heartbeat.silence.recovered` entry; its `status` field
   is unchanged.
6. `GET /o/:slug/heartbeats/coverage` shows `sweepStale: false` and a recent `lastSweepAt`.
7. Manually close the incident through the war room. Let the same heartbeat go silent again (stop
   pinging past interval+grace again) — verify a **second**, distinct incident is opened.
