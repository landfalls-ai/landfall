// resolve-kv.ts — the KV_STORE selector's resolver (pluggable-core T044;
// contracts/plugin-contract.md §3): a plain function, unit-testable without
// the DI graph. Reads `config.kvStore`; `redis` builds the three Redis
// implementations over the one shared client the factory supplies; `memory`
// builds the in-memory ones (whose constructors refuse `NODE_ENV=production`);
// anything else throws naming the variable and its accepted values — never a
// silent fallback.
import type { Redis } from 'ioredis';
import type { AppConfigService } from '@landfall/config';
import {
  type DistributedLock,
  InMemoryDistributedLock,
  InMemoryKeyValueStore,
  InMemoryPubSub,
  type KeyValueStore,
  type PubSub,
} from '@landfall/kv';
import { RedisDistributedLock } from './redis-lock';
import { RedisKeyValueStore } from './redis-kv';
import { RedisPubSub } from './redis-pubsub';

export const KV_STORE_VALUES = ['redis', 'memory'] as const;

export interface ResolvedKv {
  readonly kv: KeyValueStore;
  readonly lock: DistributedLock;
  readonly pubsub: PubSub;
  /** Releases what the implementations own beyond the shared client (the pub/sub subscriber). */
  close(): Promise<void>;
}

export function resolveKv(
  config: Pick<AppConfigService, 'kvStore' | 'nodeEnv'>,
  redisClientFactory: () => Redis,
): ResolvedKv {
  const selected: string = config.kvStore;
  switch (selected) {
    case 'redis': {
      const client = redisClientFactory();
      const pubsub = new RedisPubSub(client);
      return {
        kv: new RedisKeyValueStore(client),
        lock: new RedisDistributedLock(client),
        pubsub,
        close: () => pubsub.close(),
      };
    }
    case 'memory':
      return {
        kv: new InMemoryKeyValueStore({ nodeEnv: config.nodeEnv }),
        lock: new InMemoryDistributedLock({ nodeEnv: config.nodeEnv }),
        pubsub: new InMemoryPubSub({ nodeEnv: config.nodeEnv }),
        close: async () => undefined,
      };
    default:
      throw new Error(
        `KV_STORE=${JSON.stringify(selected)} is not a supported key-value store; accepted values: ${KV_STORE_VALUES.join(', ')}`,
      );
  }
}
