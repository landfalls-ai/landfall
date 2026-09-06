// in-memory-event-bus.ts — the mandatory in-memory EventBus implementation
// (pluggable-core T048, contracts/plugin-contract.md §5).
//
// Emulates the JetStream semantics `NatsEventBus` relies on, in one process:
//  - subjects match with the NATS wildcards (`*` one token, `>` the tail);
//  - `subscribe` is deliver-new (events published after the call), acked when
//    the handler resolves, redelivered after the server-default ack wait when
//    it throws;
//  - `subscribeDurable` keeps consumer state per durable name in a broker the
//    instance shares with every other instance built on the same broker: a
//    re-subscribe with the same name resumes from the last ack, deliveries are
//    round-robined across live subscribers of that name, and an unacked
//    delivery (handler returned without acking, or threw) is redelivered after
//    the caller's `ackWaitMs` — or on the next subscribe if the instance that
//    held it was closed.
//
// Refuses to construct under NODE_ENV=production, like every in-memory port.
import { assertNotProduction } from '@landfall/config';
import { type DomainEvent } from './domain-event';
import {
  EventBusUnavailableError,
  type DurableEventHandler,
  type DurableSubscribeOptions,
  type EventBus,
  type EventBusCapabilities,
  type EventHandler,
} from './event-bus';

/** JetStream's server default for a consumer that never sized its own ack wait. */
const DEFAULT_ACK_WAIT_MS = 30_000;

/**
 * NATS subject matching: tokens are dot-separated; `*` matches exactly one
 * token, `>` matches one or more trailing tokens.
 */
export function subjectMatches(pattern: string, subject: string): boolean {
  const p = pattern.split('.');
  const s = subject.split('.');
  for (let i = 0; i < p.length; i += 1) {
    if (p[i] === '>') return s.length > i;
    if (i >= s.length) return false;
    if (p[i] !== '*' && p[i] !== s[i]) return false;
  }
  return p.length === s.length;
}

interface StoredMessage {
  readonly seq: number;
  readonly subject: string;
  readonly event: DomainEvent;
}

interface DurableSubscriber {
  readonly owner: InMemoryEventBus;
  readonly ackWaitMs: number;
  readonly handler: DurableEventHandler;
}

interface InFlight {
  readonly owner: InMemoryEventBus;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface DurableState {
  readonly filterSubject: string;
  readonly acked: Set<number>;
  readonly inFlight: Map<number, InFlight>;
  readonly subscribers: DurableSubscriber[];
  nextSubscriber: number;
}

interface EphemeralSubscriber {
  readonly owner: InMemoryEventBus;
  readonly subject: string;
  readonly handler: EventHandler;
  readonly timers: Set<ReturnType<typeof setTimeout>>;
}

/**
 * The shared backing store: the retained message log plus per-durable
 * consumer state. Several {@link InMemoryEventBus} instances built on one
 * broker behave like several processes talking to one NATS server, which is
 * what the conformance suite's "re-subscribe from another instance" cases
 * need. A bus built without one gets a private broker.
 */
export class InMemoryEventBroker {
  private seq = 0;
  readonly log: StoredMessage[] = [];
  readonly durables = new Map<string, DurableState>();
  readonly ephemerals = new Set<EphemeralSubscriber>();

  append(subject: string, event: DomainEvent): StoredMessage {
    this.seq += 1;
    const stored: StoredMessage = { seq: this.seq, subject, event };
    this.log.push(stored);
    return stored;
  }
}

export class InMemoryEventBus implements EventBus {
  readonly name = 'memory';
  private closed = false;

  constructor(
    nodeEnv: string | undefined = process.env.NODE_ENV,
    private readonly broker: InMemoryEventBroker = new InMemoryEventBroker(),
  ) {
    assertNotProduction('InMemoryEventBus', nodeEnv);
  }

  capabilities(): EventBusCapabilities {
    return { durable: true };
  }

