// resolve-kv.spec.ts — the three selector outcomes (pluggable-core T044,
// plugin-contract §3): redis, memory, and an unknown value that must fail
// closed naming the variable and its accepted values.
import type { Redis } from 'ioredis';
import type { AppConfigService } from '@landfall/config';
import { InMemoryDistributedLock, InMemoryKeyValueStore, InMemoryPubSub } from '@landfall/kv';
import { RedisDistributedLock } from './redis-lock';
import { RedisKeyValueStore } from './redis-kv';
import { RedisPubSub } from './redis-pubsub';
import { resolveKv } from './resolve-kv';

const config = (kvStore: string, nodeEnv = 'test') =>
  ({ kvStore, nodeEnv }) as unknown as Pick<AppConfigService, 'kvStore' | 'nodeEnv'>;

describe('resolveKv', () => {
  it('redis: builds the Redis implementations over the client the factory supplies, calling it once', () => {
    const client = { duplicate: jest.fn() } as unknown as Redis;
    const factory = jest.fn(() => client);
    const resolved = resolveKv(config('redis'), factory);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(resolved.kv).toBeInstanceOf(RedisKeyValueStore);
    expect(resolved.lock).toBeInstanceOf(RedisDistributedLock);
    expect(resolved.pubsub).toBeInstanceOf(RedisPubSub);
    expect(resolved.kv.name).toBe('redis');
  });

  it('memory: builds the in-memory implementations without touching the client factory', () => {
    const factory = jest.fn(() => {
      throw new Error('must not be called');
    });
    const resolved = resolveKv(config('memory'), factory);
    expect(factory).not.toHaveBeenCalled();
    expect(resolved.kv).toBeInstanceOf(InMemoryKeyValueStore);
    expect(resolved.lock).toBeInstanceOf(InMemoryDistributedLock);
    expect(resolved.pubsub).toBeInstanceOf(InMemoryPubSub);
  });

  it('memory under NODE_ENV=production refuses to construct', () => {
    expect(() => resolveKv(config('memory', 'production'), () => ({}) as Redis)).toThrow(
      /must never be used in production/,
    );
  });

  it('unknown value: throws naming KV_STORE and the accepted values, never falls back', () => {
    const factory = jest.fn();
    expect(() => resolveKv(config('dynamo'), factory)).toThrow(/KV_STORE="dynamo".*redis, memory/);
    expect(factory).not.toHaveBeenCalled();
  });
});
