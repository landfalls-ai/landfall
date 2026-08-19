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

This is the entire surface `@nestjs/throttler`'s `ThrottlerGuard.handleRequest` calls. The global
guard (`{ provide: APP_GUARD, useClass: ThrottlerGuard }` in `app.module.ts`), `McpThrottlerGuard`,
and `SessionThrottlerGuard` (`apps/core-api/src/edge/session-throttle.guard.ts` — a second,
previously-unnamed `ThrottlerGuard` subclass with the same "overrides only `getTracker`" shape,
found during the senior design review) all call into this same implementation once
`ThrottlerModule`'s options supply it — none of the three need any change to pick it up, **except**
`McpThrottlerGuard`, which this feature separately gives a `handleRequest` override (FR-003) and
must therefore explicitly re-wire its own constructor (see "McpThrottlerGuard's constructor" below)
or lose storage injection entirely.

**Important, added after the senior design review**: the global guard also enforces the
`@Throttle(...)` decorator metadata on the three MCP routes (`mcp-gateway.controller.ts:319, :327,
:335`), independently of `McpThrottlerGuard`, keyed by IP rather than by MCP subject. Left
unaddressed, the global guard's limit — read from the unvalidated import-time
`MCP_GATEWAY_RATE_LIMIT` constant the decorator still carries — silently caps the effective rate
below whatever this storage and `McpThrottlerGuard`'s live config allow. See spec.md FR-003a: the
MCP routes must get their own named throttler and be exempted from the global `default` throttler,
so this storage's Redis-backed correctness on the MCP path isn't undermined by a second,
stale-constant-driven guard evaluating the same request.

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
4. **Key namespacing (FR-015) — corrected granularity after the senior design review**:
   `<keyPrefix>` defaults to a fixed constant in production. Under `NODE_ENV === 'test'`,
   `<keyPrefix>` MUST be a discriminator generated **once inside the storage's own constructor**
   (e.g. `randomUUID()` at instantiation), so every separately-booted Nest application gets its own
   independent namespace — **not** a per-CI-run or per-process value (`process.pid` is wrong: Jest
   reuses one worker process across many spec files, and a per-run value would merge every file in
   the run into one shared budget). This matters far beyond the two files originally named:
   `apps/core-api/src/auth/auth.controller.ts:32` throttles `POST /auth/register` at 5/15min, and
   `apps/core-api/test/integration/flows.ts`'s `onboardUser` helper (used by roughly 85 integration
   spec files) posts to exactly that route. Today each file's own in-memory `Map` gives it an
   independent budget; with a shared store, only a per-application-instance prefix preserves that
   independence — a per-run prefix would have the 6th `onboardUser` call anywhere in the entire test
   run 429 for every file after it, unrelated to what that file itself does.
   - The two existing test helpers that reset throttle state between test blocks — `drainThrottle`
     in `mcp-connector.integration-spec.ts` (lines 814, 1046, 1226) and `drainRouteThrottle` in
     `opsgenie-ingest.integration-spec.ts` (lines 1172, 1369, 1504, 1617, 1810) — **eight call sites
     total**, not six — are rewritten to delete keys matching the current instance's own prefix
     (`SCAN` + `DEL` by pattern) instead of `storage.storage.clear()`, which no longer exists once
     `storage` is Redis-backed rather than a `Map`.
   - The one test that specifically exercises this feature's own multi-instance guarantee (SC-005:
     two concurrent instances sharing one store) must NOT get the default per-instance isolation —
     it needs the shared, cross-instance behavior to actually be under test, so its setup
     explicitly constructs both instances' storage with the *same* explicit prefix passed in,
     overriding the constructor's own `randomUUID()` default for that one test only.
5. **First-query / cold-start**: Redis `INCR`-family operations against a missing key create it
   with an implicit initial value — no special-casing needed for "the very first request this
   process has ever seen."
6. **Mid-request failure**: identical handling to connect-time failure — `ioredis` with
   `maxRetriesPerRequest: 2` rejects the pending command either way, and both land in the same
   catch block. There is no second, different "mid-flight" code path to maintain.

## Semantics: fixed-window, not sliding-window (added after the senior design review)

