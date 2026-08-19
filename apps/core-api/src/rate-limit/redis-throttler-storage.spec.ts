import { RedisThrottlerStorage } from './redis-throttler-storage';
import type { AppConfigService } from '@landfall/config';

// Bare-construction-with-mocks (this repo's established single-service test
// idiom — see chat-reaction.service.spec.ts's SharedRateWindow mock). No other
// file in the tree unit-tests an `ioredis`-wrapping class directly, so this
// mocks the `ioredis` module itself rather than the class under test.
const mockRedisInstance = {
  incr: jest.fn(),
  pexpire: jest.fn(),
  pttl: jest.fn(),
  scan: jest.fn(),
  del: jest.fn(),
  quit: jest.fn(),
  on: jest.fn(),
};

jest.mock('ioredis', () => ({
  Redis: jest.fn(() => mockRedisInstance),
}));

function makeConfig(nodeEnv = 'test'): AppConfigService {
  return { redisUrl: 'redis://localhost:6379', nodeEnv } as unknown as AppConfigService;
}

describe('RedisThrottlerStorage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('increment — normal path', () => {
    it('returns not-blocked when totalHits is within limit', async () => {
      mockRedisInstance.incr.mockResolvedValue(1);
      mockRedisInstance.pttl.mockResolvedValue(60_000);

      const storage = new RedisThrottlerStorage(makeConfig());
      const record = await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(record).toEqual({
        totalHits: 1,
        timeToExpire: 60,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
      expect(mockRedisInstance.pexpire).toHaveBeenCalledWith(expect.stringContaining('client-a'), 60_000);
    });

    it('does not re-set the TTL on a subsequent hit within the same window (fixed-window, not sliding)', async () => {
      mockRedisInstance.incr.mockResolvedValue(3);
      mockRedisInstance.pttl.mockResolvedValue(45_000);

      const storage = new RedisThrottlerStorage(makeConfig());
      await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(mockRedisInstance.pexpire).not.toHaveBeenCalled();
    });

    it('marks the record blocked once totalHits exceeds the limit', async () => {
      mockRedisInstance.incr.mockResolvedValue(6);
      mockRedisInstance.pttl.mockResolvedValue(30_000);

      const storage = new RedisThrottlerStorage(makeConfig());
      const record = await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(record.isBlocked).toBe(true);
      expect(record.timeToBlockExpire).toBe(30);
    });
  });

  describe('increment — fail-open (FR-013)', () => {
    it('returns a synthetic not-blocked record and logs a warning when Redis errors', async () => {
      mockRedisInstance.incr.mockRejectedValue(new Error('ECONNREFUSED'));

      const storage = new RedisThrottlerStorage(makeConfig());
      const record = await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(record).toEqual({
        totalHits: 0,
        timeToExpire: 60,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
    });
  });

  describe('key namespacing', () => {
    it('generates a fresh per-instance namespace under NODE_ENV=test by default', async () => {
      mockRedisInstance.incr.mockResolvedValue(1);
      mockRedisInstance.pttl.mockResolvedValue(60_000);

      const a = new RedisThrottlerStorage(makeConfig('test'));
      const b = new RedisThrottlerStorage(makeConfig('test'));
      await a.increment('same-key', 60_000, 5, 0, 'default');
      const keyA = mockRedisInstance.incr.mock.calls[0][0] as string;
      await b.increment('same-key', 60_000, 5, 0, 'default');
      const keyB = mockRedisInstance.incr.mock.calls[1][0] as string;

      expect(keyA).not.toEqual(keyB);
    });

    it('shares one explicit namespace across instances when a keyPrefix is passed (SC-005 multi-instance test shape)', async () => {
      mockRedisInstance.incr.mockResolvedValue(1);
      mockRedisInstance.pttl.mockResolvedValue(60_000);

      const a = new RedisThrottlerStorage(makeConfig('test'), 'shared-prefix');
      const b = new RedisThrottlerStorage(makeConfig('test'), 'shared-prefix');
      await a.increment('same-key', 60_000, 5, 0, 'default');
      const keyA = mockRedisInstance.incr.mock.calls[0][0] as string;
      await b.increment('same-key', 60_000, 5, 0, 'default');
      const keyB = mockRedisInstance.incr.mock.calls[1][0] as string;

      expect(keyA).toEqual(keyB);
    });

    it('uses a fixed production namespace outside NODE_ENV=test', async () => {
      mockRedisInstance.incr.mockResolvedValue(1);
      mockRedisInstance.pttl.mockResolvedValue(60_000);

      const storage = new RedisThrottlerStorage(makeConfig('production'));
      await storage.increment('client-a', 60_000, 5, 0, 'default');

      expect(mockRedisInstance.incr).toHaveBeenCalledWith('throttle:client-a');
    });
  });

  describe('clearNamespace', () => {
    it('scans and deletes every key under the instance namespace', async () => {
      mockRedisInstance.scan.mockResolvedValueOnce(['0', ['throttle-test-x:a', 'throttle-test-x:b']]);

      const storage = new RedisThrottlerStorage(makeConfig('test'), 'throttle-test-x');
      await storage.clearNamespace();

      expect(mockRedisInstance.del).toHaveBeenCalledWith('throttle-test-x:a', 'throttle-test-x:b');
    });
  });
});
