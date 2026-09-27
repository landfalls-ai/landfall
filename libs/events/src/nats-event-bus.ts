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

const NANOS_PER_MS = 1_000_000;

/**
 * How long the stream keeps a message. It is a transport, not the record of
 * truth (the timeline and the outbox rows are), so it only needs to cover a
 * worker being down for a while; without a limit it grew forever.
 */
const STREAM_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Window in which JetStream drops a re-publish of the same `msgID`. The outbox
 * relay publishes with the event id, so a pass that published and then failed
 * to mark its rows is deduplicated server-side when the rows are sent again.
 */
const STREAM_DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Delivery attempts before JetStream stops redelivering a reactor message.
 * Without a cap, a message whose handler always throws was redelivered forever.
 */
export const REACTOR_MAX_DELIVER = 5;

/**
 * Durable job consumers stay unlimited (`-1`) unless the caller passes
 * `maxDeliver`. They leave a job unacked ON PURPOSE while its work is in
 * flight or its infrastructure is down (the diagnosis consumer returns without
 * acking, it does not throw), so a cap would silently drop a job after a long
 * enough outage.
 */
export const DURABLE_MAX_DELIVER = -1;

/** Delay between reconnect attempts. Reconnection itself never gives up. */
const RECONNECT_WAIT_MS = 2000;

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
  private draining = false;

  constructor(private readonly config: AppConfigService) {}

  async onModuleInit(): Promise<void> {
    // The client's default is 10 reconnect attempts 2s apart, after which the
    // connection closes for good and the process keeps running with a dead
    // bus. Reconnect for as long as the process lives instead.
    this.connection = await connect({
      servers: this.config.natsUrl,
      maxReconnectAttempts: -1,
      reconnectTimeWait: RECONNECT_WAIT_MS,
    });
    this.watchStatus(this.connection);
    this.js = this.connection.jetstream();
    await this.ensureStream();
    this.logger.log(`Connected to NATS JetStream at ${this.config.natsUrl}`);
  }

  capabilities(): EventBusCapabilities {
    return { durable: true };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.connection) {
      this.draining = true;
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
    // msgID = event id: a re-publish of the same event inside the stream's
    // duplicate window is dropped by the server (at-least-once relay passes).
    await js.publish(subject, this.codec.encode(event), { msgID: event.id });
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
    opts.maxDeliver(REACTOR_MAX_DELIVER);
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
    const maxDeliver = options.maxDeliver ?? DURABLE_MAX_DELIVER;
    const jsm: JetStreamManager =
      await this.requireConnection().jetstreamManager();
    // JetStream takes nanoseconds; the public API of this method stays in ms
    // like every other timeout in this codebase.
    const ackWait = ackWaitMs * NANOS_PER_MS;
    try {
      await jsm.consumers.add(STREAM_NAME, {
        durable_name: durableName,
        ack_policy: AckPolicy.Explicit,
        deliver_policy: DeliverPolicy.All,
        ack_wait: ackWait,
        max_deliver: maxDeliver,
        filter_subject: filterSubject,
      });
    } catch (error) {
      // Same posture as ensureStream: creation is idempotent for an identical
      // config, and a pre-existing durable surfaces as an error on some
      // servers. Bring the mutable settings of an existing durable up to date
      // (a durable created before max_deliver existed would otherwise keep
      // redelivering forever); binding below still fails loudly on a
      // genuinely misconfigured durable.
      this.logger.warn(
        `consumers.add(${durableName}) — assuming durable already exists: ${
          (error as Error).message
        }`,
      );
      try {
        await jsm.consumers.update(STREAM_NAME, durableName, {
          ack_wait: ackWait,
          max_deliver: maxDeliver,
        });
      } catch (updateError) {
        this.logger.warn(
          `consumers.update(${durableName}) failed; keeping its existing settings: ${
            (updateError as Error).message
          }`,
        );
      }
    }

    const js = this.requireJetStream();
    const consumer = await js.consumers.get(STREAM_NAME, durableName);
    await consumer.consume({
      callback: (msg: JsMsg) => {
        void this.dispatchDurable(handler, filterSubject, msg, maxDeliver);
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
    maxDeliver = DURABLE_MAX_DELIVER,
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
      // No ack on error → redelivery after ackWait (at-least-once), until
      // max_deliver is reached.
      this.logFailedDelivery(filterSubject, msg, maxDeliver, handlerError);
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
        max_age: STREAM_MAX_AGE_MS * NANOS_PER_MS,
        duplicate_window: STREAM_DUPLICATE_WINDOW_MS * NANOS_PER_MS,
      });
    } catch (error) {
      // `streams.add` is idempotent for an identical config, but a pre-existing
      // stream with the same subjects surfaces as an error on some servers.
      // Apply the limits to a stream created before they existed.
      this.logger.warn(
        `ensureStream(${STREAM_NAME}) — assuming stream already exists: ${
          (error as Error).message
        }`,
      );
      try {
        await jsm.streams.update(STREAM_NAME, {
          max_age: STREAM_MAX_AGE_MS * NANOS_PER_MS,
          duplicate_window: STREAM_DUPLICATE_WINDOW_MS * NANOS_PER_MS,
        });
      } catch (updateError) {
        this.logger.warn(
          `streams.update(${STREAM_NAME}) failed; keeping its existing limits: ${
            (updateError as Error).message
          }`,
        );
      }
    }
  }

  /**
   * Logs connection state changes, and shouts if the connection closes while
   * this process still needs it. With unlimited reconnects that only happens
   * on a fatal error (e.g. auth); readiness then reports NATS down.
   */
  private watchStatus(connection: NatsConnection): void {
    void (async () => {
      for await (const status of connection.status()) {
        if (status.type === 'disconnect' || status.type === 'reconnect') {
          this.logger.warn(`NATS ${status.type} (${String(status.data)})`);
        }
      }
    })().catch(() => undefined);
    void connection
      .closed()
      .then((error) => {
        if (this.draining) return;
        this.logger.error(
          `NATS connection closed and will not reconnect${error ? `: ${error.message}` : ''}`,
        );
      })
      .catch(() => undefined);
  }

  private logFailedDelivery(
    subject: string,
    msg: JsMsg,
    maxDeliver: number,
    error: unknown,
  ): void {
    const attempt = msg.info?.redeliveryCount ?? 1;
    if (maxDeliver > 0 && attempt >= maxDeliver) {
      this.logger.error(
        `Handler failed for ${subject} (seq ${msg.seq}) on attempt ${attempt}/${maxDeliver}; ` +
          'JetStream will not redeliver it again',
        error as Error,
      );
      return;
    }
    const of = maxDeliver > 0 ? `/${maxDeliver}` : '';
    this.logger.error(
      `Handler failed for ${subject} (seq ${msg.seq}) on attempt ${attempt}${of}; will be redelivered`,
      error as Error,
    );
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
      // Leave unacked → JetStream redelivers (at-least-once), until
      // REACTOR_MAX_DELIVER is reached.
      this.logFailedDelivery(subject, msg, REACTOR_MAX_DELIVER, handlerError);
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
