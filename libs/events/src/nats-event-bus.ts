import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  AckPolicy,
  connect,
  consumerOpts,
  createInbox,
  DeliverPolicy,
  JSONCodec,
  RetentionPolicy,
  StorageType,
  type Codec,
  type JetStreamClient,
  type JetStreamManager,
  type JsMsg,
  type NatsConnection,
} from 'nats';
import { type DomainEvent } from './domain-event';
import {
  EventBusUnavailableError,
  type DurableEventHandler,
  type DurableSubscribeOptions,
  type EventBus,
  type EventBusCapabilities,
  type EventHandler,
} from './event-bus';

// The handler types moved to the port file (pluggable-core T048); re-exported
// here so existing `from './nats-event-bus'` imports keep resolving.
export type { DurableEventHandler, EventHandler } from './event-bus';

/** Name of the JetStream stream that retains all internal domain events. */
const STREAM_NAME = 'LANDFALL_EVENTS';

/**
 * Subjects captured by {@link STREAM_NAME}: every tenant-scoped domain event
 * plus the platform-wide audit stream (see the events contract).
 */
const STREAM_SUBJECTS = ['landfall.events.>', 'landfall.audit'];

/**
 * NATS JetStream-backed internal event bus.
 *
 * Connects on module init (ensuring the durable stream exists) and drains on
 * shutdown. Events are published/consumed as JSON envelopes. Consumers are
 * durable push consumers with explicit acks, so delivery is at-least-once and
 * handlers must be idempotent.
 */
@Injectable()
export class NatsEventBus implements EventBus, OnModuleInit, OnModuleDestroy {
  readonly name = 'nats';
  private readonly logger = new Logger(NatsEventBus.name);
  private readonly codec: Codec<DomainEvent> = JSONCodec<DomainEvent>();

  private connection?: NatsConnection;
  private js?: JetStreamClient;

  constructor(private readonly config: AppConfigService) {}

  async onModuleInit(): Promise<void> {
    this.connection = await connect({ servers: this.config.natsUrl });
    this.js = this.connection.jetstream();
    await this.ensureStream();
    this.logger.log(`Connected to NATS JetStream at ${this.config.natsUrl}`);
  }

