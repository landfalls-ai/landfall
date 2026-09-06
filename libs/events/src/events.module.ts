import { Global, Module } from '@nestjs/common';
import { PersistenceModule } from '@landfall/persistence';
import { NatsEventBus } from './nats-event-bus';
import { OutboxService } from './outbox.service';
import { OutboxRelayWorker } from './outbox-relay.worker';

/**
 * Global events backbone module.
 *
 * Provides the NATS JetStream bus plus the transactional outbox. Imported once
 * at the application root; because it is `@Global`, feature modules inject
 * {@link NatsEventBus} / {@link OutboxService} without re-importing.
 *
 * Pluggable-core T033 (research.md R8): `CqrsModule` is no longer imported or
 * exported here. Nothing in the codebase ever registered a command/query/event
 * handler through it; the event-sourced core is the timeline plus hand-written
 * reactors, which needs no runtime bus from `@nestjs/cqrs`.
 */
@Global()
@Module({
  imports: [PersistenceModule],
  providers: [NatsEventBus, OutboxService, OutboxRelayWorker],
  exports: [NatsEventBus, OutboxService],
})
export class EventsModule {}
