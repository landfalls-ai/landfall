// diagnosis-consumer.spec.ts — 20260825-service-extraction-roadmap US1 (PR
// #2008 review): unit coverage for exactly the branches the review flagged as
// untested — above all the STARTED-BUT-NOT-TERMINAL redelivery, the case the
// first draft silently dropped (blocking finding 1).
import { ConflictException } from '@nestjs/common';
import { DiagnosisConsumerService, jobSatisfied } from './diagnosis-consumer.service';
import type { DomainEvent } from '@landfall/events';

const T0 = '2026-08-25T10:00:00.000Z';
const T1 = '2026-08-25T10:00:05.000Z';

const started = (seq: number, at: string) => ({ seq, type: 'agent.run.started', occurredAt: at });
const concluded = (seq: number) => ({ seq, type: 'agent.run.concluded', occurredAt: T1 });

function jobEvent(requestedAt = T0): DomainEvent {
  return {
    id: 'e1',
    tenantId: 't1',
    type: 'diagnosis.run.requested',
    streamKey: 'diagnosis-run:i1',
    seq: 1,
    actorType: 'system',
    actorId: 'test',
    payload: { tenantId: 't1', slug: 'org', incidentId: 'i1', requestedBy: 'test', requestedAt },
    occurredAt: requestedAt,
  };
}

function makeService(overrides: {
  timeline?: unknown[];
  executeRun?: jest.Mock;
  recover?: jest.Mock;
}) {
  const executeRun = overrides.executeRun ?? jest.fn().mockResolvedValue({ status: 'finished' });
  const recover = overrides.recover ?? jest.fn().mockResolvedValue(false);
  const svc = new DiagnosisConsumerService(
    { runsBackgroundRole: () => true, diagnosisRunTimeoutMs: 120_000 } as never,
    { subscribeDurable: jest.fn() } as never,
    { executeRun, recoverAbandonedRun: recover } as never,
    { getTimeline: jest.fn().mockResolvedValue(overrides.timeline ?? []) } as never,
  ) as unknown as {
    onJob(e: DomainEvent, ack: () => void): Promise<void>;
    incidents: { getTimeline: jest.Mock };
  };
  return { svc, executeRun, recover };
}

describe('jobSatisfied — the terminal-aware idempotency decision', () => {
  it('a started run WITH a later terminal satisfies the request', () => {
    expect(jobSatisfied([started(1, T1), concluded(2)], T0)).toBe(true);
  });

  it('a bare started run with NO terminal does NOT satisfy (blocking finding 1)', () => {
    expect(jobSatisfied([started(1, T1)], T0)).toBe(false);
  });

  it('a run started BEFORE the request never satisfies it, terminal or not', () => {
    expect(jobSatisfied([started(1, '2026-08-25T09:00:00.000Z'), concluded(2)], T0)).toBe(false);
  });
});

describe('DiagnosisConsumerService.onJob — ack discipline', () => {
  it('satisfied request: acks and never executes', async () => {
    const { svc, executeRun } = makeService({ timeline: [started(1, T1), concluded(2)] });
    const ack = jest.fn();
    await svc.onJob(jobEvent(), ack);
    expect(ack).toHaveBeenCalledTimes(1);
    expect(executeRun).not.toHaveBeenCalled();
  });

  it('unsatisfied request: executes then acks', async () => {
    const { svc, executeRun } = makeService({ timeline: [] });
    const ack = jest.fn();
    await svc.onJob(jobEvent(), ack);
    expect(executeRun).toHaveBeenCalledWith('org', 'i1', 'test', {});
    expect(ack).toHaveBeenCalledTimes(1);
  });

  it('Conflict on an ABANDONED run: recovers, re-executes, acks (the crash window)', async () => {
    const executeRun = jest
      .fn()
      .mockRejectedValueOnce(new ConflictException('active'))
      .mockResolvedValueOnce({ status: 'finished' });
    const recover = jest.fn().mockResolvedValue(true);
    const { svc } = makeService({ timeline: [started(1, T1)], executeRun, recover });
    const ack = jest.fn();
    await svc.onJob(jobEvent(), ack);
    expect(recover).toHaveBeenCalledWith('org', 'i1', 180_000);
    expect(executeRun).toHaveBeenCalledTimes(2);
    expect(ack).toHaveBeenCalledTimes(1);
  });

  it('Conflict on a FRESH run: leaves the delivery UNACKED so a later redelivery can recover or drop it (review round 2)', async () => {
    const executeRun = jest.fn().mockRejectedValue(new ConflictException('active'));
    const recover = jest.fn().mockResolvedValue(false);
    const { svc } = makeService({ timeline: [started(1, T1)], executeRun, recover });
    const ack = jest.fn();
    await svc.onJob(jobEvent(), ack);
    expect(executeRun).toHaveBeenCalledTimes(1);
    expect(ack).not.toHaveBeenCalled();
  });

  it('post-recovery non-Conflict failure leaves the delivery UNACKED (review round 2, non-blocking)', async () => {
    const executeRun = jest
      .fn()
      .mockRejectedValueOnce(new ConflictException('active'))
      .mockRejectedValueOnce(new Error('pg down'));
    const recover = jest.fn().mockResolvedValue(true);
    const { svc } = makeService({ timeline: [started(1, T1)], executeRun, recover });
    const ack = jest.fn();
    await svc.onJob(jobEvent(), ack);
    expect(ack).not.toHaveBeenCalled();
  });

  it('recovery infrastructure failure: NO ack, so JetStream redelivers', async () => {
    const executeRun = jest.fn().mockRejectedValue(new ConflictException('active'));
    const recover = jest.fn().mockRejectedValue(new Error('db down'));
    const { svc } = makeService({ timeline: [started(1, T1)], executeRun, recover });
    const ack = jest.fn();
    await svc.onJob(jobEvent(), ack);
    expect(ack).not.toHaveBeenCalled();
  });

  it('timeline read failure: NO ack, so JetStream redelivers', async () => {
    const { svc } = makeService({});
    (svc as unknown as { incidents: { getTimeline: jest.Mock } }).incidents.getTimeline = jest
      .fn()
      .mockRejectedValue(new Error('pg down'));
    const ack = jest.fn();
    await svc.onJob(jobEvent(), ack);
    expect(ack).not.toHaveBeenCalled();
  });
});
