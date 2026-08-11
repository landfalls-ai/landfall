# Quickstart: Record Health at Configure Time

## Manual smoke test

1. Configure a `VERIFY_BEFORE_SAVE` provider (e.g. `mock`, with a valid `apiKey`) for a test organization via `POST /o/:slug/integrations/mock/configure`.
2. Immediately call `GET /o/:slug/integrations` and confirm the `mock` entry shows `lastHealthStatus: 'connected'` and `healthFreshness: 'fresh'` — not `'never'`.
3. Configure a provider NOT in `VERIFY_BEFORE_SAVE` (any provider whose adapter isn't in that set — check `apps/core-api/src/integrations/integrations.service.ts`'s `VERIFY_BEFORE_SAVE` constant for the current list) and confirm its `healthFreshness` stays `'never'`.
4. Attempt to configure `mock` with an invalid `apiKey` (verification will fail) and confirm: the request is rejected with the existing `BadRequestException` message, no row appears in `GET /o/:slug/integrations`, and no health record exists for it.
5. Reconfigure the `mock` connection from step 1 with different, still-valid credentials; confirm `lastHealthCheckAt` advances to the new request's time.

## Where the code lives

- `apps/core-api/src/integrations/integrations.service.ts` — `configure()`, the one changed method.
- `apps/core-api/src/integrations/integrations.service.spec.ts` — unit tests for the four acceptance scenarios above.
- `apps/core-api/test/integration/` — the existing integrations Testcontainers suite, extended with the `GET /o/:slug/integrations` freshness assertion.
