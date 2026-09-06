// event-bus-conformance.ts — the EventBus port's implementation-agnostic
// conformance battery (pluggable-core T051, contracts/plugin-contract.md §7,
// contracts/phase-1-ports.md "EventBus"). One `it()` per behaviour. Runs
// against both shipped implementations through two thin spec files:
// libs/events/test/in-memory-event-bus.conformance.spec.ts and core-api's
// nats-event-bus-conformance.integration-spec.ts (real JetStream).
//
// Every subject lives under `landfall.events.<random tenant>` — the only
// namespace the production stream retains — and every assertion is relative
// to what THIS test published, never to absolute sequence numbers.
// Import from the concrete modules, not the package barrel, so the barrel can
// re-export this file without a cycle.
import { randomUUID } from 'node:crypto';
import type { DomainEvent } from '../src/domain-event';
import type { EventBus } from '../src/event-bus';

/**
 * What a spec file wires up per implementation. `connect()` returns a NEW bus
 * instance that shares the same backing store as every other instance this
 * harness produced (another process on the same NATS server; another
 * `InMemoryEventBus` on the same broker), so the suite can subscribe from one
 * instance, close it, and resume a durable from another.
 */
export interface EventBusConformanceHarness {
  connect(): Promise<EventBus> | EventBus;
  close(bus: EventBus): Promise<void> | void;
}

/** Redelivery bound the suite uses: short enough to test, long enough to be real. */
const ACK_WAIT_MS = 500;
const WAIT_TIMEOUT_MS = 10_000;

function event(tenantId: string, streamKey: string): DomainEvent {
  return {
    id: randomUUID(),
    tenantId,
    type: 'conformance.event',
    streamKey,
    seq: 1,
    actorType: 'system',
    actorId: 'event-bus-conformance',
    payload: { marker: randomUUID() },
    occurredAt: new Date().toISOString(),
  };
}

