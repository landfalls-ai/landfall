// kv-conformance.ts — the implementation-agnostic battery for the three ports
// (pluggable-core T042; contracts/phase-1-ports.md's Conformance line and
// contracts/plugin-contract.md §7). One `it()` per behaviour. Runs against the
// in-memory implementations in this lib's own Jest project
// (test/in-memory.conformance.spec.ts) and against the Redis ones in core-api's
// Testcontainers suite (redis-kv-conformance.integration-spec.ts).
//
// Import from the concrete modules, not the package barrel — the barrel
// re-exports this file, so importing it here would be circular.
import type { DistributedLock, KeyValueStore, PubSub } from '../src/ports';

export interface KvConformanceHarness {
  readonly kv: KeyValueStore;
  readonly lock: DistributedLock;
  readonly pubsub: PubSub;
  /** A second lock instance over the SAME backend (another process, in effect). */
  readonly secondLock?: DistributedLock;
  /**
   * Move the implementation's clock forward. When absent the suite uses real
   * short TTLs and waits — the only option against a real backend.
   */
  advance?(ms: number): void | Promise<void>;
  /** A key nothing else has touched — a new one per call. */
  freshKey(): string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Poll `predicate` until true or `timeoutMs` elapses (pub/sub delivery is async on Redis). */
async function until(predicate: () => boolean, timeoutMs = 2_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(10);
  }
  return predicate();
}

/**
 * Capability-declared skip (plugin-contract §7). The harness is resolved
 * lazily inside each `it()`, so the decision cannot be made at define time
 * with `it.skip`; the test passes vacuously and says so on stderr instead.
 * An implementation that DECLARES the capability and does not deliver fails.
 */
function notDeclared(capability: string): void {
  console.warn(`kv conformance: implementation does not declare capability ${capability}; behaviour not asserted`);
}

