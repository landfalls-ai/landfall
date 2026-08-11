import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  connect,
  consumerOpts,
  createInbox,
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

/** Handler invoked for every event delivered to a durable subscription. */
export type EventHandler = (event: DomainEvent) => Promise<void> | void;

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
export class NatsEventBus implements OnModuleInit, OnModuleDestroy {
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
   * Round-trips to the NATS server, for the readiness probe (issue #161).
   *
   * `flush()` rather than a cached connection flag: `isClosed()` reports what this
   * process last observed, and a socket that is open but no longer talking to a
   * server is exactly the state a readiness probe exists to catch. Rejects when the
   * bus never connected or the round trip fails; the caller bounds it with a
   * deadline and reports the reason.
   */
  async assertReachable(): Promise<void> {
    await this.requireConnection().flush();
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
      throw new Error('NatsEventBus is not connected (onModuleInit not run)');
    }
    return this.js;
  }

  private requireConnection(): NatsConnection {
    if (!this.connection) {
      throw new Error('NatsEventBus is not connected (onModuleInit not run)');
    }
    return this.connection;
  }
}
