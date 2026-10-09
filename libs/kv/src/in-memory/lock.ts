// in-memory/lock.ts — DistributedLock over a Map (pluggable-core T041).
// Two instances constructed over the same `InMemoryLockBackend` stand in for
// two processes sharing one Redis, which is what the conformance suite's
// mutual-exclusion check needs. Release is compare-and-delete on the token.
import { randomUUID } from 'node:crypto';
import { assertNotProduction } from '@landfall/config';
import { type Clock, systemClock } from '../clock';
import type { DistributedLock, LockHandle } from '../ports';

interface Held {
  token: string;
  expiresAt: number;
}

/** The shared state of every lock instance built over it. */
export class InMemoryLockBackend {
  readonly held = new Map<string, Held>();
}

export interface InMemoryLockOptions {
  clock?: Clock;
  backend?: InMemoryLockBackend;
  nodeEnv?: string;
}

export class InMemoryDistributedLock implements DistributedLock {
  readonly name = 'memory';
  readonly backend: InMemoryLockBackend;
  private readonly clock: Clock;

  constructor(options: InMemoryLockOptions = {}) {
    assertNotProduction('InMemoryDistributedLock', options.nodeEnv ?? process.env.NODE_ENV);
    this.clock = options.clock ?? systemClock;
    this.backend = options.backend ?? new InMemoryLockBackend();
  }

  async tryAcquire(key: string, ttlMs: number): Promise<LockHandle | null> {
    const now = this.clock.now();
    const current = this.backend.held.get(key);
    if (current && current.expiresAt > now) return null;
    const handle: LockHandle = { key, token: randomUUID(), expiresAt: now + ttlMs };
    this.backend.held.set(key, { token: handle.token, expiresAt: handle.expiresAt });
    return handle;
  }

  async release(handle: LockHandle): Promise<void> {
    const current = this.backend.held.get(handle.key);
    if (current && current.token === handle.token) this.backend.held.delete(handle.key);
  }
}
