// ports.ts — the Redis triad as three ports (pluggable-core Phase 1,
// research.md R9, contracts/phase-1-ports.md, contracts/plugin-contract.md §1).
//
// Pure TypeScript: no @nestjs import here. The tokens are plain Symbols so
// core-api's DI wiring (apps/core-api/src/kv/kv.module.ts) can import them from
// this lib and any other consumer can inject by token without depending on a
// concrete class. REDIS_CLIENT is declared here too — the Redis implementations
// live in core-api (they need ioredis), but the raw-client keepers R9 lists
// (Socket.IO adapter, the Emitter sites) must inject the same token.
//
// Fail-open is a property of the PRODUCTION (Redis) implementations, not of the
// port: on a backend error `get` resolves `null`, writes resolve, `tryAcquire`
// resolves `null`, and the implementation logs once per outage (data-model.md
// Phase 1 shapes — today's behaviour at every migrated site). The in-memory
// implementations never fail. `KvUnavailableError` exists for an implementation
// that is explicitly configured fail-closed (a caller that must distinguish
// "missing" from "backend down", the edge short-link store's 503 today).

export interface KvCapabilities {
  /** Keys can carry a TTL (`set(..., ttlMs)`, `expire`). */
  readonly ttl: boolean;
  /** `incr` is atomic across concurrent callers sharing the backend. */
  readonly atomicIncr: boolean;
}

export interface KeyValueStore {
  readonly name: string;
  capabilities(): KvCapabilities;
  /** Resolves `null` when the key is missing or expired. */
  get(key: string): Promise<string | null>;
  /** Overwrites; `ttlMs` (when given) replaces any existing expiry. */
  set(key: string, value: string, ttlMs?: number): Promise<void>;
  del(key: string): Promise<void>;
  /**
   * Atomic increment, resolving the new value. When `ttlMs` is given it is
   * applied only on the FIRST hit of a fresh key (the value became 1) — the
   * fixed-window semantics of `RedisThrottlerStorage`'s `INCREMENT_SCRIPT`,
   * so a window's expiry is never pushed out by later hits.
   */
  incr(key: string, ttlMs?: number): Promise<number>;
  /** Sets/replaces the expiry of an existing key; a no-op on a missing key. */
  expire(key: string, ttlMs: number): Promise<void>;
}

export interface LockHandle {
  readonly key: string;
  /** Random per-acquisition token; `release` is compare-and-delete on it. */
  readonly token: string;
  /** Epoch ms after which the backend may hand the key to someone else. */
  readonly expiresAt: number;
}

export interface DistributedLock {
  readonly name: string;
  /** Resolves a handle when this caller now holds `key`, `null` when someone else does. */
  tryAcquire(key: string, ttlMs: number): Promise<LockHandle | null>;
  /** Releases only if the backend still holds `handle.token`; a stale handle is a no-op. */
  release(handle: LockHandle): Promise<void>;
}

export type Unsubscribe = () => Promise<void>;

export interface PubSub {
  readonly name: string;
  publish(channel: string, message: string): Promise<void>;
  /** Every subscriber of `channel` receives every message published after it subscribed. */
  subscribe(channel: string, handler: (message: string) => void): Promise<Unsubscribe>;
}

/** Thrown only by an implementation configured fail-closed; fail-open ones never throw it. */
export class KvUnavailableError extends Error {
  constructor(
    readonly operation: string,
    cause?: unknown,
  ) {
    super(`kv backend unavailable during ${operation}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'KvUnavailableError';
  }
}

export const KV_STORE = Symbol('KV_STORE');
export const DISTRIBUTED_LOCK = Symbol('DISTRIBUTED_LOCK');
export const PUB_SUB = Symbol('PUB_SUB');
/** The one shared ioredis client per process (`null` when `KV_STORE=memory`). */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');
