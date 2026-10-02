// org-memory-extraction.service.spec.ts: the reactor that TRIGGERS learning.
// Rewritten for specs/20261002-second-brain-learning-cycle: this service no
// longer folds claims or appends `memory.proposed`; it claims a close on the
// timeline and hands it to `OrgLearningService.run`. What the pass learns is
// covered by `org-learning.service.spec.ts`. What is asserted here is the
// part this file still owns: which events start a pass, with which close,
// and the started/completed markers that make it at most once per close.
//
// An in-memory timeline with the real OCC append; `OrgLearningService` is a
// jest.fn. No containers.
import { ConflictException } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import { OrgMemoryExtractionService } from './org-memory-extraction.service';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  orgByTenantId: jest.fn(async () => ({ slug: 'acme' })),
  withTenant: jest.fn(),
}));
const { orgByTenantId } = jest.requireMock('@landfall/persistence') as { orgByTenantId: jest.Mock };

const TENANT = '00000000-0000-7000-8000-000000000001';
const INCIDENT = '11111111-2222-4333-8444-555555555555';
const T0 = Date.parse('2026-10-01T10:00:00.000Z');
const at = (n: number): string => new Date(T0 + n * 1000).toISOString();

interface Harness {
  service: OrgMemoryExtractionService;
  timeline: TimelineEvent[];
  run: jest.Mock;
  subscribe: jest.Mock;
  deliver: (event?: { type?: string; payload?: Record<string, unknown>; streamKey?: string }) => Promise<void>;
  append: (type: string, payload: Record<string, unknown>, occurredAt?: string) => number;
  close: () => number;
  markers: (type: string) => TimelineEvent[];
}

function harness(opts: { runsReactors?: boolean } = {}): Harness {
  const timeline: TimelineEvent[] = [];
  const append = (type: string, payload: Record<string, unknown>, occurredAt?: string): number => {
    const seq = timeline.length;
    timeline.push({ seq, type, actorType: 'human', actorId: 'u-dana', occurredAt: occurredAt ?? new Date().toISOString(), payload } as TimelineEvent);
    return seq;
  };
  let handler: ((e: unknown) => Promise<void>) | undefined;
  const config = { runsBackgroundRole: () => opts.runsReactors ?? true };
  const bus = { subscribe: jest.fn(async (_s: string, h: (e: unknown) => Promise<void>) => { handler = h; }) };
  const incidents = {
    getTimeline: jest.fn(async () => [...timeline]),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, ev: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      if (ev.expectedSeq !== timeline.length) throw new ConflictException('seq');
      timeline.push({ seq: ev.expectedSeq, type: ev.type, actorType: 'system', actorId: 'system:extraction', occurredAt: new Date().toISOString(), payload: ev.payload } as TimelineEvent);
    }),
  };
  const run = jest.fn(async () => ({ status: 'learned', reviewId: 'r1', generatedBy: 'fallback', lessons: 1 }));
  const service = new OrgMemoryExtractionService(config as never, bus as never, incidents as never, {} as never, { run } as never);
  const deliver: Harness['deliver'] = async (event = {}) => {
    if (!handler) await service.onModuleInit();
    await handler?.({ streamKey: event.streamKey ?? `incident:${INCIDENT}`, type: event.type ?? 'status.changed', tenantId: TENANT, payload: event.payload ?? { status: 'resolved' } });
  };
  return {
    service,
    timeline,
    run,
    subscribe: bus.subscribe,
    deliver,
    append,
    close: () => append('status.changed', { status: 'resolved' }),
    markers: (type) => timeline.filter((e) => e.type === type),
  };
}

beforeEach(() => orgByTenantId.mockClear());

