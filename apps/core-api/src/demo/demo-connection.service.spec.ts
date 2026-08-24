// demo-connection.service.spec.ts — offline unit coverage of FR-009's
// dual-connection gate: the investigator starts only once BOTH signals are
// true, and starts exactly once even under repeated/concurrent polling.
// No Nest, no real DB — IncidentsService/DiagnosisService are stubbed with an
// in-memory event log so appendEvent's optimistic-concurrency semantics
// (used by the real service) are exercised faithfully.
import { DemoConnectionService, LOCALSTACK_CONFIRMED_EVENT } from './demo-connection.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { DiagnosisLauncher } from '../diagnosis/diagnosis-launcher';

interface FakeEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

function makeFakeIncidents() {
  const events: FakeEvent[] = [];
  const incidents = {
    getTimeline: jest.fn(async () => events.map((e) => ({ ...e }))),
    appendEvent: jest.fn(async (_slug: string, _id: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      if (events.some((e) => e.seq === dto.expectedSeq)) {
        const { ConflictException } = await import('@nestjs/common');
        throw new ConflictException('seq taken');
      }
      events.push({ seq: dto.expectedSeq, type: dto.type, payload: dto.payload });
      return {};
    }),
  } as unknown as IncidentsService;
  return { incidents, events };
}

function joinedEventPayload() {
  return { humanActorId: 'user-1', agentInstanceId: 'agent-1', kind: 'member', displayName: 'Ada' };
}

describe('DemoConnectionService — FR-009 dual-connection gate', () => {
  it('does NOT start the investigator when only LocalStack is confirmed', async () => {
    const { incidents } = makeFakeIncidents();
    const startRun = jest.fn();
    const diagnosis = { launch: startRun } as unknown as DiagnosisLauncher;
    const svc = new DemoConnectionService(incidents, diagnosis);

    await svc.confirmLocalstack('acme', 'incident-1', 'user-1');

    expect(startRun).not.toHaveBeenCalled();
  });

  it('does NOT start the investigator when only the agent has joined', async () => {
    const { incidents, events } = makeFakeIncidents();
    events.push({ seq: 0, type: 'edge.participant.joined', payload: joinedEventPayload() });
    const startRun = jest.fn();
    const diagnosis = { launch: startRun } as unknown as DiagnosisLauncher;
    const svc = new DemoConnectionService(incidents, diagnosis);

    const status = await svc.checkAndMaybeStart('acme', 'incident-1', 'user-1');

    expect(status.agentConnected).toBe(true);
    expect(status.localstackConfirmed).toBe(false);
    expect(startRun).not.toHaveBeenCalled();
  });

  it('starts the investigator exactly once when both signals become true, even if checked repeatedly', async () => {
    const { incidents, events } = makeFakeIncidents();
    events.push({ seq: 0, type: 'edge.participant.joined', payload: joinedEventPayload() });
    const startRun = jest.fn().mockResolvedValue({ status: 'started' });
    const diagnosis = { launch: startRun } as unknown as DiagnosisLauncher;
    const svc = new DemoConnectionService(incidents, diagnosis);

    await svc.confirmLocalstack('acme', 'incident-1', 'user-1');
    // Simulate the wizard polling several more times after both are already true.
    await svc.checkAndMaybeStart('acme', 'incident-1', 'user-1');
    await svc.checkAndMaybeStart('acme', 'incident-1', 'user-1');

    expect(events.some((e) => e.type === LOCALSTACK_CONFIRMED_EVENT)).toBe(true);
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(startRun).toHaveBeenCalledWith('acme', 'incident-1', 'user-1');
  });

  // #1048: a skipped guided demo is archived before any investigation — its
  // scenario data was never seeded, so an auto-run is guaranteed zero findings.
  it('does NOT start the investigator on an archived (skipped) incident even with both signals true', async () => {
    const { incidents, events } = makeFakeIncidents();
    events.push({ seq: 0, type: 'edge.participant.joined', payload: joinedEventPayload() });
    events.push({ seq: 1, type: 'status.changed', payload: { status: 'archived', reason: 'skipped' } });
    const startRun = jest.fn();
    const diagnosis = { launch: startRun } as unknown as DiagnosisLauncher;
    const svc = new DemoConnectionService(incidents, diagnosis);

    const status = await svc.confirmLocalstack('acme', 'incident-1', 'user-1');

    expect(startRun).not.toHaveBeenCalled();
    expect(status.investigationStarted).toBe(false);
  });

  it('still starts when a later status.changed re-opened the incident after an archive', async () => {
    const { incidents, events } = makeFakeIncidents();
    events.push({ seq: 0, type: 'edge.participant.joined', payload: joinedEventPayload() });
    events.push({ seq: 1, type: 'status.changed', payload: { status: 'archived', reason: 'skipped' } });
    events.push({ seq: 2, type: 'status.changed', payload: { status: 'investigating' } });
    const startRun = jest.fn().mockResolvedValue({});
    const diagnosis = { launch: startRun } as unknown as DiagnosisLauncher;
    const svc = new DemoConnectionService(incidents, diagnosis);

    const status = await svc.confirmLocalstack('acme', 'incident-1', 'user-1');

    expect(startRun).toHaveBeenCalledTimes(1);
    expect(status.investigationStarted).toBe(true);
  });

  it('reports investigationStarted true once started', async () => {
    const { incidents, events } = makeFakeIncidents();
    events.push({ seq: 0, type: 'edge.participant.joined', payload: joinedEventPayload() });
    const diagnosis = { launch: jest.fn().mockResolvedValue({}) } as unknown as DiagnosisLauncher;
    const svc = new DemoConnectionService(incidents, diagnosis);

    const status = await svc.confirmLocalstack('acme', 'incident-1', 'user-1');

    expect(status.investigationStarted).toBe(true);
  });
});
