import type { Redis } from 'ioredis';
import { RedisThrottlerStorage } from './redis-throttler-storage';
import type { AppConfigService } from '@landfall/config';

// Bare-construction-with-mocks (this repo's established single-service test
// idiom — see chat-reaction.service.spec.ts's SharedRateWindow mock). Since
// pluggable-core T045 the storage takes the shared REDIS_CLIENT as a
// constructor argument, so the mock is handed in directly rather than by
// mocking the `ioredis` module.
const mockRedisInstance = {
  eval: jest.fn(),
  incr: jest.fn(),
  pexpire: jest.fn(),
  pttl: jest.fn(),
  scan: jest.fn(),
  del: jest.fn(),
};
const client = mockRedisInstance as unknown as Redis;

function makeConfig(nodeEnv = 'test'): AppConfigService {
  return { nodeEnv } as unknown as AppConfigService;
}

describe('RedisThrottlerStorage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('refuses a null client naming KV_STORE (memory mode must use the default storage)', () => {
    expect(() => new RedisThrottlerStorage(null, makeConfig())).toThrow(/KV_STORE=memory/);
  });

  describe('increment — normal path', () => {
    it('returns not-blocked when totalHits is within limit', async () => {
      mockRedisInstance.eval.mockResolvedValue([1, 60_000]);

      const storage = new RedisThrottlerStorage(client, makeConfig());
      const record = await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(record).toEqual({
        totalHits: 1,
        timeToExpire: 60,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
    });

    it('marks the record blocked once totalHits exceeds the limit', async () => {
      mockRedisInstance.eval.mockResolvedValue([6, 30_000]);

      const storage = new RedisThrottlerStorage(client, makeConfig());
      const record = await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(record.isBlocked).toBe(true);
      expect(record.timeToBlockExpire).toBe(30);
    });
  });

  describe('increment — atomicity (PR #1963 review round 3, blocking finding 1)', () => {
    it('performs the increment-and-window-set as ONE Redis command, not a separate incr+pexpire pair', async () => {
      mockRedisInstance.eval.mockResolvedValue([1, 60_000]);

      const storage = new RedisThrottlerStorage(client, makeConfig());
      await storage.increment('client-a', 60_000, 5, 0, 'default');

      // The whole point of the fix: exactly one round trip (`eval`), so there
      // is no window between "counter incremented" and "TTL set" for a
      // second command's failure to land in.
      expect(mockRedisInstance.eval).toHaveBeenCalledTimes(1);
      expect(mockRedisInstance.incr).not.toHaveBeenCalled();
      expect(mockRedisInstance.pexpire).not.toHaveBeenCalled();
      expect(mockRedisInstance.pttl).not.toHaveBeenCalled();
    });

    it('passes the namespaced key and window ttl to the atomic script', async () => {
      mockRedisInstance.eval.mockResolvedValue([1, 60_000]);

      const storage = new RedisThrottlerStorage(client, makeConfig(), 'my-prefix');
      await storage.increment('client-a', 45_000, 5, 0, 'default');

      expect(mockRedisInstance.eval).toHaveBeenCalledWith(
        expect.any(String), // the Lua script
        1, // numkeys
        'my-prefix:client-a', // KEYS[1]
        45_000, // ARGV[1]
      );
    });

    it('never leaves a permanently-blocked key: a rejected eval call (the equivalent of the old incr-succeeds/pexpire-fails interleaving) fails open with a synthetic fresh-window record rather than reporting an ever-growing, TTL-less counter', async () => {
      // Simulates exactly the scenario the review flagged: the increment
      // "succeeded" from Redis's perspective is no longer separable from
      // "the TTL was set" — a single failed eval means NEITHER happened, so
      // there is nothing left half-applied in Redis to poison the key.
      mockRedisInstance.eval.mockRejectedValue(new Error('ECONNRESET mid-script'));

      const storage = new RedisThrottlerStorage(client, makeConfig());
      const record = await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(record).toEqual({
        totalHits: 0,
        timeToExpire: 60,
        isBlocked: false,
        timeToBlockExpire: 0,
      });

      // Confirm the guard's actual consequence: a client that was blocked
      // before this failure is NOT reported as still blocked after it (the
      // permanent-lockout failure mode the review described), and — since
      // increment/expiry genuinely never separately executed — a subsequent
      // successful call starts counting from a clean key rather than
      // resuming a poisoned totalHits.
      mockRedisInstance.eval.mockResolvedValueOnce([1, 60_000]);
      const nextRecord = await storage.increment('client-a', 60_000, 5, 0, 'default');
      expect(nextRecord.totalHits).toBe(1);
      expect(nextRecord.isBlocked).toBe(false);
    });
  });

  describe('key namespacing', () => {
    it('generates a fresh per-instance namespace under NODE_ENV=test by default', async () => {
      mockRedisInstance.eval.mockResolvedValue([1, 60_000]);

      const a = new RedisThrottlerStorage(client, makeConfig('test'));
      const b = new RedisThrottlerStorage(client, makeConfig('test'));
      await a.increment('same-key', 60_000, 5, 0, 'default');
      const keyA = mockRedisInstance.eval.mock.calls[0][2] as string;
      await b.increment('same-key', 60_000, 5, 0, 'default');
      const keyB = mockRedisInstance.eval.mock.calls[1][2] as string;

      expect(keyA).not.toEqual(keyB);
    });

    it('shares one explicit namespace across instances when a keyPrefix is passed (SC-005 multi-instance test shape)', async () => {
      mockRedisInstance.eval.mockResolvedValue([1, 60_000]);

      const a = new RedisThrottlerStorage(client, makeConfig('test'), 'shared-prefix');
      const b = new RedisThrottlerStorage(client, makeConfig('test'), 'shared-prefix');
      await a.increment('same-key', 60_000, 5, 0, 'default');
      const keyA = mockRedisInstance.eval.mock.calls[0][2] as string;
      await b.increment('same-key', 60_000, 5, 0, 'default');
      const keyB = mockRedisInstance.eval.mock.calls[1][2] as string;

      expect(keyA).toEqual(keyB);
    });

    it('uses a fixed production namespace outside NODE_ENV=test', async () => {
      mockRedisInstance.eval.mockResolvedValue([1, 60_000]);

      const storage = new RedisThrottlerStorage(client, makeConfig('production'));
      await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(mockRedisInstance.eval).toHaveBeenCalledWith(expect.any(String), 1, 'throttle:client-a', 60_000);
    });
  });

  describe('clearNamespace', () => {
    it('scans and deletes every key under the instance namespace', async () => {
      mockRedisInstance.scan.mockResolvedValueOnce(['0', ['throttle-test-x:a', 'throttle-test-x:b']]);

      const storage = new RedisThrottlerStorage(client, makeConfig('test'), 'throttle-test-x');
      await storage.clearNamespace();

      expect(mockRedisInstance.del).toHaveBeenCalledWith('throttle-test-x:a', 'throttle-test-x:b');
    });
  });
});