describe('OrgMemoryExtractionService: the trigger of the learning pass', () => {
  it('on a resolved status, hands the close to the learning pass with the tenant, the incident and the closing seq', async () => {
    const h = harness();
    h.append('incident.opened', { title: 'declared' });
    const closeSeq = h.close();

    await h.deliver();

    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.run).toHaveBeenCalledWith('acme', TENANT, INCIDENT, closeSeq);
    expect(h.markers('memory.extraction.started')).toHaveLength(1);
    expect(h.markers('memory.extraction.completed').map((m) => (m.payload as { closeSeq: number }).closeSeq)).toEqual([closeSeq]);
    // The started marker is claimed BEFORE the pass runs, the completed one after.
    expect(h.timeline.map((e) => e.type).slice(-2)).toEqual(['memory.extraction.started', 'memory.extraction.completed']);
  });

  it('never proposes: no memory.proposed is appended, whatever the pass returns', async () => {
    const h = harness();
    h.close();
    await h.deliver();
    expect(h.markers('memory.proposed')).toEqual([]);
    expect(h.timeline.map((e) => e.type)).toEqual(['status.changed', 'memory.extraction.started', 'memory.extraction.completed']);
  });

  it.each(['resolved', 'closed', 'mitigated', 'recovered', 'done', 'RESOLVED'])('a status of %s starts a pass', async (status) => {
    const h = harness();
    h.append('status.changed', { status });
    await h.deliver({ payload: { status } });
    expect(h.run).toHaveBeenCalledTimes(1);
  });

  it('ignores everything that is not a close: another status, another event type, another kind of stream', async () => {
    const h = harness();
    h.close();
    await h.deliver({ payload: { status: 'investigating' } });
    await h.deliver({ type: 'chat.message', payload: { text: 'resolved?' } });
    await h.deliver({ streamKey: 'architecture-source:abc' });
    expect(h.run).not.toHaveBeenCalled();
    expect(h.markers('memory.extraction.started')).toEqual([]);
  });

  it('does nothing for a tenant whose organization cannot be resolved', async () => {
    const h = harness();
    h.close();
    orgByTenantId.mockResolvedValueOnce(null);
    await h.deliver();
    expect(h.run).not.toHaveBeenCalled();
  });

  it('leaves the subscription to the background worker when this process does not own reactors', async () => {
    const h = harness({ runsReactors: false });
    await h.service.onModuleInit();
    expect(h.subscribe).not.toHaveBeenCalled();
  });
});

describe('OrgMemoryExtractionService: at most one pass per close', () => {
  it('a redelivery of the SAME close is a no-op: the marker is already there', async () => {
    const h = harness();
    h.close();
    await h.deliver();
    await h.deliver(); // redelivered, nothing new on the timeline

    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.markers('memory.extraction.started')).toHaveLength(1);
    expect(h.markers('memory.extraction.completed')).toHaveLength(1);
  });

  it('a reopen and a second close RE-RUNS the pass, for the new close', async () => {
    const h = harness();
    const firstClose = h.close();
    await h.deliver();
    h.append('status.changed', { status: 'investigating' });
    const secondClose = h.close();
    expect(secondClose).toBeGreaterThan(firstClose);

    await h.deliver();

    expect(h.run.mock.calls.map((c) => c[3])).toEqual([firstClose, secondClose]);
    expect(h.markers('memory.extraction.completed').map((m) => (m.payload as { closeSeq: number }).closeSeq)).toEqual([firstClose, secondClose]);
  });

  it('a pass that throws leaves no completion marker, and is not retried while its claim is fresh', async () => {
    const h = harness();
    h.close();
    h.run.mockRejectedValueOnce(new Error('database went away'));

    await h.deliver(); // never throws to the bus
    expect(h.markers('memory.extraction.started')).toHaveLength(1);
    expect(h.markers('memory.extraction.completed')).toEqual([]);

    await h.deliver(); // the claim is seconds old: another replica may still be on it
    expect(h.run).toHaveBeenCalledTimes(1);
  });

  it('a claim abandoned for longer than the window is taken over, and the pass is asked again for the same close', async () => {
    const h = harness();
    const closeSeq = h.close();
    // A claimer that crashed ten minutes ago: started, never completed.
    h.append('memory.extraction.started', { at: at(0) }, new Date(Date.now() - 10 * 60_000).toISOString());

    await h.deliver();

    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.run).toHaveBeenCalledWith('acme', TENANT, INCIDENT, closeSeq);
    expect(h.markers('memory.extraction.started')).toHaveLength(2);
    expect(h.markers('memory.extraction.completed')).toHaveLength(1);
  });

  it('a completion marker written before per-close markers existed (no closeSeq) still counts for the close it followed', async () => {
    const h = harness();
    h.close();
    h.append('memory.extraction.started', { at: at(99) });
    h.append('memory.extraction.completed', { at: at(99) }); // legacy shape
    await h.deliver();
    expect(h.run).not.toHaveBeenCalled();
  });

  it('two deliveries of the same close racing in one process run the pass once', async () => {
    const h = harness();
    h.close();
    let release: () => void = () => undefined;
    h.run.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ status: 'empty' }); }));

    const first = h.deliver();
    await new Promise((r) => setImmediate(r));
    await h.deliver(); // lands while the first is still in flight
    release();
    await first;

    expect(h.run).toHaveBeenCalledTimes(1);
  });
});

