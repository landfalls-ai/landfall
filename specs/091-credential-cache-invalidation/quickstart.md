# Quickstart: Invalidate the resolved-credential cache on save and on remove

## What changed

`IntegrationsService.configure()` and `.removeConnection()` now call a new
`TenantCredentialResolver.invalidate(tenantId, integrationId)` method immediately after their
underlying `store.save()`/`store.remove()` succeed. All three of the resolver's in-process caches
(`cache`, `sourceCache`, `connectionsCache`) are cleared for that `(tenantId, integrationId)` in one
pass, wired without a module import cycle via a new small `@Global()` module.

## Manual verification (against a local `dev:up` stack)

1. `pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api`
2. Sign in as an org admin, connect a telemetry provider (e.g. Datadog) via the Integrations wizard.
3. Trigger a read that resolves and caches the credential (e.g. open the org dashboard, or query
   the diagnosis agent's discovery port for configured sources) — confirm it succeeds.
4. Remove the Datadog connection via the Integrations page.
5. Immediately (no waiting) repeat the same read — expect it to now report "not configured", not a
   stale success. Before this change, the same sequence would keep succeeding for up to 60 seconds.
6. Reconnect Datadog with a valid credential, then immediately repeat the read again — expect it to
   succeed right away, not report "not configured" for up to 60 seconds.
7. Rotate the credential (save a changed secret set on the same connection) and confirm the very
   next read authenticates with the new value — a stale cached client using the old value would show
   up as an authentication failure against the real provider if the old credential has since been
   revoked upstream.

## Automated verification

- `apps/core-api/test/integration/integrations.integration-spec.ts` — existing assertions pass
  unmodified; new assertions cover: immediate refusal after removal (User Story 1), immediate
  success after configure/rotation (User Story 2), tenant isolation of the invalidation itself
  (User Story 3), both named and unnamed cache-key forms being cleared, and `sourceCache`/
  `connectionsCache` reflecting the change in the same turn.
- A unit test on `TenantCredentialResolver.invalidate()` directly (no Postgres/Testcontainers
  needed) asserts the prefix-match logic: seeds several cache entries across two tenants and two
  integrations, invalidates one `(tenantId, integrationId)` pair, and asserts exactly the expected
  subset of entries is gone — including both the unnamed (`''`) and named-connection variants for
  the target pair, and every entry for the other tenant/integration untouched.
- A test forces `invalidate()` to throw (a stub invalidator) and asserts `configure()`/
  `removeConnection()` still return their normal success response, with the error logged (FR-006).
- `apps/core-api/src/widget-data/widget-data.controller.spec.ts`'s existing manual
  `resolver.clearCache()` workaround continues to pass unmodified (research.md R6).

## Rollback

Purely additive change with no flag, no migration, no new dependency, no changed persisted data —
reverting the commit fully reverts behavior to the pre-existing 60-second-bounded staleness window.
