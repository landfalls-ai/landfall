import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PersistenceModule } from '@landfall/persistence';
import { EVENT_BUS } from './event-bus';
import { NatsEventBus } from './nats-event-bus';
import { resolveEventBus } from './resolve-event-bus';
import { OutboxService } from './outbox.service';
import { OutboxRelayWorker } from './outbox-relay.worker';

/**
 * Global events backbone module.
 *
 * Provides the domain-event bus behind the {@link EVENT_BUS} port plus the
 * transactional outbox. Imported once at the application root; because it is
 * `@Global`, feature modules inject `EVENT_BUS` / {@link OutboxService}
 * without re-importing.
 *
 * Pluggable-core T049 (research.md R10): the bus is resolved by
 * {@link resolveEventBus} from the `EVENT_BUS` selector. `NatsEventBus`
 * connects eagerly in `onModuleInit`, so it is constructed ONLY when the
 * selector says `nats`; under `memory` the class token resolves to `null` and
 * no NATS connection is ever attempted. The class token stays provided and
 * exported for the importers that still inject it directly — they move to
 * `EVENT_BUS` in T050, after which the `nats`-only bridge below is the only
 * reason the class token exists.
 *
 * Pluggable-core T033 (research.md R8): `CqrsModule` is no longer imported or
 * exported here. Nothing in the codebase ever registered a command/query/event
 * handler through it; the event-sourced core is the timeline plus hand-written
 * reactors, which needs no runtime bus from `@nestjs/cqrs`.
 */
@Global()
@Module({
  imports: [PersistenceModule],
  providers: [
    {
      provide: NatsEventBus,
      useFactory: (config: AppConfigService): NatsEventBus | null =>
        config.eventBus === 'nats' ? new NatsEventBus(config) : null,
      inject: [AppConfigService],
    },
    { provide: EVENT_BUS, useFactory: resolveEventBus, inject: [AppConfigService, NatsEventBus] },
    OutboxService,
    OutboxRelayWorker,
  ],
  exports: [EVENT_BUS, NatsEventBus, OutboxService],
})
export class EventsModule {}
