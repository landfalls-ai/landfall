# Contract: `RedisThrottlerStorage`

**File**: `apps/core-api/src/rate-limit/redis-throttler-storage.ts`
**Implements**: `@nestjs/throttler`'s `ThrottlerStorage` interface (installed version 6.5.0)

## Interface

```ts
interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;      // seconds until the window resets
  isBlocked: boolean;
  timeToBlockExpire: number; // seconds until a block clears
}

interface ThrottlerStorage {
  increment(
    key: string,
    ttl: number,           // ms
    limit: number,
    blockDuration: number, // ms
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord>;
}
```

This is the entire surface `@nestjs/throttler`'s `ThrottlerGuard.handleRequest` calls. Both the
global guard (`{ provide: APP_GUARD, useClass: ThrottlerGuard }` in `app.module.ts`) and
`McpThrottlerGuard` (which `extends ThrottlerGuard` and inherits its injected storage without
redeclaring it — see research.md R14) call into this same implementation once `ThrottlerModule`'s
options supply it.

## Behavioral contract

1. **Real path**: on a healthy Redis connection, `increment` performs an atomic
   increment-and-expire against `<keyPrefix>:<key>` and returns accurate `totalHits`/`isBlocked`
   state, exactly as the default in-memory implementation does semantically (just shared across
   processes instead of local to one).
2. **Fail-open path (FR-013)**: any error from the underlying `ioredis` client (connection refused,
   timeout, `maxRetriesPerRequest` exhausted) MUST be caught **inside `increment`**, not left to
   propagate. On catch: log a warning (`this.logger.warn(...)`, matching `SharedRateWindow`'s and
   `SloBurnRateCache`'s existing log shape) and return
   `{ totalHits: 0, timeToExpire: ttl / 1000, isBlocked: false, timeToBlockExpire: 0 }` — a record
   that reads as "not blocked, fresh window" to the calling guard, which is what makes this
   fail-open rather than a 500. This is required precisely because `ThrottlerGuard.canActivate` /
   `handleRequest` has no try/catch of its own around the storage call (research.md R13) — without
   this catch, a Redis outage is an unhandled rejection surfacing as a 500 on every throttled
   request, which is neither fail-open nor fail-closed.
3. **Lazy connection (FR-014)**: the underlying `ioredis` client is constructed lazily
   (`new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 })`) on first use, not
   in the constructor — the exact shape `SharedRateWindow`'s and `SloBurnRateCache`'s private
   `redis` getter already use, including an `error` listener that logs rather than throws, and
   `onModuleDestroy` calling `client.quit()` inside a `try/catch`. Copy this shape; do not invent a
   new one.
4. **Key namespacing (FR-015)**: `<keyPrefix>` defaults to a fixed constant in production. Under
   `NODE_ENV === 'test'`, `<keyPrefix>` incorporates a per-test-run discriminator (e.g. a value read
   once at module load, such as `process.pid` combined with a timestamp, or an explicit env var the
   integration bootstrap sets) so that:
   - Rate-limit state does not bleed between separate CI runs sharing one Redis instance.
   - The two existing test helpers that reset throttle state between test blocks
     (`drainThrottle` in `mcp-connector.integration-spec.ts`, `drainRouteThrottle` in
     `opsgenie-ingest.integration-spec.ts`, six call sites total) are rewritten to delete keys
     matching the current run's prefix (e.g. `SCAN` + `DEL` by pattern, or a single `DEL` per known
     key if the throttler's key shape is enumerable) instead of `storage.storage.clear()`, which
     no longer exists once `storage` is Redis-backed rather than a `Map`.
   - The one test that specifically exercises this feature's own multi-instance guarantee (SC-005:
     two concurrent instances sharing one store) must NOT be silently defeated by test-mode
     isolation — it needs the shared, cross-instance behavior to actually be under test, so its
     setup explicitly shares one prefix across its two instances rather than picking two separate
     per-process prefixes.
5. **First-query / cold-start**: Redis `INCR`-family operations against a missing key create it
   with an implicit initial value — no special-casing needed for "the very first request this
   process has ever seen."
6. **Mid-request failure**: identical handling to connect-time failure — `ioredis` with
   `maxRetriesPerRequest: 2` rejects the pending command either way, and both land in the same
   catch block. There is no second, different "mid-flight" code path to maintain.

## Non-goals

- This is not a general-purpose Redis client abstraction. It exists to satisfy exactly the
  `ThrottlerStorage` interface for `core-api`'s throttler.
- It does not attempt the differentiated fail-closed behavior for the MCP connector or SNS trigger
  endpoints the source issue raised as a possibility — that is an explicit deferred follow-up (see
  spec.md Assumptions), not part of this contract.
