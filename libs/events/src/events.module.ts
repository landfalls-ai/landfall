import { Global, Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PersistenceModule } from '@landfall/persistence';
import { NatsEventBus } from './nats-event-bus';
import { OutboxService } from './outbox.service';
import { OutboxRelayWorker } from './outbox-relay.worker';

/**
 * Global events backbone module.
 *
 * Wires the CQRS runtime (so feature modules can register command/query/event
 * handlers and projection builders) and provides the NATS JetStream bus plus
 * the transactional outbox. Imported once at the application root; because it
 * is `@Global`, feature modules inject {@link NatsEventBus} / {@link OutboxService}
 * without re-importing.
 */
@Global()
@Module({
  imports: [CqrsModule, PersistenceModule],
  providers: [NatsEventBus, OutboxService, OutboxRelayWorker],
  exports: [NatsEventBus, OutboxService, CqrsModule],
})
export class EventsModule {}
