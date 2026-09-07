// in-memory/pubsub.ts — PubSub fan-out inside one process (pluggable-core T041).
// Delivery is synchronous per handler; a throwing handler never stops the
// others (Redis would deliver each independently too).
import { assertNotProduction } from '@landfall/config';
import type { PubSub, Unsubscribe } from '../ports';

type Handler = (message: string) => void;

export interface InMemoryPubSubOptions {
  nodeEnv?: string;
}

export class InMemoryPubSub implements PubSub {
  readonly name = 'memory';
  private readonly channels = new Map<string, Set<Handler>>();

  constructor(options: InMemoryPubSubOptions = {}) {
    assertNotProduction('InMemoryPubSub', options.nodeEnv ?? process.env.NODE_ENV);
  }

  async publish(channel: string, message: string): Promise<void> {
    const handlers = this.channels.get(channel);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      try {
        handler(message);
      } catch {
        /* one subscriber's failure is not another's */
      }
    }
  }

  async subscribe(channel: string, handler: Handler): Promise<Unsubscribe> {
    let handlers = this.channels.get(channel);
    if (!handlers) {
      handlers = new Set();
      this.channels.set(channel, handlers);
    }
    handlers.add(handler);
    return async () => {
      const current = this.channels.get(channel);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) this.channels.delete(channel);
    };
  }
}
