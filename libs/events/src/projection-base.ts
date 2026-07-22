import { Logger } from '@nestjs/common';
import { type IEventHandler } from '@nestjs/cqrs';
import { type DomainEvent } from './domain-event';

/**
 * Base class for read-model projection handlers.
 *
 * Concrete projections extend this and implement {@link project}. They keep a
 * read model in sync by consuming {@link DomainEvent}s off the bus. Because the
 * bus is at-least-once, {@link project} MUST be idempotent (dedupe on
 * `event.id` or `tenantId + streamKey + seq`).
 *
 * TODO: concrete projections live in feature code — e.g. the incident timeline
 * projection is implemented in T071 (`@landfall/incidents`), not here.
 */
export abstract class ProjectionBase<TPayload = Record<string, unknown>>
  implements IEventHandler<DomainEvent<TPayload>>
{
  protected readonly logger = new Logger(this.constructor.name);

  /** CQRS entrypoint — delegates to the idempotent {@link project} hook. */
  async handle(event: DomainEvent<TPayload>): Promise<void> {
    await this.project(event);
  }

  /**
   * Apply `event` to the read model. Implementations must be idempotent.
   */
  protected abstract project(event: DomainEvent<TPayload>): Promise<void>;
}
