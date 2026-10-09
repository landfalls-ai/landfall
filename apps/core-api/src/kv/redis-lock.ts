// redis-lock.ts — DistributedLock over the shared REDIS_CLIENT (pluggable-core
// T043). Acquire is `SET key token PX ttl NX` (one atomic command; no script
// needed); release is the compare-and-delete `RELEASE_SCRIPT`, so a holder
// whose TTL lapsed can never delete the NEXT holder's lock. Fail-open per
// data-model.md: `tryAcquire` resolves `null` on a backend error (the caller
// behaves as if someone else holds it — the safe side for a lock), `release`
// resolves, and the outage is logged once.
//
// `TRY_ACQUIRE_SCRIPT` is moved here VERBATIM from
// `diagnosis/shared-rate-window.ts:41` per research.md R9, so T045 can import
// it from one place. Note what it is: a sliding-window-log ADMISSION check
// (ZSET prune + count + add), not a mutex — `SharedRateWindow.tryAcquire(scope,
// maxPerMin)` admits up to N callers per minute. It is exported for that
// migration, and `RedisDistributedLock` does not use it; a lock is the
// `max = 1`, hold-until-released special case, which `SET NX PX` expresses
// directly. The original file is untouched until T045.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { DistributedLock, LockHandle } from '@landfall/kv';
import { OutageLog } from './outage-log';

/**
 * Atomic sliding-window-log check-and-acquire: prune entries older than the
 * window, then admit iff the remaining count is still under the max.
 * KEYS[1] = the window's sorted-set key. ARGV[1] = now (ms). ARGV[2] = window
 * size (ms). ARGV[3] = max per window. ARGV[4] = a unique member for this
 * attempt. Returns 1 (admitted) or 0 (over budget).
 */
export const TRY_ACQUIRE_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]
redis.call("zremrangebyscore", key, "-inf", now - windowMs)
local count = redis.call("zcard", key)
if count < max then
  redis.call("zadd", key, now, member)
  redis.call("pexpire", key, windowMs)
  return 1
else
  return 0
end
`;

/**
 * Release-by-token: delete KEYS[1] only if its value is still ARGV[1]. The
 * read and the delete are one script invocation, so a lock that expired and
 * was re-acquired by someone else between them cannot be deleted by mistake.
 * Returns 1 when released, 0 when the token was stale.
 */
export const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export class RedisDistributedLock implements DistributedLock {
  readonly name = 'redis';
  private readonly outage: OutageLog;

  constructor(
    private readonly client: Redis,
    logger: Logger = new Logger(RedisDistributedLock.name),
  ) {
    this.outage = new OutageLog(logger, 'redis distributed lock');
  }

  async tryAcquire(key: string, ttlMs: number): Promise<LockHandle | null> {
    const token = randomUUID();
    const px = Math.max(1, Math.ceil(ttlMs));
    try {
      const expiresAt = Date.now() + px;
      const result = await this.client.set(key, token, 'PX', px, 'NX');
      this.outage.succeeded();
      return result === 'OK' ? { key, token, expiresAt } : null;
    } catch (e) {
      this.outage.failed('tryAcquire', e);
      return null;
    }
  }

  async release(handle: LockHandle): Promise<void> {
    try {
      await this.client.eval(RELEASE_SCRIPT, 1, handle.key, handle.token);
      this.outage.succeeded();
    } catch (e) {
      this.outage.failed('release', e);
    }
  }
}