  capabilities(): EventBusCapabilities {
    return { durable: true };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.connection) {
      await this.connection.drain();
      this.logger.log('Drained NATS connection');
    }
  }

  /**
   * Publishes an event envelope to `subject`. Callers typically derive the
   * subject from the envelope via {@link subjectForEvent}.
   */
  async publish(subject: string, event: DomainEvent): Promise<void> {
    const js = this.requireJetStream();
    await js.publish(subject, this.codec.encode(event));
  }

  /**
   * Creates (or binds to) a durable push consumer for `subject` and invokes
   * `handler` for each event. Messages are acked only after the handler
   * resolves; a throwing handler leaves the message unacked for redelivery.
   */
  async subscribe(subject: string, handler: EventHandler): Promise<void> {
    const js = this.requireJetStream();
    const opts = consumerOpts();
    // Ephemeral push consumer bound to a fresh per-process inbox, delivering only
    // messages that arrive AFTER subscribe (deliverNew). This suits a live reactor
    // (react to new events, not replay history) and avoids a durable push consumer
    // getting pinned to a stale inbox across restarts.
    opts.deliverTo(createInbox());
    opts.deliverNew();
    opts.ackExplicit();
    opts.manualAck();
    opts.callback((err, msg) => {
      void this.dispatch(handler, subject, err, msg);
    });

    await js.subscribe(subject, opts);
    this.logger.log(`Subscribed durable consumer to ${subject}`);
  }

  /**
   * Creates (or binds to) a DURABLE PULL consumer and invokes `handler` for
   * every delivery, handing it the explicit ack (20260825-service-extraction-
   * roadmap, US1; contracts/diagnosis-job.md).
   *
   * This is deliberately a separate API from {@link subscribe}, whose consumer
   * is an EPHEMERAL deliver-new push consumer that auto-acks on handler
   * resolve — the right shape for a live reactor and the wrong one on every
   * axis for a work queue (design-review.md F1): no catch-up for messages
   * published while the consumer's process is down, every process receives
   * every message, and the server-default ackWait sits far below a long job.
   *
   * Semantics here instead:
   *  - `durableName` pins server-side consumer state, so a restarted worker
   *    resumes from its last ack (DeliverPolicy.All on first creation).
   *  - Deliveries are load-balanced across processes sharing the durable —
   *    adding workers adds throughput.
   *  - `ackWaitMs` bounds one attempt; the caller sizes it above its job's own
   *    deadline (diagnosis: 180s over the 120s run cap).
   *  - The handler owns the ack (see {@link DurableEventHandler}); a crash
   *    leaves the delivery unacked for redelivery, so handlers MUST be
   *    idempotent.
   */
  async subscribeDurable(
    filterSubject: string,
    options: DurableSubscribeOptions,
  ): Promise<void> {
    const { durableName, ackWaitMs, handler } = options;
    const jsm: JetStreamManager =
      await this.requireConnection().jetstreamManager();
    try {
      await jsm.consumers.add(STREAM_NAME, {
        durable_name: durableName,
        ack_policy: AckPolicy.Explicit,
        deliver_policy: DeliverPolicy.All,
        // JetStream takes nanoseconds; the public API of this method stays in
        // ms like every other timeout in this codebase.
        ack_wait: ackWaitMs * 1_000_000,
        filter_subject: filterSubject,
      });
    } catch (error) {
      // Same posture as ensureStream: creation is idempotent for an identical
      // config, and a pre-existing durable surfaces as an error on some
      // servers. Binding below still works either way; a genuinely
      // misconfigured durable fails loudly there instead.
      this.logger.warn(
        `consumers.add(${durableName}) — assuming durable already exists: ${
          (error as Error).message
        }`,
      );
    }

    const js = this.requireJetStream();
    const consumer = await js.consumers.get(STREAM_NAME, durableName);
    await consumer.consume({
      callback: (msg: JsMsg) => {
        void this.dispatchDurable(handler, filterSubject, msg);
      },
    });
    this.logger.log(
      `Durable pull consumer ${durableName} consuming ${filterSubject} (ackWait ${ackWaitMs}ms)`,
    );
  }

  private async dispatchDurable(
    handler: DurableEventHandler,
    filterSubject: string,
    msg: JsMsg,
  ): Promise<void> {
    try {
      let acked = false;
      await handler(this.codec.decode(msg.data), () => {
        // Idempotent from the handler's side: JetStream tolerates double-ack,
        // but guarding keeps the log honest if a handler acks then throws.
        if (!acked) {
          acked = true;
          msg.ack();
        }
      });
    } catch (handlerError) {
      // No ack on error → redelivery after ackWait (at-least-once).
      this.logger.error(
        `Durable handler failed for ${filterSubject} (seq ${msg.seq}); will be redelivered`,
        handlerError as Error,
      );
    }
  }

  /**
   * Round-trips to the NATS server, for the readiness probe (issue #161).
   *
   * `flush()` rather than a cached connection flag: `isClosed()` reports what this
   * process last observed, and a socket that is open but no longer talking to a
   * server is exactly the state a readiness probe exists to catch. Rejects when the
   * bus never connected or the round trip fails; the caller bounds it with a
   * deadline and reports the reason.
   */
  async assertReachable(): Promise<void> {
    try {
      await this.requireConnection().flush();
    } catch (error) {
      if (error instanceof EventBusUnavailableError) throw error;
      throw new EventBusUnavailableError(
        `NATS at ${this.config.natsUrl} did not answer: ${(error as Error).message}`,
        { cause: error },
      );
    }
  }

  /** Ensures the JetStream stream backing all subjects exists (idempotent). */
  private async ensureStream(): Promise<void> {
    const jsm: JetStreamManager =
      await this.requireConnection().jetstreamManager();
    try {
      await jsm.streams.add({
        name: STREAM_NAME,
        subjects: STREAM_SUBJECTS,
        retention: RetentionPolicy.Limits,
        storage: StorageType.File,
      });
    } catch (error) {
      // `streams.add` is idempotent for an identical config, but a pre-existing
      // stream with the same subjects surfaces as an error on some servers.
      this.logger.warn(
        `ensureStream(${STREAM_NAME}) — assuming stream already exists: ${
          (error as Error).message
        }`,
      );
    }
  }

  private async dispatch(
    handler: EventHandler,
    subject: string,
    err: unknown,
    msg: JsMsg | null,
  ): Promise<void> {
    if (err) {
      this.logger.error(`Subscription error on ${subject}`, err as Error);
      return;
    }
    if (!msg) {
      return;
    }
    try {
      await handler(this.codec.decode(msg.data));
      msg.ack();
    } catch (handlerError) {
      // Leave unacked → JetStream redelivers (at-least-once).
      this.logger.error(
        `Handler failed for ${subject}; message will be redelivered`,
        handlerError as Error,
      );
    }
  }

  private requireJetStream(): JetStreamClient {
    if (!this.js) {
      throw new EventBusUnavailableError('NatsEventBus is not connected (onModuleInit not run)');
    }
    return this.js;
  }

  private requireConnection(): NatsConnection {
    if (!this.connection) {
      throw new EventBusUnavailableError('NatsEventBus is not connected (onModuleInit not run)');
    }
    return this.connection;
  }
}
