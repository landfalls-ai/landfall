# Quickstart: Invalidate the resolved-credential cache on save and on remove

**2026-09-11 refresh**: step 8 (Buzz) is new — added because the write-path audit that corrected
this plan (research.md R4) found `BuzzConnectionService` bypasses `IntegrationsService` entirely, so
it's the one path most likely to look "fixed" from reading the original draft's design while
actually still being stale if the store-level hook were implemented incorrectly (e.g. re-targeted
back to a service-layer call site during implementation). Everything else is unchanged.

## What changed

`PrismaConfigStore.save()` and `.remove()` now call a new
`TenantCredentialResolver.invalidate(tenantId, integrationId)` method immediately after their own
row write (upsert / delete) succeeds. All three of the resolver's in-process caches (`cache`,
`sourceCache`, `connectionsCache`) are cleared for every source that integration serves, in one pass,
wired without a module import cycle via a new small `@Global()` module. Because the hook lives in
the store rather than in any one service, **every** caller of `ConfigStore.save()`/`.remove()` —
the Integrations wizard, Buzz connect/rotate/disconnect, the vendor-status config path, the AWS
role-setup draft — gets this for free, with no changes to any of those callers' own files.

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
8. **NEW**: connect AWS with a role that serves more than one source (`cloudwatch` +
   `guardduty`/`securityhub`/`wafv2` all share the `'aws'` integration). Resolve at least two of
   those sources (e.g. trigger a CloudWatch-backed dashboard widget and a GuardDuty-backed one) so
   both are cached, then remove the AWS connection. Immediately (no waiting) re-trigger both —
   **both** must now report not-configured, not just the one you happened to test. (This is the
   scenario the original 2026-08-10 draft's key-prefix bug would have silently failed on — see
   research.md R2 — so it is the one manual check most worth actually running, not skipping as
   "probably fine because AWS is like every other provider.")
9. **NEW**: connect Buzz for an organization, resolve it (trigger anything that reads the Buzz
   source), then disconnect Buzz from its own settings page (not the generic Integrations page —
   Buzz has its own connection UI, `BuzzConnectionService`, which never goes through
   `IntegrationsService`). Immediately re-resolve — expect an immediate refusal, not a 60-second
   wait. This is the scenario that motivated moving the hook from the service layer to the store
   layer (research.md R4).

## Automated verification

- `apps/core-api/test/integration/integrations.integration-spec.ts` — existing assertions pass
  unmodified; new assertions cover: immediate refusal after removal (User Story 1), immediate
  success after configure/rotation (User Story 2), tenant isolation of the invalidation itself
  (User Story 3), both named and unnamed cache-key forms being cleared, `sourceCache`/
  `connectionsCache` reflecting the change in the same turn, and a multi-source integration (AWS)
  having every one of its sources invalidated together, not just the one named in the request.
- A unit test on `TenantCredentialResolver.invalidate()` directly (no Postgres/Testcontainers
  needed) asserts the fan-out + prefix-match logic: seeds several cache entries across two tenants,
  two integrations, and — critically — one multi-source integration (`aws`, covering at least two of
  its sources), invalidates one `(tenantId, integrationId)` pair, and asserts exactly the expected
  subset of entries is gone — including both the unnamed (`''`) and named-connection variants for
  every source the target integration serves, and every entry for the other tenant/integration/source
  untouched.
- A test in `buzz-connection.service.spec.ts` (or an integration-level equivalent) proves
  `BuzzConnectionService.disconnect()`/`.rotate()` trigger cache invalidation with **zero changes to
  `buzz-connection.service.ts` itself** — demonstrating the store-level hook covers a caller the
  original service-layer design would have missed.
- A test forces `invalidate()` to throw (a stub invalidator injected into `PrismaConfigStore`) and
  asserts `save()`/`remove()` still return normally, with the error logged (FR-006), and separately
  that this holds regardless of which caller (`IntegrationsService`, `BuzzConnectionService`, …)
  triggered the write.
- `apps/core-api/src/widget-data/widget-data.controller.spec.ts`'s existing manual
  `resolver.clearCache()` workaround continues to pass unmodified (research.md R6).

## Rollback

Purely additive change with no flag, no migration, no new dependency, no changed persisted data —
reverting the commit fully reverts behavior to the pre-existing 60-second-bounded staleness window.
