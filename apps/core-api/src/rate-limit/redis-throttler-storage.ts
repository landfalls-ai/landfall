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
// Semantics: this is a FIXED-WINDOW counter (INCR + PEXPIRE), not the default
// in-memory storage's per-hit SLIDING window. A deliberate, documented
// simplification — see contracts/throttler-storage.md's Semantics section.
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
   * Fixed-window increment. Fail-open (FR-013): any Redis error is caught
   * here — not left to propagate into `ThrottlerGuard.handleRequest`, which
   * has no handling of its own — and answered with a synthetic "not blocked,
   * fresh window" record, logged as a warning. An incident-response tool
   * locking responders out of a war room because Redis blipped is a worse
   * failure than a temporary lapse in rate limiting; the MCP connector and SNS
   * trigger endpoint both retain their own Redis-independent defenses
   * (registration/webhook-guard checks) during such a lapse.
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
      const totalHits = await this.redis.incr(redisKey);
      if (totalHits === 1) {
        // First hit in this window — set the window's expiry. A subsequent
        // hit inside the same window must NOT reset it (fixed-window, not
        // sliding), so this only runs once per window.
        await this.redis.pexpire(redisKey, ttl);
      }
      const pttl = await this.redis.pttl(redisKey);
      const timeToExpire = Math.max(0, pttl) / 1000;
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