The default in-memory `ThrottlerStorageService` is a **per-hit sliding window**: each hit schedules
its own `setTimeout(ttl)` decrement, so a client's budget recovers gradually and a burst that
crosses a window boundary is capped at `limit`, not `2× limit`. This storage implements a **fixed
window** instead (`INCR` + `PEXPIRE` on one counter per `ttl`-sized bucket) — a deliberate
simplification, not an oversight, because a correct distributed sliding window needs either a
sorted-set-per-hit scheme (the `SharedRateWindow` idiom this contract otherwise copies does exactly
this for its own narrower use) or a Lua script for atomicity, both meaningfully more code than the
one-method interface this contract exists to satisfy simply.

**Consequence to design around, not silently accept**: a client can send close to `2× limit`
requests spanning a fixed-window boundary (e.g. `limit` requests at `t=59.9s` and another `limit` at
`t=60.1s`), which the sliding-window default would have partially rejected. The two integration
spec files this feature rewrites (`mcp-connector.integration-spec.ts`,
`opsgenie-ingest.integration-spec.ts`) document budgets and burst-tolerance comments tuned against
the *old* sliding-window behavior — their rewrite (FR-015) MUST re-verify those comments and
thresholds against the new fixed-window behavior, not just mechanically swap the drain mechanism.

## `McpThrottlerGuard`'s constructor (exact shape required — added after the senior design review)

`@nestjs/throttler`'s parameter-decorator metadata (`@InjectThrottlerOptions()`,
`@InjectThrottlerStorage()`) is recorded against the **base class constructor**. A subclass that
declares its own constructor — which FR-003's `handleRequest` override requires, to inject
`AppConfigService` — does **not** inherit that metadata; omitting it is a hard boot-time DI failure
(`Nest can't resolve dependencies of McpThrottlerGuard (?, ?, Reflector, AppConfigService)`), not a
silent bug. The constructor MUST be exactly:

```ts
constructor(
  @InjectThrottlerOptions() options: ThrottlerModuleOptions,
  @InjectThrottlerStorage() storage: ThrottlerStorage,
  reflector: Reflector,
  private readonly config: AppConfigService,
) {
  super(options, storage, reflector);
}
```

Verified safe: `handleRequest` receives `getTracker` already bound inside its `requestProps`
argument (`ThrottlerGuard.onModuleInit` binds `this.getTracker.bind(this)`), so spreading
`{ ...requestProps, limit: this.config.mcpGateway.rateLimit }` into `super.handleRequest(...)` does
**not** disturb `McpThrottlerGuard`'s existing `getTracker` override — the two overrides are
independent.

## The health-probe `skipIf` must handle non-HTTP contexts (FR-015a, corrected)

`ThrottlerModule`'s `skipIf` is evaluated by `canActivate` for **every** guarded call the global
`APP_GUARD` reaches, including WebSocket `@SubscribeMessage` handlers on `RealtimeGateway`
(`apps/core-api/src/realtime/realtime.gateway.ts:160, :189, :209`) — not HTTP requests only. The
`skipIf` implementation MUST guard on execution-context type before inspecting a request path:

```ts
skipIf: (context: ExecutionContext) => {
  if (context.getType() !== 'http') return false;
  const req = context.switchToHttp().getRequest();
  return req.path === '/health/live' || req.path === '/health/ready';
},
```

## Non-goals

- This is not a general-purpose Redis client abstraction. It exists to satisfy exactly the
  `ThrottlerStorage` interface for `core-api`'s throttler.
- It does not attempt the differentiated fail-closed behavior for the MCP connector or SNS trigger
  endpoints the source issue raised as a possibility — that is an explicit deferred follow-up (see
  spec.md Assumptions), not part of this contract.
- It does not implement a true distributed sliding window — see "Semantics" above.

## Provider lifecycle (added after the senior design review)

The storage instance MUST be constructed inside the `ThrottlerModule.forRootAsync` factory and
passed as the options object's `storage` value (not provided as a separate Nest `provider`). Nest's
own `ThrottlerStorageProvider` binds whatever is passed there to the `ThrottlerStorage` DI token
internally — this is what makes `app.get(ThrottlerStorage, { strict: false })` (used by both
rewritten test helpers) resolve to this implementation, and what makes Nest call its
`onModuleDestroy` on app shutdown (required for the `ioredis` client's own `quit()` teardown to run,
matching `SharedRateWindow`/`SloBurnRateCache`'s existing lifecycle). Constructing it any other way
(e.g. a bare object outside the factory) would break both of those and risk reintroducing the
open-Redis-handle Jest failures `lazyConnect: true` exists to avoid.