// Review round 2026-10-02 (R4, R5): the marker names the close that was
// LEARNED, a newer close is looked for after marking, and the recovery sweep
// has a way in.
describe('OrgMemoryExtractionService: a close that lands during a pass (R5)', () => {
  const completed = (h: Harness) => h.markers('memory.extraction.completed').map((m) => m.payload as { closeSeq: number; result: string });

  it('stamps the completion marker with the close it learned and how the pass ended', async () => {
    const h = harness();
    const closeSeq = h.close();
    await h.deliver();
    expect(completed(h)).toEqual([expect.objectContaining({ closeSeq, result: 'learned' })]);
  });

  it('a reopen and a second close DURING the pass: the marker names the first close, and the second gets its own pass in the same call', async () => {
    const h = harness();
    const firstClose = h.close();
    let secondClose = -1;
    h.run.mockImplementationOnce(async () => {
      // While the model is thinking: reopened, more work, closed again. That
      // close's own bus event is dropped by the in-flight guard.
      h.append('status.changed', { status: 'investigating' });
      secondClose = h.close();
      await h.deliver();
      return { status: 'learned' };
    });
    h.run.mockImplementationOnce(async () => ({ status: 'empty' }));

    await h.deliver();

    expect(h.run.mock.calls.map((c) => c[3])).toEqual([firstClose, secondClose]);
    expect(completed(h)).toEqual([expect.objectContaining({ closeSeq: firstClose, result: 'learned' }), expect.objectContaining({ closeSeq: secondClose, result: 'empty' })]);
    expect(h.markers('memory.extraction.started')).toHaveLength(2);
  });

  it('a reopen with no second close during the pass is not a new close: one pass, one marker', async () => {
    const h = harness();
    const closeSeq = h.close();
    h.run.mockImplementationOnce(async () => {
      h.append('status.changed', { status: 'investigating' });
      return { status: 'learned' };
    });
    await h.deliver();
    expect(h.run).toHaveBeenCalledTimes(1);
    expect(completed(h)).toEqual([expect.objectContaining({ closeSeq })]);
  });

  it('is bounded: an incident closed again during every pass is learned three times in one call, and the rest is left to its own event', async () => {
    const h = harness();
    h.close();
    h.run.mockImplementation(async () => {
      h.append('status.changed', { status: 'investigating' });
      h.close();
      return { status: 'learned' };
    });
    await h.deliver();
    expect(h.run).toHaveBeenCalledTimes(3);
  });

  it('an incident reopened between the event and the claim closes its claim as not-closed and runs nothing', async () => {
    const h = harness();
    h.append('incident.opened', { title: 'declared' });
    await h.service.resume('acme', TENANT, INCIDENT);
    expect(h.run).not.toHaveBeenCalled();
    expect(completed(h)).toEqual([expect.objectContaining({ closeSeq: -1, result: 'not-closed' })]);
  });
});

describe('OrgMemoryExtractionService.resume: the recovery sweep\'s way in (R4)', () => {
  it('finishes an abandoned claim for the latest close', async () => {
    const h = harness();
    const closeSeq = h.close();
    h.append('memory.extraction.started', { at: at(0) }, new Date(Date.now() - 10 * 60_000).toISOString());

    await h.service.resume('acme', TENANT, INCIDENT);

    expect(h.run).toHaveBeenCalledWith('acme', TENANT, INCIDENT, closeSeq);
    expect(h.markers('memory.extraction.completed')).toHaveLength(1);
  });

  it('leaves a completed close alone, and a claim that is still fresh', async () => {
    const done = harness();
    done.close();
    await done.deliver();
    await done.service.resume('acme', TENANT, INCIDENT);
    expect(done.run).toHaveBeenCalledTimes(1);

    const fresh = harness();
    fresh.close();
    fresh.append('memory.extraction.started', { at: at(0) }); // seconds old
    await fresh.service.resume('acme', TENANT, INCIDENT);
    expect(fresh.run).not.toHaveBeenCalled();
  });

  it('throws what the pass throws, so the sweep can count it, and leaves the close unmarked for the next sweep', async () => {
    const h = harness();
    h.close();
    h.run.mockRejectedValueOnce(new Error('model unavailable'));
    await expect(h.service.resume('acme', TENANT, INCIDENT)).rejects.toThrow('model unavailable');
    expect(h.markers('memory.extraction.completed')).toEqual([]);
  });
});
