// redis-throttler-storage.ts — hardening pass (issue #170). A shared,
// Redis-backed `ThrottlerStorage` implementation, replacing `@nestjs/throttler`'s
// default in-process `Map` (which makes a rate-limit budget effectively N× the
// configured one across N replicas, and resets it on every deploy — a real
// Constitution Principle III violation, since a rate-limit counter is exactly
// the shared state that MUST be shared to work).
//
// Deliberately hand-written rather than `@nestjs/throttler-storage-redis`
// (research.md's R11 buy-vs-build evaluation, plan.md's Constitution Check):
// the `ThrottlerStorage` interface is a single method, this codebase already
// owns two working, structurally identical Redis lazy-connect/fail-open
// primitives (`SharedRateWindow`, `SloBurnRateCache`) to extend the pattern
// from, and fail-open (below) has to be custom code regardless of which
// storage class it lives in — `ThrottlerGuard.handleRequest` has no try/catch
// of its own around the storage call, so an unhandled Redis error would
// otherwise surface as a 500 on every request.
//
// Semantics: this is a FIXED-WINDOW counter, not the default in-memory
// storage's per-hit SLIDING window. A deliberate, documented simplification —
// see contracts/throttler-storage.md's Semantics section.
//
// PR #1963 review round 3 (blocking finding 1): the increment-and-window-set
// MUST be one atomic Redis operation, not two sequential commands. A separate
// `INCR` followed by a separate `PEXPIRE` has a real partial-failure window —
// if `INCR` succeeds (returns 1, a fresh window) and the connection then drops
// before `PEXPIRE` runs, the whole call falls into the fail-open catch below
// and reports "not blocked" for THAT request, but the key it just incremented
// is left in Redis with `totalHits=1` and NO TTL. Every later hit increments
// it further; the `if (totalHits === 1)` guard a two-step version would need
// never fires again, so the TTL is never retried and the key never expires —
// once `totalHits` exceeds `limit`, that tracker is PERMANENTLY blocked until
// someone deletes the key by hand. That is the exact opposite of fail-open.
// `SharedRateWindow` (`apps/core-api/src/diagnosis/shared-rate-window.ts`),
// which this class is modeled on, already avoids this by doing its
// check-and-acquire as a single atomic Lua script (`TRY_ACQUIRE_SCRIPT`); this
// class now does the same — `INCREMENT_SCRIPT` below is one `EVAL` call that
// increments, conditionally sets the TTL, and reads the remaining TTL back,
// all inside Redis's own single-command atomicity guarantee. A network
// failure can still happen (as with any single Redis command, including
// `SharedRateWindow`'s own script), but there is no longer a WINDOW between
// "the counter moved" and "the TTL was set" for a second failure to land in —
// either the whole script ran, or none of it did.
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { AppConfigService } from '@landfall/config';

/**
 * `@nestjs/throttler` defines this shape (`throttler-storage-record.interface.ts`)
 * but does not re-export it from the package root — only `ThrottlerStorage`
 * itself is. Redeclared locally rather than importing a deep, unexported
 * internal path; this is the entire contract `ThrottlerStorage.increment`
 * must return, so keeping it byte-identical here is low-risk and verified
 * against the installed 6.5.0 types directly (contracts/throttler-storage.md).
 */
interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

/**
 * Production default namespace. Under `NODE_ENV === 'test'`, the constructor
 * generates a fresh namespace per instance instead (see below) — the vast
 * majority of `core-api`'s ~85 integration spec files that call the shared
 * `onboardUser` test helper each boot their own `AppModule`, and each must get
 * its own independent rate-limit budget, the same isolation the old in-memory
 * `Map` gave every process for free. A per-CI-RUN namespace would be the wrong
 * granularity — it would merge every one of those files into one shared
 * budget (research.md's Senior Design Review Corrections §3).
 */
const PRODUCTION_NAMESPACE = 'throttle';

