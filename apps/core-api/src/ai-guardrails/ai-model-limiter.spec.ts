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

  describe('a full window is backpressure, not a stop (review M2)', () => {
    /** A real sliding window on the fake clock: a slot frees 60 seconds after it was taken. */
    function slidingWindow(c: { now: () => number }) {
      const taken = new Map<string, number[]>();
      return {
        taken,
        tryAcquire: async (scope: string, max: number, windowMs: number) => {
          const live = (taken.get(scope) ?? []).filter((t) => t > c.now() - windowMs);
          if (live.length >= max) {
            taken.set(scope, live);
            return false;
          }
          taken.set(scope, [...live, c.now()]);
          return true;
        },
      };
    }
    const defaults = { bedrockRpmBudget: 8, bedrockOrgRpmMax: 6, bedrockRpmMaxWaitMs: 70_000 };
    const RUN_DEADLINE_MS = 120_000; // DIAGNOSIS_RUN_TIMEOUT_MS

    it('a run that makes MORE calls than the organization window allows is slowed, not ended, and finishes inside the run deadline', async () => {
      const c = clock();
      const w = slidingWindow(c);
      const l = new AiModelLimiter(w as never);
      const deadlineAt = c.now() + RUN_DEADLINE_MS;
      const results: Array<string | null> = [];
      // 9 calls against a window of 6 a minute: calls 7 to 9 must wait for the first slots to age out.
      for (let i = 0; i < 9; i += 1) results.push(await l.acquire('a', defaults, c.sleep, c.now, deadlineAt));
      expect(results).toEqual(Array(9).fill(null)); // none was refused
      expect(c.now()).toBeGreaterThan(0); // it did wait
      expect(c.now()).toBeLessThanOrEqual(RUN_DEADLINE_MS); // and finished before the run would be abandoned
    });

    it('under the OLD defaults (4 a minute, a 20 second wait) the same run was refused on the 5th call', async () => {
      const c = clock();
      const l = new AiModelLimiter(slidingWindow(c) as never);
      const old = { bedrockRpmBudget: 8, bedrockOrgRpmMax: 4, bedrockRpmMaxWaitMs: 20_000 };
      const results: Array<string | null> = [];
      for (let i = 0; i < 5; i += 1) results.push(await l.acquire('a', old, c.sleep, c.now));
      expect(results.slice(0, 4)).toEqual([null, null, null, null]);
      expect(results[4]).toMatch(/This organization is sending a lot of requests/);
    });

    it('with the new default wait, even a caller with no run deadline waits out one full window instead of refusing', async () => {
      const c = clock();
      const l = new AiModelLimiter(slidingWindow(c) as never);
      for (let i = 0; i < 6; i += 1) expect(await l.acquire('a', defaults, c.sleep, c.now)).toBeNull();
      expect(await l.acquire('a', defaults, c.sleep, c.now)).toBeNull(); // the 7th waits about a minute
      expect(c.now()).toBeGreaterThan(55_000);
      expect(c.now()).toBeLessThan(70_000);
    });

    it('a hard stop is only for a wait that would pass the run deadline', async () => {
      const c = clock();
      const l = new AiModelLimiter(slidingWindow(c) as never);
      const deadlineAt = c.now() + 30_000; // the run will be abandoned in 30 seconds, before a slot frees
      for (let i = 0; i < 6; i += 1) expect(await l.acquire('a', defaults, c.sleep, c.now, deadlineAt)).toBeNull();
      const refused = await l.acquire('a', defaults, c.sleep, c.now, deadlineAt);
      expect(refused).toMatch(/This organization is sending a lot of requests/);
      expect(c.now()).toBeLessThanOrEqual(31_000); // it gave up at the deadline, not later
    });

    it('a busy shared quota is also waited out until the run deadline', async () => {
      const c = clock();
      const w = slidingWindow(c);
      const l = new AiModelLimiter(w as never);
      for (let i = 0; i < 8; i += 1) await w.tryAcquire('ai:global', 8, 60_000); // other organizations fill the shared window
      expect(await l.acquire('a', defaults, c.sleep, c.now, c.now() + RUN_DEADLINE_MS)).toBeNull();
      expect(c.now()).toBeGreaterThan(55_000);
    });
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
