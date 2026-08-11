# Quickstart: Integration Health Freshness in the UI

## Verify locally

1. `pnpm nx test web` — runs the new `health-badge.test.ts` unit tests alongside the existing
   suite; confirm `apps/web`'s Jest suite is green.
2. Manual smoke test against a local dev stack (`pnpm dev:up && pnpm nx serve core-api` +
   `pnpm nx serve web`, per the repo README):
   - Configure a provider (e.g. the mock adapter) so it has `configured: true`.
     - Before its first health check → the catalog card should show a `never` / "not checked"
       badge (neutral tone), not a blank space.
   - Click "Test connection" / trigger a health check that passes.
     - The catalog card should now show a `fresh` badge with an age like "<1m ago" (success
       tone).
   - To see the `stale` state without waiting 24h: temporarily lower
     `DEFAULT_STALE_AFTER_MS` in `libs/integrations/src/health-freshness.ts` in a local branch
     (do not commit), or seed a fixture/test directly against `healthFreshness()` with an old
     `lastCheckedAt` — the unit tests already cover this without needing a live 24h wait.
   - Force a failing health check (e.g. bad credentials) → the catalog card should show a
     `failing` badge (danger tone), visually distinct from the `stale` badge from the previous
     step.
3. Confirm the `apps/core-api` integration test suite for integrations is untouched and still
   green (`pnpm nx run core-api:test:integration` or the Testcontainers target covering
   `integrations`), since FR-007 requires zero API/schema change — this is a regression check,
   not new coverage.

## Where the code lives

- `apps/web/src/features/integrations/health-badge.ts` — new pure derivation
  (`Provider → HealthBadge`), see `data-model.md`.
- `apps/web/src/features/integrations/health-badge.test.ts` — unit tests for all four states +
  the freshness-window boundary + the future-timestamp (clock skew) edge case.
- `apps/web/src/features/integrations/IntegrationsPanel.tsx` — `CatalogCard`'s health render
  (today at `:48-50`) is replaced with a call into `health-badge.ts` and a `Badge` render using
  the mapped tone + text.

## What did NOT change

- No `apps/core-api` file.
- No Prisma schema, no migration.
- No new npm dependency in `apps/web`'s `package.json`.
- `apps/web/src/api/integrations.ts`'s `Provider` type and `listProviders` call — unchanged
  (the fields this feature reads already existed).
- `ProviderDetail.tsx`'s "Test connection" ephemeral result block — unchanged; it is a
  different concept from this story's persisted-freshness badge (see `research.md` R2).
