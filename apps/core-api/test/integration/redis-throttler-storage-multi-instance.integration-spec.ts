// redis-throttler-storage-multi-instance.integration-spec.ts — hardening pass
// (issue #170), SC-005: proves the core distributed-rate-limiting guarantee
// against a REAL Redis, not a mock — two `RedisThrottlerStorage` instances
// (standing in for two core-api replicas) sharing one Redis and one EXPLICIT
// key prefix (the SC-005 override this feature's own default per-instance
// isolation is designed to need — see redis-throttler-storage.ts's
// constructor docblock) enforce ONE combined budget, not double.
//
// Deliberately does not boot a full core-api application (unlike most files
// in this directory) — this is a focused test of the one new component this
// story adds, following the precedent of standalone-container specs in this
// same directory (e.g. edge-context-frame-grpc-boot.integration-spec.ts)
// rather than paying the cost of two full HTTP stacks for a claim that is
// really about the storage layer, not routing.
import type { Redis } from 'ioredis';
import { startRedis, type StartedRedis } from '@landfall/testing';
import { createRedisClient } from '../../src/kv/redis-client.provider';
import { RedisThrottlerStorage } from '../../src/rate-limit/redis-throttler-storage';
import type { AppConfigService } from '@landfall/config';

jest.setTimeout(60_000);

function makeConfig(nodeEnv = 'test'): AppConfigService {
  return { nodeEnv } as unknown as AppConfigService;
}

describe('RedisThrottlerStorage — multi-instance (SC-005)', () => {
  let redis: StartedRedis;
  // Two "replicas" — two processes — means two clients, one per instance,
  // exactly the shape `REDIS_CLIENT` gives each process (pluggable-core R9).
  let clientA: Redis;
  let clientB: Redis;

  beforeAll(async () => {
    redis = await startRedis();
    clientA = createRedisClient(redis.redisUrl);
    clientB = createRedisClient(redis.redisUrl);
  });

  afterAll(async () => {
    await Promise.allSettled([clientA?.quit(), clientB?.quit()]);
    await redis.stop();
  });

  it('enforces ONE combined budget across two instances sharing an explicit key prefix', async () => {
    const sharedPrefix = `sc005-${Date.now()}`;
    const instanceA = new RedisThrottlerStorage(clientA, makeConfig(), sharedPrefix);
    const instanceB = new RedisThrottlerStorage(clientB, makeConfig(), sharedPrefix);

    const limit = 5;
    const ttl = 60_000;
    const key = 'client-shared';

    // Alternate hits across "both replicas" — a real client's requests would
    // be split across instances by a load balancer.
    const results: boolean[] = [];
    for (let i = 0; i < 8; i++) {
      const storage = i % 2 === 0 ? instanceA : instanceB;
      const record = await storage.increment(key, ttl, limit, 0, 'default');
      results.push(record.isBlocked);
    }

    // The FIRST `limit` (5) hits — split across both instances — must NOT be
    // blocked; everything after must be. If each instance had its own
    // separate budget (the old in-memory-per-replica bug this story fixes),
    // instance A alone would see only 4 of the 8 hits and never block.
    expect(results.slice(0, limit)).toEqual(new Array(limit).fill(false));
    expect(results.slice(limit)).toEqual(new Array(8 - limit).fill(true));
  });

  it('two DEFAULT-constructed instances (no explicit prefix) do NOT share a budget under NODE_ENV=test', async () => {
    const instanceA = new RedisThrottlerStorage(clientA, makeConfig('test'));
    const instanceB = new RedisThrottlerStorage(clientB, makeConfig('test'));

    const recordA = await instanceA.increment('client-x', 60_000, 5, 0, 'default');
    const recordB = await instanceB.increment('client-x', 60_000, 5, 0, 'default');

    // Both see totalHits === 1 — proof they landed in different namespaces,
    // which is exactly what protects the ~85 integration spec files sharing
    // the `onboardUser` helper from cross-file rate-limit bleed (FR-015).
    expect(recordA.totalHits).toBe(1);
    expect(recordB.totalHits).toBe(1);
  });
});
