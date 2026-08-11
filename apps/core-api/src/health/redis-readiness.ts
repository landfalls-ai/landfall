import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { ReadinessCheck } from '@landfall/observability';
import { Redis } from 'ioredis';

/**
 * Redis reachability for `/health/ready` (issue #161).
 *
 * core-api holds no shared Redis handle — the realtime adapter, the SLO cache, the
 * voice retention sweep and the sign-in state store each open their own client. So
 * readiness opens its own too, mirroring the `lazyConnect` pattern those use, and
 * closes it on shutdown.
 *
 * `PING` rather than a connection-state flag: the failure this probe must catch is a
 * Redis that accepts the socket and then stops answering.
 */
@Injectable()
export class RedisReadinessCheck implements ReadinessCheck, OnModuleDestroy {
  readonly key = 'redis';

  private readonly logger = new Logger(RedisReadinessCheck.name);
  private client?: Redis;

  constructor(private readonly config: AppConfigService) {}

  /**
   * Created on first probe, not in the constructor.
   *
   * Every integration spec that boots the app would otherwise open a Redis socket
   * whether or not it ever probes readiness, and Jest exits non-zero on handles that
   * outlive the run (the same reasoning as `SloBurnRateCache`).
   */
  private get redis(): Redis {
    if (!this.client) {
      this.client = new Redis(this.config.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
      });
      // Without a listener, ioredis emits an unhandled 'error' and crashes the
      // process — the probe must report an outage, not become one.
      this.client.on('error', (e) => this.logger.warn(`readiness redis error: ${e.message}`));
    }
    return this.client;
  }

  async probe(): Promise<void> {
    await this.redis.ping();
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client) return; // never probed — nothing to close
    try {
      await this.client.quit();
    } catch {
      /* shutting down anyway */
    }
  }
}
