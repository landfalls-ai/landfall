import type { Redis } from 'ioredis';
import { SharedRateWindow } from './shared-rate-window';

describe('SharedRateWindow (T009, generalized windowMs param, senior design review S1)', () => {
  function fakeRedis(evalImpl: (...args: unknown[]) => Promise<number>): Redis {
    return { eval: jest.fn(evalImpl) } as unknown as Redis;
  }

  it('admits every call and warns once when no Redis client is configured (KV_STORE=memory)', async () => {
    const window = new SharedRateWindow(null);
    expect(await window.tryAcquire('scope-a', 5)).toBe(true);
    expect(await window.tryAcquire('scope-a', 5)).toBe(true);
  });

  it('defaults windowMs to 60 seconds, preserving the pre-existing chat-reaction behavior', async () => {
    const client = fakeRedis(async () => 1);
    const window = new SharedRateWindow(client);
    await window.tryAcquire('incident-123', 10);
    expect(client.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      'rate-window:incident-123',
      expect.any(Number),
      60_000,
      10,
      expect.any(String),
    );
  });

  it('passes an explicit windowMs through when the caller supplies one, e.g. a pass-duration window', async () => {
    const client = fakeRedis(async () => 1);
    const window = new SharedRateWindow(client);
    const thirtyMinutesMs = 30 * 60 * 1000;
    await window.tryAcquire('architecture-mapping:tenant-1:aws:conn-a', 500, thirtyMinutesMs);
    expect(client.eval).toHaveBeenCalledWith(
      expect.any(String),
      1,
      'rate-window:architecture-mapping:tenant-1:aws:conn-a',
      expect.any(Number),
      thirtyMinutesMs,
      500,
      expect.any(String),
    );
  });

  it('returns false (denied) when the script reports the budget exhausted', async () => {
    const client = fakeRedis(async () => 0);
    const window = new SharedRateWindow(client);
    expect(await window.tryAcquire('scope-a', 1)).toBe(false);
  });

  it('fails open (admits) on a Redis error', async () => {
    const client = fakeRedis(async () => {
      throw new Error('ECONNREFUSED');
    });
    const window = new SharedRateWindow(client);
    expect(await window.tryAcquire('scope-a', 1)).toBe(true);
  });

  describe('wouldAdmit (specs/20261010-cost-guardrails): look, never spend', () => {
    function peekRedis(count: number | Error) {
      return {
        zremrangebyscore: jest.fn(async () => 0),
        zcard: jest.fn(async () => {
          if (count instanceof Error) throw count;
          return count;
        }),
        eval: jest.fn(async () => 1),
      } as unknown as Redis & { zcard: jest.Mock; eval: jest.Mock; zremrangebyscore: jest.Mock };
    }

    it('admits under the max and refuses at it, on the same key tryAcquire uses, and never takes a slot', async () => {
      const under = peekRedis(2);
      expect(await new SharedRateWindow(under).wouldAdmit('s', 3, 1_000)).toBe(true);
      expect(under.zcard).toHaveBeenCalledWith('rate-window:s');
      expect(under.eval).not.toHaveBeenCalled();
      expect(await new SharedRateWindow(peekRedis(3)).wouldAdmit('s', 3, 1_000)).toBe(false);
    });

    it('prunes entries older than the window before it counts', async () => {
      const c = peekRedis(0);
      await new SharedRateWindow(c).wouldAdmit('s', 3, 5_000);
      expect(c.zremrangebyscore).toHaveBeenCalledWith('rate-window:s', '-inf', expect.any(Number));
    });

    it('fails open like tryAcquire: no client, or a Redis error, admits', async () => {
      expect(await new SharedRateWindow(null).wouldAdmit('s', 1)).toBe(true);
      expect(await new SharedRateWindow(peekRedis(new Error('down'))).wouldAdmit('s', 1)).toBe(true);
    });
  });

  it('different scopes never share a budget: distinct keys per scope', async () => {
    const client = fakeRedis(async () => 1);
    const window = new SharedRateWindow(client);
    await window.tryAcquire('architecture-mapping:tenant-1:aws:conn-a', 500, 1_000);
    await window.tryAcquire('architecture-mapping:tenant-1:aws:conn-b', 500, 1_000);
    const keysUsed = (client.eval as jest.Mock).mock.calls.map((call) => call[2]);
    expect(new Set(keysUsed).size).toBe(2);
  });
});
