// redis-throttler-storage.ts — hardening pass (issue #170). A shared,
// Redis-backed `ThrottlerStorage` implementation, replacing `@nestjs/throttler`'s
// default in-process `Map` (which makes a rate-limit budget effectively N× the
// configured one across N replicas, and resets it on every deploy — a real
// Constitution Principle III violation, since a rate-limit counter is exactly
// the shared state that MUST be shared to work).
//
// Deliberately hand-written rather than `@nestjs/throttler-storage-redis`
// (research.md's R11 buy-vs-build evaluation, plan.md's Constitution Check):
// the `ThrottlerStorage` interface is a single method, and fail-open (below)
// has to be custom code regardless of which storage class it lives in —
// `ThrottlerGuard.handleRequest` has no try/catch of its own around the
// storage call, so an unhandled Redis error would otherwise surface as a 500
// on every request.
//
// Semantics: this is a FIXED-WINDOW counter, not the default in-memory
// storage's per-hit SLIDING window. A deliberate, documented simplification —
// see contracts/throttler-storage.md's Semantics section.
//
// PR #1963 review round 3 (blocking finding 1): the increment-and-window-set
// MUST be one atomic Redis operation, not two sequential commands. A separate
// `INCR` followed by a separate `PEXPIRE` has a real partial-failure window —
// if `INCR` succeeds (returns 1, a fresh window) and the connection then drops
// before `PEXPIRE` runs, the key is left with `totalHits=1` and NO TTL, and
// once `totalHits` exceeds `limit` that tracker is PERMANENTLY blocked until
// someone deletes the key by hand. `INCREMENT_SCRIPT` (now owned by
// `kv/redis-kv.ts`, pluggable-core R9, and imported from there) is one `EVAL`
// that increments, conditionally sets the TTL, and reads the remaining TTL
// back inside Redis's single-command atomicity guarantee.
//
// Pluggable-core T045/T046: this class no longer opens its own socket. It is
// built over the process's shared `REDIS_CLIENT` by `throttler-options.ts`,
// and stays on the RAW client rather than `KeyValueStore.incr` because it
// needs the script's SECOND return value (the remaining TTL) to compute
// `timeToExpire` in the same round trip.
import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { AppConfigService } from '@landfall/config';
import { INCREMENT_SCRIPT } from '../kv/redis-kv';
import { errorMessage } from '../common/error-message';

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

export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly redis: Redis;
  private readonly namespace: string;

  /**
   * `client` is the shared `REDIS_CLIENT`. It is typed nullable so the guard
   * is explicit: under `KV_STORE=memory` this class must not be constructed
   * at all (`throttler-options.ts` omits `storage` and the throttler's own
   * in-memory storage applies); a `null` here is a wiring bug, named as such.
   *
   * `keyPrefix` is normally left undefined so `NODE_ENV=test` picks its own
   * fresh, unique namespace. Pass an explicit value only when two or more
   * storage instances deliberately need to SHARE one namespace — the one real
   * case is the multi-instance integration test that exercises this feature's
   * own cross-replica guarantee (SC-005), which constructs two instances with
   * the same explicit `keyPrefix` to opt out of the default per-instance
   * isolation.
   */
  constructor(client: Redis | null, config: Pick<AppConfigService, 'nodeEnv'>, keyPrefix?: string) {
    if (!client) {
      throw new Error(
        'RedisThrottlerStorage needs the shared Redis client; under KV_STORE=memory leave the throttler on its default in-memory storage instead of constructing this class',
      );
    }
    this.redis = client;
    this.namespace =
      keyPrefix ?? (config.nodeEnv === 'test' ? `throttle-test-${randomUUID()}` : PRODUCTION_NAMESPACE);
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
   * Atomic fixed-window increment (`INCREMENT_SCRIPT`). Fail-open (FR-013):
   * any Redis error — including a failure inside the Lua script's own
   * execution — is caught here, not left to propagate into
   * `ThrottlerGuard.handleRequest`, which has no handling of its own — and
   * answered with a synthetic "not blocked, fresh window" record, logged as a
   * warning. Because the increment and the TTL are one atomic operation, a
   * caught error here means the whole script did not durably apply (or its
   * result never reached us) — there is no partial state to clean up.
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
        `rate limit storage unavailable for ${key}, failing open: ${errorMessage(e)}`,
      );
      return { totalHits: 0, timeToExpire: ttl / 1000, isBlocked: false, timeToBlockExpire: 0 };
    }
  }
}
