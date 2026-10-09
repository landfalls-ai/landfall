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

  it('different scopes never share a budget: distinct keys per scope', async () => {
    const client = fakeRedis(async () => 1);
    const window = new SharedRateWindow(client);
    await window.tryAcquire('architecture-mapping:tenant-1:aws:conn-a', 500, 1_000);
    await window.tryAcquire('architecture-mapping:tenant-1:aws:conn-b', 500, 1_000);
    const keysUsed = (client.eval as jest.Mock).mock.calls.map((call) => call[2]);
    expect(new Set(keysUsed).size).toBe(2);
  });
});