  async publish(subject: string, event: DomainEvent): Promise<void> {
    this.requireOpen();
    const stored = this.broker.append(subject, event);

    for (const sub of this.broker.ephemerals) {
      if (subjectMatches(sub.subject, subject)) this.deliverEphemeral(sub, stored);
    }
    for (const state of this.broker.durables.values()) {
      if (subjectMatches(state.filterSubject, subject)) this.deliverDurable(state, stored);
    }
  }

  async subscribe(subject: string, handler: EventHandler): Promise<void> {
    this.requireOpen();
    this.broker.ephemerals.add({ owner: this, subject, handler, timers: new Set() });
  }

  async subscribeDurable(filterSubject: string, options: DurableSubscribeOptions): Promise<void> {
    this.requireOpen();
    const { durableName, ackWaitMs, handler } = options;
    let state = this.broker.durables.get(durableName);
    if (!state) {
      state = { filterSubject, acked: new Set(), inFlight: new Map(), subscribers: [], nextSubscriber: 0 };
      this.broker.durables.set(durableName, state);
    }
    // Like JetStream, a durable's filter is fixed at creation; a later
    // subscribe binds to the existing consumer as it is.
    state.subscribers.push({ owner: this, ackWaitMs, handler });

    // Resume: everything retained that this durable never acked, oldest first.
    for (const stored of this.broker.log) {
      if (subjectMatches(state.filterSubject, stored.subject)) this.deliverDurable(state, stored);
    }
  }

  async assertReachable(): Promise<void> {
    this.requireOpen();
  }

  /**
   * Detaches this instance from the broker (the NATS analogue is draining the
   * connection): its subscriptions stop, and any delivery it still held
   * unacked becomes eligible again for the next subscriber of that durable.
   */
  close(): void {
    this.closed = true;
    for (const sub of this.broker.ephemerals) {
      if (sub.owner !== this) continue;
      for (const timer of sub.timers) clearTimeout(timer);
      this.broker.ephemerals.delete(sub);
    }
    for (const state of this.broker.durables.values()) {
      for (let i = state.subscribers.length - 1; i >= 0; i -= 1) {
        if (state.subscribers[i].owner === this) state.subscribers.splice(i, 1);
      }
      for (const [seq, flight] of state.inFlight) {
        if (flight.owner === this) {
          clearTimeout(flight.timer);
          state.inFlight.delete(seq);
        }
      }
    }
  }

  private deliverEphemeral(sub: EphemeralSubscriber, stored: StoredMessage): void {
    void (async () => {
      try {
        await sub.handler(stored.event);
      } catch {
        // Left unacked: JetStream redelivers after the consumer's ack wait.
        const timer = setTimeout(() => {
          sub.timers.delete(timer);
          if (this.broker.ephemerals.has(sub)) this.deliverEphemeral(sub, stored);
        }, DEFAULT_ACK_WAIT_MS);
        timer.unref?.();
        sub.timers.add(timer);
      }
    })();
  }

  private deliverDurable(state: DurableState, stored: StoredMessage): void {
    if (state.acked.has(stored.seq) || state.inFlight.has(stored.seq)) return;
    if (state.subscribers.length === 0) return;

    const subscriber = state.subscribers[state.nextSubscriber % state.subscribers.length];
    state.nextSubscriber = (state.nextSubscriber + 1) % state.subscribers.length;

    const timer = setTimeout(() => {
      // Ack wait elapsed without an ack: redeliver (at-least-once).
      state.inFlight.delete(stored.seq);
      this.deliverDurable(state, stored);
    }, subscriber.ackWaitMs);
    timer.unref?.();
    state.inFlight.set(stored.seq, { owner: subscriber.owner, timer });

    const ack = (): void => {
      const flight = state.inFlight.get(stored.seq);
      if (!flight) return; // already acked, or reclaimed after ack wait
      clearTimeout(flight.timer);
      state.inFlight.delete(stored.seq);
      state.acked.add(stored.seq);
    };

    void (async () => {
      try {
        await subscriber.handler(stored.event, ack);
      } catch {
        // No ack on error: the ack-wait timer above redelivers.
      }
    })();
  }

  private requireOpen(): void {
    if (this.closed) throw new EventBusUnavailableError('InMemoryEventBus is closed');
  }
}
