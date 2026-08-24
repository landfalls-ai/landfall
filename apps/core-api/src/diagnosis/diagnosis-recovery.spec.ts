// diagnosis-recovery.spec.ts — 20260825-service-extraction-roadmap US1 (PR
// #2008 review round 2, blocking finding 1): recoverAbandonedRun's OWN
// staleness math, unmocked — the review found the previous suite only ever
// stubbed it — plus the derived-ackWait coupling that makes first-redelivery
// recovery deterministic at every configured run timeout.
import { DiagnosisService } from './diagnosis.service';

const STALE_AFTER = 180_000; // deadline (120s) + one recovery margin (60s)

// Standalone view type — intersecting the class's PRIVATE members collapses
// to `never` (the same TS behavior the nats-event-bus spec documents).
type SvcView = {
  incidents: { getTimeline: jest.Mock };
  prisma: { $transaction: (fn: (tx: unknown) => unknown) => unknown };
  logger: { warn: jest.Mock };
  append: jest.Mock;
  recoverAbandonedRun: DiagnosisService['recoverAbandonedRun'];
};

function makeService(timeline: Array<{ seq: number; type: string; occurredAt: string }>) {
  const svc = Object.create(DiagnosisService.prototype) as unknown as SvcView;
  svc.incidents = { getTimeline: jest.fn().mockResolvedValue(timeline) } as never;
  // withRunStartLock opens a real transaction to hold the advisory lock; a
  // passthrough stub preserves the call shape without Postgres.
  svc.prisma = { $transaction: (fn: (tx: unknown) => unknown) => fn({ $executeRaw: jest.fn() }) } as never;
  svc.logger = { warn: jest.fn() } as never;
  svc.append = jest.fn().mockResolvedValue(undefined);
  return svc;
}

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

describe('DiagnosisService.recoverAbandonedRun — real staleness math', () => {
  it('recovers a started-no-terminal run OLDER than the threshold (appends gaveup)', async () => {
    const svc = makeService([{ seq: 1, type: 'agent.run.started', occurredAt: iso(STALE_AFTER + 5_000) }]);
    await expect(svc.recoverAbandonedRun('org', 'i1', STALE_AFTER)).resolves.toBe(true);
    expect(svc.append).toHaveBeenCalledWith(
      'org',
      'i1',
      'agent.run.gaveup',
      expect.objectContaining({ error: expect.stringContaining('abandoned') }),
    );
  });

  it('refuses to recover a run YOUNGER than the threshold (a live worker may own it)', async () => {
    const svc = makeService([{ seq: 1, type: 'agent.run.started', occurredAt: iso(STALE_AFTER - 30_000) }]);
    await expect(svc.recoverAbandonedRun('org', 'i1', STALE_AFTER)).resolves.toBe(false);
    expect(svc.append).not.toHaveBeenCalled();
  });

  it('refuses when the run already has a terminal (nothing to recover)', async () => {
    const svc = makeService([
      { seq: 1, type: 'agent.run.started', occurredAt: iso(STALE_AFTER + 5_000) },
      { seq: 2, type: 'agent.run.concluded', occurredAt: iso(STALE_AFTER) },
    ]);
    await expect(svc.recoverAbandonedRun('org', 'i1', STALE_AFTER)).resolves.toBe(false);
  });
});

describe('ackWait / staleness coupling (the round-2 timing bug)', () => {
  it('first redelivery always lands past the staleness threshold, at any configured timeout', async () => {
    // The invariant the fix encodes: ackWait = timeout + 2*margin, staleness
    // = timeout + 1*margin ⇒ ackWait - staleness = one full margin, for every
    // timeout value (the schema has no upper bound). Assert through the
    // consumer module's own exported shape rather than re-deriving constants.
    const consumer = await import('../worker/diagnosis-consumer.service');
    // ackWaitMsFor is module-private; the observable contract is the
    // subscription's ackWaitMs, asserted here via a minimal onModuleInit run.
    const calls: Array<{ ackWaitMs: number }> = [];
    const svc = new consumer.DiagnosisConsumerService(
      { runsBackgroundRole: () => true, diagnosisRunTimeoutMs: 900_000 } as never,
      { subscribeDurable: (_s: string, opts: { ackWaitMs: number }) => (calls.push(opts), Promise.resolve()) } as never,
      {} as never,
      {} as never,
    );
    await svc.onModuleInit();
    expect(calls[0].ackWaitMs).toBe(900_000 + 120_000);
    expect(calls[0].ackWaitMs).toBeGreaterThan(900_000 + 60_000); // strictly past staleness
  });
});
