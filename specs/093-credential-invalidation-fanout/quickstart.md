# Quickstart: Propagate credential invalidation to every replica

## Prerequisites

- Story #308 (`specs/091-credential-cache-invalidation/`) implemented — `CredentialCacheInvalidator`
  port, `TenantCredentialResolver.invalidate()`, and `CredentialInvalidationModule` wired into
  `IntegrationsService`. This story replaces that module's binding with a fan-out-aware one; if
  #308 has not landed, implement against its already-drafted design (this feature's `research.md`
  R3 cites the exact port shape) and land both together.
- A local Redis (already a hard dependency for `pnpm dev:up`) or the Testcontainers Redis the
  integration suite already provisions via `startRealtimeStack()`.

## Manual smoke test (single instance, sanity only — the real proof is cross-replica)

1. `pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx serve core-api`
2. Configure an AWS (or any) integration connection for a test organization via the integrations
   UI or `POST /o/:slug/integrations/aws/configure`.
3. Trigger a resolution (e.g. open the org dashboard, or call a route that resolves credentials)
   so the connection is cached.
4. Remove the connection (`DELETE /o/:slug/integrations/aws/connections/:connectionId`).
5. Trigger a resolution again immediately — it must refuse (`not-configured`), not reuse the cache.
   (This is story #308's own behavior; step 5 here is just confirming #308 still holds with the
   fan-out module wired in.)
6. Check logs for `credential-cache-invalidation` publish/receive activity if `REDIS_URL` points at
   a Redis you can also `redis-cli SUBSCRIBE credential-cache-invalidation` against directly —
   you should see one JSON message `{"tenantId":"...","integrationId":"aws"}` per save/remove.

## The real proof: two replicas, one Redis

Automated, in `apps/core-api/test/integration/credential-invalidation-fanout.integration-spec.ts`
(new), reusing `startRealtimeStack()` from `./bootstrap.ts` exactly as feature 048's
`voice-streaming.integration-spec.ts` does:

1. Boot `appA` and `appB`, both pointed at the same Testcontainers Redis.
2. Onboard an organization + configure a connection via `appA`'s HTTP surface.
3. Force `appB`'s own `TenantCredentialResolver` (via `appB.get(TenantCredentialResolver)`) to
   resolve and cache the connection — simulating "a request happened to land on replica B first."
4. Remove the connection via `appA`.
5. **With no `await sleep(...)` anywhere and no clock advance**, call `appB`'s resolver again and
   assert it refuses.
6. Repeat for a save/rotation in the other direction (refusal → success).
7. Assert cross-tenant isolation: cache a second organization's resolution on `appB` before step 4,
   and assert it is untouched after.
8. Assert self-delivery is a no-op: cache + invalidate on the SAME replica via the fan-out path
   (not just the direct local path #308 already tests) and assert no error, no double-flush
   side-effect observable.
9. Assert the published payload, captured via a raw `redis-cli`-equivalent subscriber in the test,
   never contains a configured connection's actual secret values (SC-003) — configure the test
   connection with realistic secret-shaped strings (e.g. an `AKIA...`-shaped access key) specifically
   so a leak would be visible if it happened.
10. Assert a simulated publish failure (mock `CredentialInvalidationPublisher.publish` to throw)
    still leaves the triggering `configure()`/`removeConnection()` HTTP call succeeding, and the
    LOCAL invalidation (on the replica that served the request) still takes effect immediately —
    only the OTHER replica falls back to the pre-existing TTL.

## Regression check

- `apps/core-api/src/signals/tenant-credential-resolver.ts` and its own `invalidate()` method
  (story #308) are unmodified by this story — run its existing unit suite unchanged.
- `apps/core-api/test/integration/voice-streaming.integration-spec.ts` (the other consumer of
  `startRealtimeStack()`) continues to pass unmodified — this story adds a new spec file, it does
  not touch that one.
- The `oncall-egress`/`no-env-credentials` structural specs in `apps/core-api/src/signals/` are
  unaffected — this story adds no new credential-reading path.
