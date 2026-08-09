# Quickstart: Telemetry Integration Readable-Source Honesty

## Prerequisites

- `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate` (standard repo setup, see root `README.md`).
- An organization with admin access (existing integrations flow, feature 018/041/046).

## Manual verification

1. `pnpm nx serve core-api` and `pnpm nx serve web` (or hit the API directly with `curl`).
2. As an org admin, configure Coralogix with a real (or LocalStack-mocked) API key + region domain
   via the existing integrations wizard, and let it verify successfully.
3. `GET /o/<slug>/integrations?capability=telemetry` (or view the Integrations page in the web
   app). Confirm the Coralogix entry now carries `"readable": false` and a `readableReason`
   string, and that the web page renders a status distinguishable from "Configured" alone (see
   `contracts/integrations-listing.md` for the exact shape).
4. Configure Datadog (or use an already-configured CloudWatch/AWS connection) and confirm its
   entry carries `"readable": true` with no caveat, and its badge is unchanged from before this
   feature.
5. Configure a non-telemetry provider (e.g. Slack) and confirm its entry has no `readable` key at
   all.
6. Break Coralogix's health check (e.g. temporarily invalidate the stored key) and confirm the
   listing now shows `lastHealthStatus: "failed"` **and** `readable: false` simultaneously,
   distinct from one another (FR-012).
7. Confirm the diagnosis agent's capability list is unaffected: hit whatever existing
   `configuredSources()`-backed path/test currently proves Coralogix is never offered as a
   queryable source, and confirm it still isn't (SC-005) — this should require no code change to
   pass.

## Automated verification

- `pnpm nx test integrations` (or the relevant unit test target) — new cases in
  `integrations.service.spec.ts` covering Coralogix (`readable: false`) vs. Datadog
  (`readable: true`) vs. Slack (no `readable` key).
- `pnpm nx test core-api` — the new structural regression test,
  `apps/core-api/src/integrations/telemetry-readable.spec.ts`, asserting
  `{providers advertising 'telemetry'} ⊆ {sources with a working plugin}` from the real,
  production-composed registry. Confirm this test fails if the fix from User Story 1 is reverted
  (it should — that's what proves it actually detects the class of defect Coralogix is an
  instance of), and passes once the fix lands.
- Existing regression suites that must continue passing **unmodified**: the feature-046 agent
  capability-list tests (`apps/core-api/src/signals/*.spec.ts`,
  `sc010-no-bespoke-wiring.spec.ts`, `no-env-credentials.spec.ts`) and the feature-041
  Postgres-only `listProviders()` behavior (no new I/O added to that path).

## What "done" looks like

- Coralogix (or any future telemetry-capable provider shipped without a plugin) is never shown as
  plainly "connected" — it's shown as connected-but-not-readable, with a reason.
- A provider with a working plugin is shown exactly as before this feature — no new caveat, no
  behavior change.
- The standing structural test would have caught this story's own defect had it existed before
  Coralogix shipped, and will catch the next one.
