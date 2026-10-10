import { AiModelLimiter } from './ai-model-limiter';

const limits = { bedrockRpmBudget: 8, bedrockOrgRpmMax: 4, bedrockRpmMaxWaitMs: 3000 };

/** A fake rolling window: each scope admits `max` calls, then refuses until `free` is called for it. */
function fakeWindow() {
  const used = new Map<string, number>();
  return {
    used,
    tryAcquire: async (scope: string, max: number) => {
      const n = used.get(scope) ?? 0;
      if (n >= max) return false;
      used.set(scope, n + 1);
      return true;
    },
  };
}

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

describe('AiModelLimiter', () => {
  it('admits a call that is under both windows', async () => {
    const w = fakeWindow();
    const c = clock();
    expect(await new AiModelLimiter(w as never).acquire('a', limits, c.sleep, c.now)).toBeNull();
    expect(w.used.get('ai:org:a')).toBe(1);
    expect(w.used.get('ai:global')).toBe(1);
  });

  it('one organization cannot use more than its share, and gets a clear message after waiting', async () => {
    const w = fakeWindow();
    const c = clock();
    const l = new AiModelLimiter(w as never);
    for (let i = 0; i < 4; i += 1) expect(await l.acquire('a', limits, c.sleep, c.now)).toBeNull();
    const refused = await l.acquire('a', limits, c.sleep, c.now);
    expect(refused).toMatch(/This organization is sending a lot of requests/);
    expect(c.now()).toBeGreaterThanOrEqual(3000);
    // The shared budget still has room for another organization.
    expect(await l.acquire('b', limits, c.sleep, c.now)).toBeNull();
  });

  it('two organizations cannot together pass the global budget', async () => {
    const w = fakeWindow();
    const c = clock();
    const l = new AiModelLimiter(w as never);
    const wide = { ...limits, bedrockOrgRpmMax: 100 };
    for (let i = 0; i < 8; i += 1) expect(await l.acquire(i % 2 ? 'a' : 'b', wide, c.sleep, c.now)).toBeNull();
    expect(await l.acquire('c', wide, c.sleep, c.now)).toMatch(/shared AI capacity is fully used/);
  });

  it('waits for a slot to free up instead of refusing at once', async () => {
    const w = fakeWindow();
    const c = clock();
    const l = new AiModelLimiter(w as never);
    for (let i = 0; i < 4; i += 1) await l.acquire('a', limits, c.sleep, c.now);
    const slow = { ...limits, bedrockRpmMaxWaitMs: 5000 };
    const sleepAndFree = async (ms: number) => {
      await c.sleep(ms);
      w.used.set('ai:org:a', 0);
    };
    expect(await l.acquire('a', slow, sleepAndFree, c.now)).toBeNull();
  });

  it('a full global window costs the organization ONE slot, not one per poll (finding 1)', async () => {
    const w = fakeWindow();
    const c = clock();
    w.used.set('ai:global', 8); // the shared quota is full
    const refused = await new AiModelLimiter(w as never).acquire('a', limits, c.sleep, c.now);
    expect(refused).toMatch(/shared AI capacity is fully used/);
    expect(c.now()).toBeGreaterThanOrEqual(3000); // it did poll for the whole wait
    expect(w.used.get('ai:org:a')).toBe(1); // before the fix this ran to the cap of 4 and then blamed the organization
  });

  it('up to its share of calls, a busy shared quota never makes the organization look like the busy one', async () => {
    const w = fakeWindow();
    const c = clock();
    w.used.set('ai:global', 8);
    const l = new AiModelLimiter(w as never);
    for (let i = 0; i < 4; i += 1) expect(await l.acquire('a', { ...limits, bedrockRpmMaxWaitMs: 1500 }, c.sleep, c.now)).toMatch(/shared AI capacity/);
  });
});
