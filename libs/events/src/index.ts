// @landfall/events — internal event backbone: domain-event envelope, NATS JetStream
// bus, and transactional outbox.
// Implements Phase 2 Foundational task T019 (see specs/001-base-infrastructure).
// Pluggable-core T033 (research.md R8) removed the `@nestjs/cqrs` re-exports and
// the never-subclassed `ProjectionBase`: the CQRS *pattern* (timeline as truth,
// hand-written reactors) stays; the package was dead scaffolding in every image.

export {
  subjectForEvent,
  type ActorType,
  type DomainEvent,
} from './domain-event';
export {
  EVENT_BUS,
  EventBusUnavailableError,
  type DurableEventHandler,
  type DurableSubscribeOptions,
  type EventBus,
  type EventBusCapabilities,
  type EventHandler,
} from './event-bus';
export { InMemoryEventBroker, InMemoryEventBus, subjectMatches } from './in-memory-event-bus';
export { NatsEventBus } from './nats-event-bus';
export { EVENT_BUS_VALUES, resolveEventBus } from './resolve-event-bus';
export { OutboxRelayWorker } from './outbox-relay.worker';
export { OutboxService } from './outbox.service';
export { EventsModule } from './events.module';
