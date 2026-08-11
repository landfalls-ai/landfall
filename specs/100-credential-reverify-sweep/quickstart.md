# Quickstart: Scheduled Credential Re-Verification Sweep

## Enabling locally

1. Set `INTEGRATION_HEALTH_SWEEP_ENABLED=true` in your local `.env` (default is `false` — the module is not registered at all when unset/false, so no cron job exists in the process).
2. Ensure Redis is reachable (`REDIS_URL`, already required by other features) — the sweep's cross-replica lock uses the same Redis client shape as `SloBurnRateCache`.
3. `pnpm nx serve core-api`. On the configured interval, the sweep logs a summary line (connections checked / failed / newly-notified) — mirroring `SelfMonReconcileService`'s and `SloEvaluatorService`'s existing logging convention.

## Manual smoke test

1. Configure an integration connection for a test organization (e.g. the `mock` provider with a valid `apiKey`) via the existing Integrations page or `POST /o/:slug/integrations/:id/configure`.
2. Confirm `GET /o/:slug/integrations` shows `lastHealthStatus: 'connected'`.
3. Change the stored credential (directly in the test database, or via a re-`configure` with a value the mock adapter's `verify()` will reject) so the next verification fails.
4. Trigger the sweep (in a dev/test context, either wait for the configured interval or invoke `IntegrationHealthSweepService.sweep()` directly from a REPL/test harness — there is no HTTP endpoint, by design).
5. Confirm `GET /o/:slug/integrations` now shows `lastHealthStatus: 'failed'` and a fresh `lastHealthCheckAt`, with no manual re-check click having occurred.
6. Confirm the organization's owner/admin inbox (or the test mailer capture) received one "an integration went quiet" email.

## Proving single-flight (the integration test's job, not a manual step)

`apps/core-api/test/integration/integration-health-sweep.integration-spec.ts` boots two `core-api` instances against one shared Postgres + Redis (the same `startRealtimeStack()`-style two-instance harness feature 048's streaming-transcription suite already established), fires both instances' sweep simultaneously, and asserts exactly one verification call was issued for a given connection — proving User Story 3's acceptance criterion with real infrastructure, not a mock of the lock.

## Where the code lives

- `apps/core-api/src/integrations/integration-health-sweep.module.ts` — the `DynamicModule.register()` gate.
- `apps/core-api/src/integrations/integration-health-sweep.service.ts` — the `@Cron` tick: acquire lock → enumerate tenants (`landfall_list_configured_integration_tenant_ids()`) → per tenant, per connection, bounded-concurrency + timeout-wrapped `IntegrationsService` health-check call → release lock.
- `apps/core-api/src/integrations/integration-sweep-lock.ts` — the Redis lease.
- `libs/persistence/prisma/migrations/0034_integration_sweep_tenant_discovery/` (number confirmed against `dev` at implementation time) — the new `SECURITY DEFINER` function.