/**
 * Atomic fixed-window increment. KEYS[1] = the namespaced counter key.
 * ARGV[1] = window size in ms.
 *
 * Increments the counter; on the FIRST hit of a fresh window (current === 1)
 * sets its expiry in the SAME script invocation, so there is no gap between
 * "the counter now reflects this hit" and "the key has a TTL" for a
 * connection drop to land in. Returns both the new count and the key's
 * remaining TTL (ms) in one round trip, so `increment()` below needs no
 * second command to compute `timeToExpire`.
 */
const INCREMENT_SCRIPT = `
local key = KEYS[1]
local windowMs = tonumber(ARGV[1])
local current = redis.call("incr", key)
if current == 1 then
  redis.call("pexpire", key, windowMs)
end
local remaining = redis.call("pttl", key)
return {current, remaining}
`;

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private client?: Redis;
  private readonly namespace: string;

  /**
   * `keyPrefix` is normally left undefined so `NODE_ENV=test` picks its own
   * fresh, unique namespace. Pass an explicit value only when two or more
   * storage instances deliberately need to SHARE one namespace — the one real
   * case is the multi-instance integration test that exercises this feature's
   * own cross-replica guarantee (SC-005), which constructs two instances with
   * the same explicit `keyPrefix` to opt out of the default per-instance
   * isolation.
   */
  constructor(
    private readonly config: AppConfigService,
    keyPrefix?: string,
  ) {
    this.namespace =
      keyPrefix ?? (config.nodeEnv === 'test' ? `throttle-test-${randomUUID()}` : PRODUCTION_NAMESPACE);
  }

  /** Lazy, matching `SharedRateWindow`/`SloBurnRateCache`'s established idiom. */
  private get redis(): Redis {
    if (!this.client) {
      this.client = new Redis(this.config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.client.on('error', (e) =>
        this.logger.warn(`redis throttler storage redis error: ${e.message}`),
      );
    }
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.quit();
    } catch {
      /* shutting down anyway */
    }
  }

  private redisKey(key: string): string {
    return `${this.namespace}:${key}`;
  }

  /**
   * Delete every key under this instance's own namespace. Test-only helper —
   * replaces the old `storage.storage.clear()` pattern the pre-Redis
   * in-memory `ThrottlerStorageService` allowed (`mcp-connector` /
   * `opsgenie-ingest` integration specs). Uses `SCAN` rather than `KEYS` to
   * avoid blocking a shared Redis instance under load.
   */
  async clearNamespace(): Promise<void> {
    const pattern = `${this.namespace}:*`;
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = next;
      if (keys.length > 0) await this.redis.del(...keys);
    } while (cursor !== '0');
  }

  /**
   * Atomic fixed-window increment (see `INCREMENT_SCRIPT` above). Fail-open
   * (FR-013): any Redis error — including a failure inside the Lua script's
   * own execution — is caught here, not left to propagate into
   * `ThrottlerGuard.handleRequest`, which has no handling of its own — and
   * answered with a synthetic "not blocked, fresh window" record, logged as a
   * warning. Because the increment and the TTL are one atomic operation, a
   * caught error here means the whole script did not durably apply (or its
   * result never reached us) — there is no partial state to clean up, unlike
   * the two-step version this replaces.
   */
  async increment(
    key: string,
    ttl: number,
    limit: number,
    _blockDuration: number,
    _throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    try {
      const redisKey = this.redisKey(key);
      const [totalHits, remainingMs] = (await this.redis.eval(
        INCREMENT_SCRIPT,
        1,
        redisKey,
        ttl,
      )) as [number, number];
      const timeToExpire = Math.max(0, remainingMs) / 1000;
      return {
        totalHits,
        timeToExpire,
        isBlocked: totalHits > limit,
        timeToBlockExpire: totalHits > limit ? timeToExpire : 0,
      };
    } catch (e) {
      this.logger.warn(
        `rate limit storage unavailable for ${key}, failing open: ${e instanceof Error ? e.message : String(e)}`,
      );
      return { totalHits: 0, timeToExpire: ttl / 1000, isBlocked: false, timeToBlockExpire: 0 };
    }
  }
}
