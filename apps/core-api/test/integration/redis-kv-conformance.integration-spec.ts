// redis-kv-conformance.integration-spec.ts — runs @landfall/kv's shared
// conformance battery against the Redis implementations on a real Redis
// (pluggable-core T047; plugin-contract §5: production implementations run
// the suite in the integration project against real backing services).
//
// Standalone-container spec, no core-api boot — the precedent is
// redis-throttler-storage-multi-instance.integration-spec.ts. The two lock
// instances sit on two separate clients, standing in for two replicas.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { startRedis, type StartedRedis } from '@landfall/testing';
import { runKvConformance, type KvConformanceHarness } from '@landfall/kv/conformance';
import { closeRedisClient, createRedisClient } from '../../src/kv/redis-client.provider';
import { RedisKeyValueStore } from '../../src/kv/redis-kv';
import { RedisDistributedLock } from '../../src/kv/redis-lock';
import { RedisPubSub } from '../../src/kv/redis-pubsub';

jest.setTimeout(60_000);

describe('Redis kv implementations (conformance on Testcontainers Redis)', () => {
  let redis: StartedRedis;
  let clientA: Redis;
  let clientB: Redis;
  let pubsub: RedisPubSub;
  let harness: KvConformanceHarness;

  beforeAll(async () => {
    redis = await startRedis();
    clientA = createRedisClient(redis.redisUrl);
    clientB = createRedisClient(redis.redisUrl);
    pubsub = new RedisPubSub(clientA);
    harness = {
      kv: new RedisKeyValueStore(clientA),
      lock: new RedisDistributedLock(clientA),
      secondLock: new RedisDistributedLock(clientB),
      pubsub,
      freshKey: () => `kv-conformance:${randomUUID()}`,
    };
  });

  afterAll(async () => {
    await pubsub.close();
    await closeRedisClient(clientA);
    await closeRedisClient(clientB);
    await redis.stop();
  });

  runKvConformance(() => harness);

  describe('fail-open against an unreachable backend', () => {
    let dead: Redis;
    let warn: jest.SpyInstance;

    beforeAll(() => {
      // A port nothing listens on; lazyConnect + maxRetriesPerRequest: 2 bound the wait.
      dead = createRedisClient('redis://127.0.0.1:1', new Logger('dead'));
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    afterAll(async () => {
      warn.mockRestore();
      dead.disconnect();
    });

    it('get resolves null, writes resolve, tryAcquire resolves null, and the outage is logged once', async () => {
      const kv = new RedisKeyValueStore(dead);
      const lock = new RedisDistributedLock(dead);
      warn.mockClear();
      await expect(kv.get('k')).resolves.toBeNull();
      await expect(kv.set('k', 'v', 1_000)).resolves.toBeUndefined();
      await expect(kv.incr('k', 1_000)).resolves.toBe(0);
      await expect(lock.tryAcquire('k', 1_000)).resolves.toBeNull();
      const kvLines = warn.mock.calls.filter((c) => String(c[0]).includes('redis key-value store unavailable'));
      expect(kvLines).toHaveLength(1);
    });
  });
});
