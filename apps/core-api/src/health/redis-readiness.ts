import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '@landfall/kv';
import { ReadinessCheck } from '@landfall/observability';

/**
 * Redis reachability for `/health/ready` (issue #161).
 *
 * Pluggable-core T045: probes the process's ONE shared `REDIS_CLIENT` (the
 * client the throttler, the sign-in state store, the edge presence hash and
 * the realtime emitter all use) rather than a private handle of its own —
 * so what readiness reports is the reachability of the connection requests
 * actually ride on. The shared client is lazy (`lazyConnect: true`), and a
 * `PING` on a never-connected client opens the socket, so the first probe
 * connects exactly as the old private handle did; retries are bounded
 * (`maxRetriesPerRequest: 2`, one more than the previous private client's 1),
 * so a dead Redis still fails the probe within a few hundred milliseconds.
 *
 * `PING` rather than a connection-state flag: the failure this probe must
 * catch is a Redis that accepts the socket and then stops answering.
 *
 * `KV_STORE=memory` provides no client, and then Redis is genuinely not a
 * dependency of this process: the probe resolves. Reporting "down" for a
 * backend the process was configured not to use would drain a replica for
 * nothing.
 */
@Injectable()
export class RedisReadinessCheck implements ReadinessCheck {
  readonly key = 'redis';

  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis | null) {}

  async probe(): Promise<void> {
    if (!this.client) return;
    await this.client.ping();
  }
}
