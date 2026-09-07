// resolve-event-bus.spec.ts — the EventBus resolver's fail-closed contract
// (pluggable-core T049, contracts/plugin-contract.md §3), without the DI graph.
import type { AppConfigService } from '@landfall/config';
import { InMemoryEventBus } from './in-memory-event-bus';
import type { NatsEventBus } from './nats-event-bus';
import { resolveEventBus } from './resolve-event-bus';

function config(eventBus: string, nodeEnv = 'test'): AppConfigService {
  return { eventBus, nodeEnv } as unknown as AppConfigService;
}

describe('resolveEventBus', () => {
  it('`nats` returns the NatsEventBus instance the module constructed', () => {
    const nats = { name: 'nats' } as unknown as NatsEventBus;
    expect(resolveEventBus(config('nats'), nats)).toBe(nats);
  });

  it('`nats` without a constructed NatsEventBus fails loudly rather than returning nothing', () => {
    expect(() => resolveEventBus(config('nats'), null)).toThrow(/EVENT_BUS=nats/);
  });

  it('`memory` builds an InMemoryEventBus and never needs the NATS instance', () => {
    const bus = resolveEventBus(config('memory'), null);
    expect(bus).toBeInstanceOf(InMemoryEventBus);
    expect(bus.name).toBe('memory');
  });

  it('`memory` under NODE_ENV=production refuses (contract §5)', () => {
    expect(() => resolveEventBus(config('memory', 'production'), null)).toThrow(/must never be used in production/);
  });

  it('an unknown value names the variable and the accepted values', () => {
    expect(() => resolveEventBus(config('kafka'), null)).toThrow(/EVENT_BUS="kafka".*nats, memory/);
  });
});
