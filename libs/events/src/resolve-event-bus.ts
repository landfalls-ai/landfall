// resolve-event-bus.ts — the EventBus resolver (pluggable-core T049,
// contracts/plugin-contract.md §3): a plain function over the `EVENT_BUS`
// selector, unit-testable without the DI graph, failing closed on anything it
// does not recognise.
import type { AppConfigService } from '@landfall/config';
import type { EventBus } from './event-bus';
import { InMemoryEventBus } from './in-memory-event-bus';
import type { NatsEventBus } from './nats-event-bus';

export const EVENT_BUS_VALUES = ['nats', 'memory'] as const;

/**
 * `nats` (the default, today's behaviour) returns the NATS instance the module
 * constructed; `memory` builds an {@link InMemoryEventBus}. `nats` is `null`
 * when the module declined to construct it (selector not `nats`), so a
 * mismatch between the two is reported rather than papered over.
 */
export function resolveEventBus(config: AppConfigService, nats: NatsEventBus | null): EventBus {
  const selected: string = config.eventBus;
  switch (selected) {
    case 'nats':
      if (!nats) {
        throw new Error('EVENT_BUS=nats but no NatsEventBus was provided to resolveEventBus');
      }
      return nats;
    case 'memory':
      return new InMemoryEventBus(config.nodeEnv);
    default:
      throw new Error(
        `EVENT_BUS=${JSON.stringify(selected)} is not a known event bus; accepted values: ${EVENT_BUS_VALUES.join(', ')}`,
      );
  }
}
