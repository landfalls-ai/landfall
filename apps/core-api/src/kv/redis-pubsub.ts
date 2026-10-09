// redis-pubsub.ts — PubSub over Redis (pluggable-core T043). Publishes on the
// shared REDIS_CLIENT; subscribes on a DEDICATED connection, because an ioredis
// client in subscriber mode accepts no other command. The subscriber is
// `client.duplicate()` (same URL and options, so `lazyConnect` carries over and
// the socket opens on the first `subscribe`), created lazily so a process that
// never subscribes never holds a second connection. Fail-open: a failed
// publish resolves and is logged once per outage; a failed subscribe still
// returns an unsubscribe function (the handler simply never fires).
import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { PubSub, Unsubscribe } from '@landfall/kv';
import { OutageLog } from './outage-log';
import { closeRedisClient } from './redis-client.provider';
import { errorMessage } from '../common/error-message';

type Handler = (message: string) => void;

export class RedisPubSub implements PubSub {
  readonly name = 'redis';
  private readonly channels = new Map<string, Set<Handler>>();
  private subscriber?: Redis;
  private readonly outage: OutageLog;

  constructor(
    private readonly client: Redis,
    private readonly logger: Logger = new Logger(RedisPubSub.name),
  ) {
    this.outage = new OutageLog(logger, 'redis pub/sub');
  }

  private subscriberClient(): Redis {
    if (!this.subscriber) {
      this.subscriber = this.client.duplicate();
      // The duplicate has its own event emitter; without a listener ioredis
      // would raise an unhandled 'error' for the subscriber socket too.
      this.subscriber.on('error', (e: Error) => this.outage.failed('subscriber connection', e));
      this.subscriber.on('message', (channel: string, message: string) => this.dispatch(channel, message));
    }
    return this.subscriber;
  }

  private dispatch(channel: string, message: string): void {
    const handlers = this.channels.get(channel);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      try {
        handler(message);
      } catch (e) {
        this.logger.warn(`pub/sub handler for ${channel} threw: ${errorMessage(e)}`);
      }
    }
  }

  async publish(channel: string, message: string): Promise<void> {
    try {
      await this.client.publish(channel, message);
      this.outage.succeeded();
    } catch (e) {
      this.outage.failed('publish', e);
    }
  }

  async subscribe(channel: string, handler: Handler): Promise<Unsubscribe> {
    let handlers = this.channels.get(channel);
    const first = !handlers;
    if (!handlers) {
      handlers = new Set();
      this.channels.set(channel, handlers);
    }
    handlers.add(handler);
    if (first) {
      try {
        await this.subscriberClient().subscribe(channel);
        this.outage.succeeded();
      } catch (e) {
        this.outage.failed('subscribe', e);
      }
    }
    return async () => {
      const current = this.channels.get(channel);
      if (!current) return;
      current.delete(handler);
      if (current.size > 0) return;
      this.channels.delete(channel);
      try {
        await this.subscriber?.unsubscribe(channel);
      } catch (e) {
        this.outage.failed('unsubscribe', e);
      }
    };
  }

  /** Closes the dedicated subscriber connection (the shared client is the module's to close). */
  async close(): Promise<void> {
    const subscriber = this.subscriber;
    this.subscriber = undefined;
    this.channels.clear();
    await closeRedisClient(subscriber);
  }
}
