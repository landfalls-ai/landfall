// kv.module.ts — DI wiring for the Redis triad (pluggable-core T044). Global,
// so any module can inject KV_STORE / DISTRIBUTED_LOCK / PUB_SUB / REDIS_CLIENT
// by token once the orchestrator mounts this module in the root modules
// (T045/T046 — deliberately NOT registered anywhere yet).
//
// REDIS_CLIENT is `null` under `KV_STORE=memory`: nothing in that mode may
// open a socket, and a raw-client keeper (Socket.IO adapter, the Emitter
// sites) that injects it must handle the null explicitly rather than find a
// client that silently connects to nothing.
import { Global, Inject, Module, OnModuleDestroy, type Provider } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { AppConfigService } from '@landfall/config';
import { DISTRIBUTED_LOCK, KV_STORE, PUB_SUB, REDIS_CLIENT } from '@landfall/kv';
import { closeRedisClient, createRedisClient } from './redis-client.provider';
import { type ResolvedKv, resolveKv } from './resolve-kv';
import { AGENT_JOB_QUEUE, AgentJobQueue, InMemoryAgentJobListStore, RedisAgentJobListStore } from './agent-job-queue';

/** Module-internal: the resolver's whole result, so the three ports share one resolution. */
const RESOLVED_KV = Symbol('RESOLVED_KV');

const providers: Provider[] = [
  {
    provide: REDIS_CLIENT,
    useFactory: (config: AppConfigService): Redis | null =>
      config.kvStore === 'redis' ? createRedisClient(config.redisUrl) : null,
    inject: [AppConfigService],
  },
  {
    provide: RESOLVED_KV,
    useFactory: (config: AppConfigService, client: Redis | null): ResolvedKv =>
      resolveKv(config, () => {
        if (!client) throw new Error('KV_STORE=redis but no REDIS_CLIENT was provided');
        return client;
      }),
    inject: [AppConfigService, REDIS_CLIENT],
  },
  { provide: KV_STORE, useFactory: (r: ResolvedKv) => r.kv, inject: [RESOLVED_KV] },
  { provide: DISTRIBUTED_LOCK, useFactory: (r: ResolvedKv) => r.lock, inject: [RESOLVED_KV] },
  { provide: PUB_SUB, useFactory: (r: ResolvedKv) => r.pubsub, inject: [RESOLVED_KV] },
  // specs/20261003-020000-k8s-cluster-agent (S6): the cluster agent work queue. Its lists are
  // the one raw-client operation it needs, which is why it is built here; records, results
  // and wake-ups go through the ports above.
  {
    provide: AGENT_JOB_QUEUE,
    useFactory: (client: Redis | null, r: ResolvedKv) =>
      new AgentJobQueue(client ? new RedisAgentJobListStore(client) : new InMemoryAgentJobListStore(), r.kv, r.pubsub),
    inject: [REDIS_CLIENT, RESOLVED_KV],
  },
];

@Global()
@Module({
  providers,
  exports: [REDIS_CLIENT, KV_STORE, DISTRIBUTED_LOCK, PUB_SUB, AGENT_JOB_QUEUE],
})
export class KvModule implements OnModuleDestroy {
  constructor(
    @Inject(RESOLVED_KV) private readonly resolved: ResolvedKv,
    @Inject(REDIS_CLIENT) private readonly client: Redis | null,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.resolved.close();
    await closeRedisClient(this.client);
  }
}