export function runKvConformance(getHarness: () => Promise<KvConformanceHarness> | KvConformanceHarness): void {
  const harness = async (): Promise<KvConformanceHarness> => getHarness();

  /** A TTL the suite can wait past: 10s of virtual time when `advance` exists, 60ms real otherwise. */
  const ttlFor = (h: KvConformanceHarness) => (h.advance ? 10_000 : 60);
  const pastTtl = async (h: KvConformanceHarness, ttlMs: number) => {
    if (h.advance) await h.advance(ttlMs + 1);
    else await sleep(ttlMs + 60);
  };

  describe('KeyValueStore conformance', () => {
    it('declares a name and its capabilities', async () => {
      const { kv } = await harness();
      expect(typeof kv.name).toBe('string');
      expect(kv.name.length).toBeGreaterThan(0);
      const caps = kv.capabilities();
      expect(typeof caps.ttl).toBe('boolean');
      expect(typeof caps.atomicIncr).toBe('boolean');
    });

    it('get() of a never-written key resolves null', async () => {
      const { kv, freshKey } = await harness();
      expect(await kv.get(freshKey())).toBeNull();
    });

    it('set() then get() round-trips the value; a second set() overwrites', async () => {
      const { kv, freshKey } = await harness();
      const key = freshKey();
      await kv.set(key, 'one');
      expect(await kv.get(key)).toBe('one');
      await kv.set(key, 'two');
      expect(await kv.get(key)).toBe('two');
    });

    it('del() removes the key and is a no-op on a missing key', async () => {
      const { kv, freshKey } = await harness();
      const key = freshKey();
      await kv.set(key, 'v');
      await kv.del(key);
      expect(await kv.get(key)).toBeNull();
      await expect(kv.del(key)).resolves.toBeUndefined();
    });

    it('a key set with a TTL is readable before and null after expiry', async () => {
      const h = await harness();
      if (!h.kv.capabilities().ttl) return notDeclared('ttl');
      const key = h.freshKey();
      const ttl = ttlFor(h);
      await h.kv.set(key, 'ephemeral', ttl);
      expect(await h.kv.get(key)).toBe('ephemeral');
      await pastTtl(h, ttl);
      expect(await h.kv.get(key)).toBeNull();
    });

    it('expire() applies a TTL to an existing key and is a no-op on a missing one', async () => {
      const h = await harness();
      if (!h.kv.capabilities().ttl) return notDeclared('ttl');
      const key = h.freshKey();
      const ttl = ttlFor(h);
      await h.kv.set(key, 'v');
      await h.kv.expire(key, ttl);
      expect(await h.kv.get(key)).toBe('v');
      await pastTtl(h, ttl);
      expect(await h.kv.get(key)).toBeNull();
      await expect(h.kv.expire(h.freshKey(), ttl)).resolves.toBeUndefined();
    });

    it('incr() starts a missing key at 1 and counts up', async () => {
      const { kv, freshKey } = await harness();
      const key = freshKey();
      expect(await kv.incr(key)).toBe(1);
      expect(await kv.incr(key)).toBe(2);
      expect(await kv.get(key)).toBe('2');
    });

    it('incr() is atomic: 50 concurrent increments land on exactly 50', async () => {
      const h = await harness();
      if (!h.kv.capabilities().atomicIncr) return notDeclared('atomicIncr');
      const key = h.freshKey();
      const results = await Promise.all(Array.from({ length: 50 }, () => h.kv.incr(key)));
      expect(new Set(results).size).toBe(50);
      expect(Math.max(...results)).toBe(50);
      expect(await h.kv.get(key)).toBe('50');
    });

    it('incr() with a TTL sets the expiry on the first hit only', async () => {
      const h = await harness();
      if (!h.kv.capabilities().ttl) return notDeclared('ttl');
      const key = h.freshKey();
      const ttl = ttlFor(h);
      await h.kv.incr(key, ttl);
      await h.kv.incr(key, ttl * 10); // must NOT push the expiry out
      await pastTtl(h, ttl);
      expect(await h.kv.get(key)).toBeNull();
    });
  });

  describe('DistributedLock conformance', () => {
    it('tryAcquire() on a free key resolves a handle for that key with a future expiry', async () => {
      const { lock, freshKey } = await harness();
      const key = freshKey();
      const before = Date.now();
      const handle = await lock.tryAcquire(key, 5_000);
      expect(handle).not.toBeNull();
      expect(handle?.key).toBe(key);
      expect(typeof handle?.token).toBe('string');
      expect(handle?.expiresAt ?? 0).toBeGreaterThanOrEqual(before + 5_000 - 1);
    });

    it('a held key is refused to a second instance sharing the backend (mutual exclusion)', async () => {
      const h = await harness();
      const other = h.secondLock ?? h.lock;
      const key = h.freshKey();
      const held = await h.lock.tryAcquire(key, 5_000);
      expect(held).not.toBeNull();
      expect(await other.tryAcquire(key, 5_000)).toBeNull();
      expect(await h.lock.tryAcquire(key, 5_000)).toBeNull();
      await h.lock.release(held!);
    });

    it('release() frees the key so a second instance can acquire it', async () => {
      const h = await harness();
      const other = h.secondLock ?? h.lock;
      const key = h.freshKey();
      const held = await h.lock.tryAcquire(key, 5_000);
      await h.lock.release(held!);
      const next = await other.tryAcquire(key, 5_000);
      expect(next).not.toBeNull();
      expect(next?.token).not.toBe(held?.token);
      await other.release(next!);
    });

    it('release() with a stale token is a no-op: the current holder keeps the lock', async () => {
      const h = await harness();
      const other = h.secondLock ?? h.lock;
      const key = h.freshKey();
      const first = await h.lock.tryAcquire(key, 5_000);
      await h.lock.release(first!);
      const second = await other.tryAcquire(key, 5_000);
      expect(second).not.toBeNull();
      await h.lock.release(first!); // stale
      expect(await h.lock.tryAcquire(key, 5_000)).toBeNull();
      await other.release(second!);
      await expect(h.lock.release(first!)).resolves.toBeUndefined();
    });

    it('an expired lock can be acquired by another instance without a release', async () => {
      const h = await harness();
      const other = h.secondLock ?? h.lock;
      const key = h.freshKey();
      const ttl = ttlFor(h);
      expect(await h.lock.tryAcquire(key, ttl)).not.toBeNull();
      await pastTtl(h, ttl);
      const next = await other.tryAcquire(key, 5_000);
      expect(next).not.toBeNull();
      await other.release(next!);
    });
  });

  describe('PubSub conformance', () => {
    it('delivers a published message to every subscriber of the channel', async () => {
      const { pubsub, freshKey } = await harness();
      const channel = freshKey();
      const a: string[] = [];
      const b: string[] = [];
      const offA = await pubsub.subscribe(channel, (m) => a.push(m));
      const offB = await pubsub.subscribe(channel, (m) => b.push(m));
      await pubsub.publish(channel, 'hello');
      expect(await until(() => a.length === 1 && b.length === 1)).toBe(true);
      expect(a).toEqual(['hello']);
      expect(b).toEqual(['hello']);
      await offA();
      await offB();
    });

    it('does not deliver across channels', async () => {
      const { pubsub, freshKey } = await harness();
      const mine = freshKey();
      const theirs = freshKey();
      const got: string[] = [];
      const off = await pubsub.subscribe(mine, (m) => got.push(m));
      await pubsub.publish(theirs, 'not for you');
      await pubsub.publish(mine, 'for you');
      expect(await until(() => got.length === 1)).toBe(true);
      expect(got).toEqual(['for you']);
      await off();
    });

    it('unsubscribe stops delivery to that subscriber only', async () => {
      const { pubsub, freshKey } = await harness();
      const channel = freshKey();
      const kept: string[] = [];
      const dropped: string[] = [];
      const offKept = await pubsub.subscribe(channel, (m) => kept.push(m));
      const offDropped = await pubsub.subscribe(channel, (m) => dropped.push(m));
      await offDropped();
      await pubsub.publish(channel, 'after');
      expect(await until(() => kept.length === 1)).toBe(true);
      await sleep(50);
      expect(dropped).toEqual([]);
      await offKept();
    });

    it('publish() to a channel with no subscribers resolves', async () => {
      const { pubsub, freshKey } = await harness();
      await expect(pubsub.publish(freshKey(), 'void')).resolves.toBeUndefined();
    });
  });
}
