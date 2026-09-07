// redis-kv.ts — KeyValueStore over the shared REDIS_CLIENT (pluggable-core
// T043). Fail-open per data-model.md: on a backend error `get` resolves
// `null`, writes resolve, and the outage is logged once (OutageLog).
//
// `INCREMENT_SCRIPT` is the atomic fixed-window increment from
// `rate-limit/redis-throttler-storage.ts` (whose docblock explains why the
// increment and the TTL must be ONE Redis operation). It is exported here so
// T045 can point `RedisThrottlerStorage` at this copy and delete its own; the
// original file is untouched until then.
import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { type KeyValueStore, type KvCapabilities, KvUnavailableError } from '@landfall/kv';
import { OutageLog } from './outage-log';

/**
 * Atomic fixed-window increment. KEYS[1] = the counter key. ARGV[1] = window
 * size in ms. Increments; on the FIRST hit of a fresh window (current === 1)
 * sets the expiry in the same invocation; returns {current, remainingTtlMs}.
 */
export const INCREMENT_SCRIPT = `
local key = KEYS[1]
local windowMs = tonumber(ARGV[1])
local current = redis.call("incr", key)
if current == 1 then
  redis.call("pexpire", key, windowMs)
end
local remaining = redis.call("pttl", key)
return {current, remaining}
`;

export interface RedisKvOptions {
  /**
   * `true` (default) is the port's documented behaviour. `false` makes every
   * method throw `KvUnavailableError` instead — for a caller whose contract is
   * fail-closed (the edge short-link store answers 503 today), so T045 can
   * keep that byte-for-byte rather than quietly turning it fail-open.
   */
  failOpen?: boolean;
}

export class RedisKeyValueStore implements KeyValueStore {
  readonly name = 'redis';
  private readonly failOpen: boolean;
  private readonly outage: OutageLog;

  constructor(
    private readonly client: Redis,
    options: RedisKvOptions = {},
    logger: Logger = new Logger(RedisKeyValueStore.name),
  ) {
    this.failOpen = options.failOpen ?? true;
    this.outage = new OutageLog(logger, 'redis key-value store');
  }

  capabilities(): KvCapabilities {
    return { ttl: true, atomicIncr: true };
  }

  private async attempt<T>(operation: string, fallback: T, run: () => Promise<T>): Promise<T> {
    try {
      const result = await run();
      this.outage.succeeded();
      return result;
    } catch (e) {
      this.outage.failed(operation, e);
      if (!this.failOpen) throw new KvUnavailableError(operation, e);
      return fallback;
    }
  }

  get(key: string): Promise<string | null> {
    return this.attempt('get', null, () => this.client.get(key));
  }

  set(key: string, value: string, ttlMs?: number): Promise<void> {
    return this.attempt('set', undefined, async () => {
      if (ttlMs === undefined) await this.client.set(key, value);
      else await this.client.set(key, value, 'PX', Math.max(1, Math.ceil(ttlMs)));
    });
  }

  del(key: string): Promise<void> {
    return this.attempt('del', undefined, async () => {
      await this.client.del(key);
    });
  }

  /**
   * Fail-open value is 0: the same "fresh window, not blocked" answer
   * `RedisThrottlerStorage.increment` synthesizes today (`totalHits: 0`).
   */
  incr(key: string, ttlMs?: number): Promise<number> {
    return this.attempt('incr', 0, async () => {
      if (ttlMs === undefined) return this.client.incr(key);
      const [current] = (await this.client.eval(INCREMENT_SCRIPT, 1, key, Math.max(1, Math.ceil(ttlMs)))) as [
        number,
        number,
      ];
      return current;
    });
  }

  expire(key: string, ttlMs: number): Promise<void> {
    return this.attempt('expire', undefined, async () => {
      await this.client.pexpire(key, Math.max(1, Math.ceil(ttlMs)));
    });
  }
}
