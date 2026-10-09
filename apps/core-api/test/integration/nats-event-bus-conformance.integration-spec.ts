// nats-event-bus-conformance.integration-spec.ts — runs the EventBus
// conformance suite (libs/events/conformance/event-bus-conformance.ts)
// against the production implementation on a real JetStream server
// (pluggable-core T051, contracts/plugin-contract.md §5: "production
// implementations run it in the integration project against real backing
// services"). No Nest app: the bus is driven exactly the way the DI graph
// drives it (`onModuleInit` connects and ensures the stream, `onModuleDestroy`
// drains), with one instance per `connect()` so the resume-from-another-
// instance cases exercise real durable-consumer state on the server.
import type { ConfigService } from '@nestjs/config';
import { AppConfigService, type AppConfig } from '@landfall/config';
import { NatsEventBus, type EventBus } from '@landfall/events';
import { startNats, type StartedNats } from '@landfall/testing';
import { runEventBusConformance, type EventBusConformanceHarness } from '../../../../libs/events/conformance/event-bus-conformance';

function configFor(natsUrl: string): AppConfigService {
  const values: Partial<AppConfig> = { NATS_URL: natsUrl, NODE_ENV: 'test' } as Partial<AppConfig>;
  const fake = { get: (key: keyof AppConfig) => values[key] } as ConfigService<AppConfig, true>;
  return new AppConfigService(fake);
}

describe('NatsEventBus on a real JetStream server', () => {
  jest.setTimeout(180_000);

  let nats: StartedNats;

  beforeAll(async () => {
    nats = await startNats();
    // The container's "Server is ready" log can land a beat before Docker's
    // port mapping accepts connections; the first connect in this file then
    // saw CONNECTION_REFUSED once. Probe until the mapped port answers.
    for (let attempt = 0; ; attempt += 1) {
      const probe = new NatsEventBus(configFor(nats.natsUrl));
      try {
        await probe.onModuleInit();
        await probe.onModuleDestroy();
        break;
      } catch (error) {
        if (attempt >= 50) throw error;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  });

  afterAll(async () => {
    await nats.stop();
  });

  const harness: EventBusConformanceHarness = {
    async connect(): Promise<EventBus> {
      const bus = new NatsEventBus(configFor(nats.natsUrl));
      await bus.onModuleInit();
      return bus;
    },
    async close(bus: EventBus): Promise<void> {
      await (bus as NatsEventBus).onModuleDestroy();
    },
  };

  runEventBusConformance(() => harness);

  describe('NatsEventBus-specific behavior', () => {
    it('is named `nats` and declares durable support', async () => {
      const bus = await harness.connect();
      try {
        expect(bus.name).toBe('nats');
        expect(bus.capabilities()).toEqual({ durable: true });
      } finally {
        await harness.close(bus);
      }
    });

    it('assertReachable() rejects with EventBusUnavailableError when the server is not there (closed port)', async () => {
      // 127.0.0.1:1 refuses immediately; nats.js rejects the first connect
      // outright (no waitOnFirstConnect), so this costs no retry budget.
      const bus = new NatsEventBus(configFor('nats://127.0.0.1:1'));
      await expect(bus.onModuleInit()).rejects.toThrow();
      await expect(bus.assertReachable()).rejects.toMatchObject({ name: 'EventBusUnavailableError' });
    });

    it('assertReachable() rejects before onModuleInit has connected', async () => {
      const bus = new NatsEventBus(configFor(nats.natsUrl));
      await expect(bus.assertReachable()).rejects.toMatchObject({ name: 'EventBusUnavailableError' });
    });
  });
});
