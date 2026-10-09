// in-memory.conformance.spec.ts — runs the shared kv conformance battery
// (../conformance/kv-conformance.ts) against the in-memory implementations, a
// thin adapter over a ManualClock so TTL checks need no real waiting.
import { randomUUID } from 'node:crypto';
import { ManualClock } from '../src/clock';
import { InMemoryKeyValueStore } from '../src/in-memory/kv';
import { InMemoryDistributedLock } from '../src/in-memory/lock';
import { InMemoryPubSub } from '../src/in-memory/pubsub';
import { runKvConformance, type KvConformanceHarness } from '../conformance/kv-conformance';

const clock = new ManualClock();
const lock = new InMemoryDistributedLock({ clock });

const harness: KvConformanceHarness = {
  kv: new InMemoryKeyValueStore({ clock }),
  lock,
  secondLock: new InMemoryDistributedLock({ clock, backend: lock.backend }),
  pubsub: new InMemoryPubSub(),
  advance: (ms) => clock.advance(ms),
  freshKey: () => `conf:${randomUUID()}`,
};

runKvConformance(() => harness);

describe('in-memory kv specifics', () => {
  it('every in-memory implementation refuses to construct under NODE_ENV=production', () => {
    expect(() => new InMemoryKeyValueStore({ nodeEnv: 'production' })).toThrow(/must never be used in production/);
    expect(() => new InMemoryDistributedLock({ nodeEnv: 'production' })).toThrow(/must never be used in production/);
    expect(() => new InMemoryPubSub({ nodeEnv: 'production' })).toThrow(/must never be used in production/);
  });

  it('two locks over different backends do not see each other (no accidental global state)', async () => {
    const a = new InMemoryDistributedLock({ clock });
    const b = new InMemoryDistributedLock({ clock });
    const key = `iso:${randomUUID()}`;
    expect(await a.tryAcquire(key, 1_000)).not.toBeNull();
    expect(await b.tryAcquire(key, 1_000)).not.toBeNull();
  });

  it('a throwing subscriber does not stop delivery to the others', async () => {
    const pubsub = new InMemoryPubSub();
    const got: string[] = [];
    await pubsub.subscribe('c', () => {
      throw new Error('boom');
    });
    await pubsub.subscribe('c', (m) => got.push(m));
    await pubsub.publish('c', 'x');
    expect(got).toEqual(['x']);
  });
});
