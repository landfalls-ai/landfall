// event-bus.ts — the EventBus port (pluggable-core T048, research.md R10,
// contracts/phase-1-ports.md "EventBus", contracts/plugin-contract.md §1).
//
// Pure port file: no `@nestjs/*` import. The public surface is exactly what
// `NatsEventBus` exposed before this feature (publish / subscribe /
// subscribeDurable / assertReachable), plus the contract's `name` and
// `capabilities()` members and the typed error every implementation throws for
// "the backend is not there". The token is a bare Symbol, so this file needs
// no framework and stays importable from anywhere.
import { type DomainEvent } from './domain-event';

/** Handler invoked for every event delivered to a subscription. */
export type EventHandler = (event: DomainEvent) => Promise<void> | void;

/**
 * Handler for {@link EventBus.subscribeDurable}. Unlike {@link EventHandler},
 * the ACK IS THE HANDLER'S JOB: call `ack()` only once the work has reached a
 * state that must not be redelivered (for a diagnosis run, its terminal state —
 * contracts/diagnosis-job.md). Returning without acking, or throwing, leaves
 * the delivery outstanding for redelivery after the consumer's ackWait.
 */
export type DurableEventHandler = (
  event: DomainEvent,
  ack: () => void,
) => Promise<void> | void;

/** Options for {@link EventBus.subscribeDurable}. */
export interface DurableSubscribeOptions {
  /** Pins server-side consumer state; a re-subscribe with the same name resumes from the last ack. */
  durableName: string;
  /** Bounds one delivery attempt; an unacked delivery is redelivered after this. */
  ackWaitMs: number;
  /**
   * Delivery attempts before the bus stops redelivering a message that was
   * never acked. Unlimited when omitted (a job consumer may leave a delivery
   * unacked on purpose). Implementations without redelivery ignore it.
   */
  maxDeliver?: number;
  handler: DurableEventHandler;
}

/** What an implementation can do; conformance skips what it honestly declines. */
export interface EventBusCapabilities {
  /** `subscribeDurable` keeps consumer state across re-subscribes with the same durable name. */
  durable: boolean;
}

/**
 * The internal domain-event bus port.
 *
 * Subjects are NATS-style dotted tokens; subscriptions accept the NATS
 * wildcards `*` (exactly one token) and `>` (one or more trailing tokens).
 * Delivery is at-least-once on every implementation, so handlers must be
 * idempotent.
 */
export interface EventBus {
  readonly name: string;
  capabilities(): EventBusCapabilities;

  /**
   * Publishes an event envelope to `subject`. Callers typically derive the
   * subject from the envelope via `subjectForEvent`.
   */
  publish(subject: string, event: DomainEvent): Promise<void>;

  /**
   * Live (deliver-new) subscription for `subject`: `handler` sees events
   * published AFTER the call resolves. The message is acked once the handler
   * resolves; a throwing handler leaves it for redelivery.
   */
  subscribe(subject: string, handler: EventHandler): Promise<void>;

  /**
   * Durable work-queue subscription: consumer state is keyed by
   * `options.durableName`, deliveries are load-balanced across subscribers
   * sharing that name, the handler owns the ack, and an unacked delivery is
   * redelivered after `options.ackWaitMs`.
   */
  subscribeDurable(filterSubject: string, options: DurableSubscribeOptions): Promise<void>;

  /**
   * Round-trips to the backend for the readiness probe. Rejects with
   * {@link EventBusUnavailableError} when the bus is not connected or the
   * round trip fails.
   */
  assertReachable(): Promise<void>;
}

/** NestJS injection token for the port (contracts/plugin-contract.md §2). */
export const EVENT_BUS = Symbol('EVENT_BUS');

/** The backend is not connected, is closed, or did not answer. */
export class EventBusUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EventBusUnavailableError';
  }
}
