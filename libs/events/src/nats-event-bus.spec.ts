// nats-event-bus.spec.ts — 20260825-service-extraction-roadmap T004: the
// durable-consumer API's semantics, against a mocked NATS surface (no server;
// the real end-to-end path is covered by the diagnosis-queue-mode integration
// spec). What matters here is exactly what design-review F1 caught the first
// draft getting wrong: durable + explicit-ack + caller-sized ackWait, with
// the ack owned by the HANDLER, not the dispatcher.
import { AckPolicy, DeliverPolicy } from 'nats';
import { DURABLE_MAX_DELIVER, NatsEventBus } from './nats-event-bus';
import type { DomainEvent } from './domain-event';

// Standalone view type (NOT an intersection with the class — intersecting a
// class's PRIVATE members with a same-named property collapses to `never`).
type AnyBus = {
  connection?: unknown;
  js?: unknown;
  codec: { decode: (d: Uint8Array) => DomainEvent; encode: (e: DomainEvent) => Uint8Array };
  subscribeDurable: NatsEventBus['subscribeDurable'];
  publish: NatsEventBus['publish'];
  dispatchDurable: (
    handler: (event: DomainEvent, ack: () => void) => Promise<void> | void,
    filterSubject: string,
    msg: { data: Uint8Array; seq: number; ack: () => void },
  ) => Promise<void>;
};

const EVENT: DomainEvent = {
  id: 'e1',
  tenantId: 't1',
  type: 'diagnosis.run.requested',
  streamKey: 'diagnosis-run:i1',
  seq: 1,
  actorType: 'system',
  actorId: 'test',
  payload: { incidentId: 'i1' },
  occurredAt: new Date().toISOString(),
};

function makeBus() {
  const bus = new NatsEventBus({ natsUrl: 'nats://unused' } as unknown as ConstructorParameters<typeof NatsEventBus>[0]) as unknown as AnyBus;
  const added: unknown[] = [];
  const consume = jest.fn().mockResolvedValue(undefined);
  bus.connection = {
    jetstreamManager: jest.fn().mockResolvedValue({
      consumers: { add: (_stream: string, cfg: unknown) => (added.push(cfg), Promise.resolve()) },
    }),
  };
  bus.js = {
    consumers: { get: jest.fn().mockResolvedValue({ consume }) },
  };
  return { bus, added, consume };
}

describe('NatsEventBus.publish', () => {
  it('publishes with the event id as msgID so the server drops a re-publish', async () => {
    const { bus } = makeBus();
    const publish = jest.fn().mockResolvedValue(undefined);
    bus.js = { publish };
    await bus.publish('landfall.events.t1.diagnosis-run.i1', EVENT);
    expect(publish).toHaveBeenCalledWith(
      'landfall.events.t1.diagnosis-run.i1',
      expect.any(Uint8Array),
      { msgID: 'e1' },
    );
  });
});

describe('NatsEventBus.subscribeDurable', () => {
  it('creates an explicit-ack durable pull consumer with the caller-sized ackWait (in nanos) and filter', async () => {
    const { bus, added, consume } = makeBus();
    await bus.subscribeDurable('landfall.events.*.diagnosis-run.>', {
      durableName: 'background-worker-diagnosis',
      ackWaitMs: 180_000,
      handler: jest.fn(),
    });
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      durable_name: 'background-worker-diagnosis',
      ack_policy: AckPolicy.Explicit,
      deliver_policy: DeliverPolicy.All,
      ack_wait: 180_000 * 1_000_000,
      filter_subject: 'landfall.events.*.diagnosis-run.>',
      max_deliver: DURABLE_MAX_DELIVER,
    });
    expect(consume).toHaveBeenCalledTimes(1);
  });

  it('brings an existing durable up to date when add() reports it already exists', async () => {
    const { bus } = makeBus();
    const update = jest.fn().mockResolvedValue(undefined);
    bus.connection = {
      jetstreamManager: jest.fn().mockResolvedValue({
        consumers: {
          add: () => Promise.reject(new Error('consumer name already in use')),
          update,
        },
      }),
    };
    await bus.subscribeDurable('subj.>', {
      durableName: 'd1',
      ackWaitMs: 1_000,
      maxDeliver: 3,
      handler: jest.fn(),
    });
    expect(update).toHaveBeenCalledWith('LANDFALL_EVENTS', 'd1', {
      ack_wait: 1_000 * 1_000_000,
      max_deliver: 3,
    });
  });

  it('acks only when the handler calls ack (ack-after-terminal is expressible)', async () => {
    const { bus } = makeBus();
    const ack = jest.fn();
    await bus.dispatchDurable(
      async (_event, done) => {
        expect(ack).not.toHaveBeenCalled();
        done();
      },
      'subj',
      { data: bus.codec.encode(EVENT), seq: 7, ack },
    );
    expect(ack).toHaveBeenCalledTimes(1);
  });

  it('leaves the delivery unacked when the handler throws (redelivery path)', async () => {
    const { bus } = makeBus();
    const ack = jest.fn();
    await bus.dispatchDurable(
      () => {
        throw new Error('boom');
      },
      'subj',
      { data: bus.codec.encode(EVENT), seq: 8, ack },
    );
    expect(ack).not.toHaveBeenCalled();
  });

  it('tolerates a handler double-acking without double-delivering the server call', async () => {
    const { bus } = makeBus();
    const ack = jest.fn();
    await bus.dispatchDurable(
      (_event, done) => {
        done();
        done();
      },
      'subj',
      { data: bus.codec.encode(EVENT), seq: 9, ack },
    );
    expect(ack).toHaveBeenCalledTimes(1);
  });
});