async function waitFor(predicate: () => boolean, what: string, timeoutMs = WAIT_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const settle = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function runEventBusConformance(getHarness: () => Promise<EventBusConformanceHarness> | EventBusConformanceHarness): void {
  describe('EventBus conformance', () => {
    const opened: EventBus[] = [];
    let harness: EventBusConformanceHarness;

    const open = async (): Promise<EventBus> => {
      const bus = await harness.connect();
      opened.push(bus);
      return bus;
    };
    const close = async (bus: EventBus): Promise<void> => {
      const i = opened.indexOf(bus);
      if (i >= 0) opened.splice(i, 1);
      await harness.close(bus);
    };

    beforeAll(async () => {
      harness = await getHarness();
    });

    afterEach(async () => {
      for (const bus of opened.splice(0)) await harness.close(bus);
    });

    it('declares a non-empty name and its capabilities', async () => {
      const bus = await open();
      expect(typeof bus.name).toBe('string');
      expect(bus.name.length).toBeGreaterThan(0);
      expect(typeof bus.capabilities().durable).toBe('boolean');
    });

    it('assertReachable() resolves while the backend is up', async () => {
      const bus = await open();
      await expect(bus.assertReachable()).resolves.toBeUndefined();
    });

    it('assertReachable() rejects with EventBusUnavailableError once the bus is closed', async () => {
      const bus = await open();
      await close(bus);
      await expect(bus.assertReachable()).rejects.toMatchObject({ name: 'EventBusUnavailableError' });
    });

    it('subscribe() delivers an event published to its exact subject, envelope intact', async () => {
      const bus = await open();
      const tenantId = randomUUID();
      const subject = `landfall.events.${tenantId}.incident.${randomUUID()}`;
      const received: DomainEvent[] = [];
      await bus.subscribe(subject, (e) => {
        received.push(e);
      });

      const published = event(tenantId, 'incident:x');
      await bus.publish(subject, published);

      await waitFor(() => received.length === 1, 'exact-subject delivery');
      expect(received[0]).toEqual(published);
    });

    it('subscribe() with `*` matches exactly one token, not zero and not two', async () => {
      const bus = await open();
      const tenantId = randomUUID();
      const received: string[] = [];
      await bus.subscribe(`landfall.events.${tenantId}.incident.*`, (e) => {
        received.push(e.id);
      });

      const one = event(tenantId, 'incident:a');
      const two = event(tenantId, 'incident:b');
      const tooDeep = event(tenantId, 'incident:c:d');
      const tooShallow = event(tenantId, 'incident');
      await bus.publish(`landfall.events.${tenantId}.incident.a`, one);
      await bus.publish(`landfall.events.${tenantId}.incident.c.d`, tooDeep);
      await bus.publish(`landfall.events.${tenantId}.incident`, tooShallow);
      await bus.publish(`landfall.events.${tenantId}.incident.b`, two);

      await waitFor(() => received.includes(two.id), 'the last matching publish');
      expect(received).toEqual([one.id, two.id]);
    });

    it('subscribe() with `>` matches any non-empty tail', async () => {
      const bus = await open();
      const tenantId = randomUUID();
      const received: string[] = [];
      await bus.subscribe(`landfall.events.${tenantId}.>`, (e) => {
        received.push(e.id);
      });

      const shallow = event(tenantId, 'org');
      const deep = event(tenantId, 'incident:a:b');
      await bus.publish(`landfall.events.${tenantId}.org`, shallow);
      await bus.publish(`landfall.events.${tenantId}.incident.a.b`, deep);

      await waitFor(() => received.length === 2, 'both tail matches');
      expect(received).toEqual([shallow.id, deep.id]);
    });

    it('subscribe() is deliver-new: an event published before the subscription is not replayed', async () => {
      const bus = await open();
      const tenantId = randomUUID();
      const subject = `landfall.events.${tenantId}.incident.${randomUUID()}`;
      const before = event(tenantId, 'incident:before');
      await bus.publish(subject, before);

      const received: string[] = [];
      await bus.subscribe(subject, (e) => {
        received.push(e.id);
      });
      const after = event(tenantId, 'incident:after');
      await bus.publish(subject, after);

      await waitFor(() => received.includes(after.id), 'the post-subscribe publish');
      expect(received).toEqual([after.id]);
    });

    it('a different subject under the same tenant is not delivered', async () => {
      const bus = await open();
      const tenantId = randomUUID();
      const received: string[] = [];
      await bus.subscribe(`landfall.events.${tenantId}.incident.wanted`, (e) => {
        received.push(e.id);
      });

      const other = event(tenantId, 'incident:other');
      const wanted = event(tenantId, 'incident:wanted');
      await bus.publish(`landfall.events.${tenantId}.incident.other`, other);
      await bus.publish(`landfall.events.${tenantId}.incident.wanted`, wanted);

      await waitFor(() => received.includes(wanted.id), 'the wanted publish');
      expect(received).toEqual([wanted.id]);
    });

    describe('subscribeDurable()', () => {
      const durableOrSkip = async (): Promise<EventBus | undefined> => {
        const bus = await open();
        if (!bus.capabilities().durable) return undefined; // honestly undeclared — skip, never fail
        return bus;
      };

      it('delivers matching events to a handler that acks them', async () => {
        const bus = await durableOrSkip();
        if (!bus) return;
        const tenantId = randomUUID();
        const received: string[] = [];
        await bus.subscribeDurable(`landfall.events.${tenantId}.>`, {
          durableName: `conf-${randomUUID()}`,
          ackWaitMs: ACK_WAIT_MS,
          handler: (e, ack) => {
            received.push(e.id);
            ack();
          },
        });

        const published = event(tenantId, 'incident:a');
        await bus.publish(`landfall.events.${tenantId}.incident.a`, published);
        await waitFor(() => received.includes(published.id), 'durable delivery');
        expect(received).toEqual([published.id]);
      });

      it('resumes from the last ack after re-subscribing from another instance with the same durable name', async () => {
        const first = await durableOrSkip();
        if (!first) return;
        const publisher = await open();
        const tenantId = randomUUID();
        const filter = `landfall.events.${tenantId}.>`;
        const durableName = `conf-resume-${randomUUID()}`;

        const seenByFirst: string[] = [];
        await first.subscribeDurable(filter, {
          durableName,
          ackWaitMs: ACK_WAIT_MS,
          handler: (e, ack) => {
            seenByFirst.push(e.id);
            ack();
          },
        });
        const e1 = event(tenantId, 'incident:1');
        const e2 = event(tenantId, 'incident:2');
        await publisher.publish(`landfall.events.${tenantId}.incident.1`, e1);
        await publisher.publish(`landfall.events.${tenantId}.incident.2`, e2);
        await waitFor(() => seenByFirst.length === 2, 'the first subscriber to ack both');
        await close(first);

        // Published while nobody holds the durable: retained, delivered on resume.
        const e3 = event(tenantId, 'incident:3');
        await publisher.publish(`landfall.events.${tenantId}.incident.3`, e3);

        const second = await open();
        const seenBySecond: string[] = [];
        await second.subscribeDurable(filter, {
          durableName,
          ackWaitMs: ACK_WAIT_MS,
          handler: (e, ack) => {
            seenBySecond.push(e.id);
            ack();
          },
        });
        await waitFor(() => seenBySecond.includes(e3.id), 'resume delivery of the retained event');
        await settle(ACK_WAIT_MS * 2); // long enough for any wrongly-redelivered ack to show up
        expect(seenBySecond).toEqual([e3.id]);
        expect(seenByFirst).toEqual([e1.id, e2.id]);
      });

      it('redelivers a message whose handler threw', async () => {
        const bus = await durableOrSkip();
        if (!bus) return;
        const tenantId = randomUUID();
        const deliveries: string[] = [];
        await bus.subscribeDurable(`landfall.events.${tenantId}.>`, {
          durableName: `conf-throw-${randomUUID()}`,
          ackWaitMs: ACK_WAIT_MS,
          handler: (e, ack) => {
            deliveries.push(e.id);
            if (deliveries.length === 1) throw new Error('first attempt fails');
            ack();
          },
        });

        const published = event(tenantId, 'incident:t');
        await bus.publish(`landfall.events.${tenantId}.incident.t`, published);
        await waitFor(() => deliveries.length >= 2, 'redelivery after the throw');
        expect(deliveries.slice(0, 2)).toEqual([published.id, published.id]);
      });

      it('redelivers a message whose handler returned without acking, and stops once acked', async () => {
        const bus = await durableOrSkip();
        if (!bus) return;
        const tenantId = randomUUID();
        const deliveries: string[] = [];
        await bus.subscribeDurable(`landfall.events.${tenantId}.>`, {
          durableName: `conf-noack-${randomUUID()}`,
          ackWaitMs: ACK_WAIT_MS,
          handler: (e, ack) => {
            deliveries.push(e.id);
            if (deliveries.length >= 2) ack();
          },
        });

        const published = event(tenantId, 'incident:n');
        await bus.publish(`landfall.events.${tenantId}.incident.n`, published);
        await waitFor(() => deliveries.length >= 2, 'redelivery after the missing ack');
        await settle(ACK_WAIT_MS * 3);
        expect(deliveries).toEqual([published.id, published.id]);
      });

      it('a delivery left unacked when its instance closes reaches the next subscriber of that durable', async () => {
        const first = await durableOrSkip();
        if (!first) return;
        const publisher = await open();
        const tenantId = randomUUID();
        const filter = `landfall.events.${tenantId}.>`;
        const durableName = `conf-pending-${randomUUID()}`;

        const seenByFirst: string[] = [];
        await first.subscribeDurable(filter, {
          durableName,
          ackWaitMs: ACK_WAIT_MS,
          handler: (e) => {
            seenByFirst.push(e.id); // never acks
          },
        });
        const pending = event(tenantId, 'incident:p');
        await publisher.publish(`landfall.events.${tenantId}.incident.p`, pending);
        await waitFor(() => seenByFirst.includes(pending.id), 'first delivery');
        await close(first);

        const second = await open();
        const seenBySecond: string[] = [];
        await second.subscribeDurable(filter, {
          durableName,
          ackWaitMs: ACK_WAIT_MS,
          handler: (e, ack) => {
            seenBySecond.push(e.id);
            ack();
          },
        });
        await waitFor(() => seenBySecond.includes(pending.id), 'the pending delivery to move to the second subscriber');
      });

      it('only events matching the durable filter are delivered', async () => {
        const bus = await durableOrSkip();
        if (!bus) return;
        const tenantId = randomUUID();
        const received: string[] = [];
        await bus.subscribeDurable(`landfall.events.${tenantId}.diagnosis-run.*`, {
          durableName: `conf-filter-${randomUUID()}`,
          ackWaitMs: ACK_WAIT_MS,
          handler: (e, ack) => {
            received.push(e.id);
            ack();
          },
        });

        const other = event(tenantId, 'incident:o');
        const wanted = event(tenantId, 'diagnosis-run:w');
        await bus.publish(`landfall.events.${tenantId}.incident.o`, other);
        await bus.publish(`landfall.events.${tenantId}.diagnosis-run.w`, wanted);
        await waitFor(() => received.includes(wanted.id), 'the filtered delivery');
        expect(received).toEqual([wanted.id]);
      });
    });
  });
}
