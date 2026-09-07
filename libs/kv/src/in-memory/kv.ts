// in-memory/kv.ts — KeyValueStore over a Map (pluggable-core T041).
// TTL is a timestamp checked on every read, so nothing schedules a timer.
// Never fails: fail-open is the Redis implementation's concern.
import { assertNotProduction } from '@landfall/config';
import { type Clock, systemClock } from '../clock';
import type { KeyValueStore, KvCapabilities } from '../ports';

interface Entry {
  value: string;
  expiresAt?: number;
}

export interface InMemoryKvOptions {
  clock?: Clock;
  /** Defaults to `process.env.NODE_ENV`; overridable for the guard's own test. */
  nodeEnv?: string;
}

export class InMemoryKeyValueStore implements KeyValueStore {
  readonly name = 'memory';
  private readonly entries = new Map<string, Entry>();
  private readonly clock: Clock;

  constructor(options: InMemoryKvOptions = {}) {
    assertNotProduction('InMemoryKeyValueStore', options.nodeEnv ?? process.env.NODE_ENV);
    this.clock = options.clock ?? systemClock;
  }

  capabilities(): KvCapabilities {
    return { ttl: true, atomicIncr: true };
  }

  private live(key: string): Entry | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== undefined && entry.expiresAt <= this.clock.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  async get(key: string): Promise<string | null> {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    this.entries.set(key, {
      value,
      expiresAt: ttlMs === undefined ? undefined : this.clock.now() + ttlMs,
    });
  }

  async del(key: string): Promise<void> {
    this.entries.delete(key);
  }

  /** Synchronous body, so concurrent callers in one process serialize naturally. */
  async incr(key: string, ttlMs?: number): Promise<number> {
    const entry = this.live(key);
    const current = entry ? Number(entry.value) : 0;
    const next = (Number.isFinite(current) ? current : 0) + 1;
    if (entry) {
      entry.value = String(next);
    } else {
      this.entries.set(key, {
        value: String(next),
        expiresAt: ttlMs === undefined ? undefined : this.clock.now() + ttlMs,
      });
    }
    return next;
  }

  async expire(key: string, ttlMs: number): Promise<void> {
    const entry = this.live(key);
    if (entry) entry.expiresAt = this.clock.now() + ttlMs;
  }
}
