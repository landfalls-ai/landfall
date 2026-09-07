// in-memory-event-bus.conformance.spec.ts — runs the shared EventBus
// conformance suite (../conformance/event-bus-conformance.ts) against
// InMemoryEventBus. A thin adapter, not a reimplementation of the assertions
// (pluggable-core T051).
import { InMemoryEventBroker, InMemoryEventBus, subjectMatches } from '../src/in-memory-event-bus';
import { runEventBusConformance, type EventBusConformanceHarness } from '../conformance/event-bus-conformance';
import type { EventBus } from '../src/event-bus';

// One broker per spec file: every `connect()` is "another process on the same
// server", which is what the resume-from-another-instance cases need.
const broker = new InMemoryEventBroker();

const harness: EventBusConformanceHarness = {
  connect(): EventBus {
    return new InMemoryEventBus('test', broker);
  },
  close(bus: EventBus): void {
    (bus as InMemoryEventBus).close();
  },
};

runEventBusConformance(() => harness);

describe('InMemoryEventBus-specific behavior', () => {
  it('refuses to construct with NODE_ENV=production (contracts/plugin-contract.md §5)', () => {
    expect(() => new InMemoryEventBus('production')).toThrow(/must never be used in production/);
  });

  it('is named `memory` and declares durable support', () => {
    const bus = new InMemoryEventBus('test');
    expect(bus.name).toBe('memory');
    expect(bus.capabilities()).toEqual({ durable: true });
  });

  it('publish()/subscribe() reject once closed', async () => {
    const bus = new InMemoryEventBus('test');
    bus.close();
    await expect(bus.subscribe('landfall.events.t.x', () => undefined)).rejects.toMatchObject({ name: 'EventBusUnavailableError' });
  });

  describe('subjectMatches (NATS wildcard rules)', () => {
    it.each([
      ['a.b.c', 'a.b.c', true],
      ['a.b.c', 'a.b.d', false],
      ['a.*.c', 'a.b.c', true],
      ['a.*.c', 'a.b.x.c', false],
      ['a.*', 'a', false],
      ['a.>', 'a', false],
      ['a.>', 'a.b', true],
      ['a.>', 'a.b.c.d', true],
      ['landfall.events.*.diagnosis-run.>', 'landfall.events.t1.diagnosis-run.i1', true],
      ['landfall.events.*.diagnosis-run.>', 'landfall.events.t1.incident.i1', false],
    ])('%s vs %s → %s', (pattern, subject, expected) => {
      expect(subjectMatches(pattern, subject)).toBe(expected);
    });
  });
});
