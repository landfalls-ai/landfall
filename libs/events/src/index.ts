// @landfall/events — internal event backbone: domain-event envelope, NATS JetStream
// bus, transactional outbox, and CQRS wiring for projection handlers.
// Implements Phase 2 Foundational task T019 (see specs/001-base-infrastructure).

export {
  subjectForEvent,
  type ActorType,
  type DomainEvent,
} from './domain-event';
export {
  NatsEventBus,
  type DurableEventHandler,
  type EventHandler,
} from './nats-event-bus';
export { OutboxRelayWorker } from './outbox-relay.worker';
export { OutboxService } from './outbox.service';
export { ProjectionBase } from './projection-base';
export { EventsModule } from './events.module';

// Re-export the CQRS toolkit so feature code builds command/query/event and
// projection handlers without importing @nestjs/cqrs directly.
export * from '@nestjs/cqrs';
