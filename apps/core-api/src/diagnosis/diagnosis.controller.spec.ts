// diagnosis.controller.spec.ts
//
// 112-diagnosis-run-scope-fix (US3): the "is a run already active" guard
// used to live here as a read-then-decide check before calling startRun() —
// a check-then-act race an automated review correctly caught (PR #1928):
// two concurrent requests could both read "no active run" before either had
// written anything. It now lives INSIDE DiagnosisService.startRun() itself,
// atomic with the agent.run.started write under a Postgres advisory lock
// (see diagnosis.service.ts's isRunActive/withRunStartLock and
// diagnosis-run-concurrency.integration-spec.ts for the real
// concurrent-request proof). This file now covers what's actually still
// controller-level logic: guardDemoGate.
import { ConflictException } from '@nestjs/common';
import { DiagnosisController } from './diagnosis.controller';
import type { IncidentsService } from '../incidents/incidents.service';
import type { DiagnosisLauncher } from './diagnosis-launcher';

type TL = Array<{ seq: number; type: string }>;

function buildController(timeline: TL, state: { status?: string } = {}) {
  const incidents = {
    getTimeline: jest.fn().mockResolvedValue(timeline),
    getState: jest.fn().mockResolvedValue({ state }),
  } as unknown as IncidentsService;
  const diagnosis = {
    launch: jest.fn().mockResolvedValue({ status: 'started', incidentId: 'inc-1' }),
  } as unknown as DiagnosisLauncher;
  const controller = new DiagnosisController(diagnosis, incidents);
  return { controller, incidents, diagnosis };
}

const req = { user: { sub: 'user-1' } } as never;

describe('DiagnosisController.diagnose — guardDemoGate', () => {
  it('starts the run normally for an ordinary (non-demo) incident', async () => {
    const timeline: TL = [{ seq: 0, type: 'incident.triggered' }];
    const { controller, diagnosis } = buildController(timeline);

    await controller.diagnose('org', 'inc-1', req);
    expect(diagnosis.launch).toHaveBeenCalledWith('org', 'inc-1', 'user-1', undefined, {});
  });

  it('refuses a premature manual start on a demo incident with neither LocalStack nor an agent connected', async () => {
    const timeline: TL = [{ seq: 0, type: 'demo.marked' }];
    const { controller, diagnosis } = buildController(timeline, { status: 'open' });

    await expect(controller.diagnose('org', 'inc-1', req)).rejects.toThrow(ConflictException);
    expect(diagnosis.launch).not.toHaveBeenCalled();
  });

  it('is unaffected by a demo incident that has already been archived', async () => {
    const timeline: TL = [{ seq: 0, type: 'demo.marked' }];
    const { controller, diagnosis } = buildController(timeline, { status: 'archived' });

    await controller.diagnose('org', 'inc-1', req);
    expect(diagnosis.launch).toHaveBeenCalledWith('org', 'inc-1', 'user-1', undefined, {});
  });
});

describe('DiagnosisController.diagnose — no controller-level "already running" re-check (moved to the service)', () => {
  it('calls startRun() unconditionally for an ordinary incident regardless of prior run history — DiagnosisService itself decides', async () => {
    // A timeline showing an unterminated agent.run.started would have been
    // refused HERE before this fix; now the controller has no opinion about
    // it at all — startRun() is always attempted, and IT throws (atomically,
    // under its own lock) if a run is genuinely still active. This test
    // exists to lock that the controller stopped duplicating that decision.
    const timeline: TL = [
      { seq: 0, type: 'incident.triggered' },
      { seq: 1, type: 'agent.run.started' },
    ];
    const { controller, diagnosis } = buildController(timeline);

    await controller.diagnose('org', 'inc-1', req);
    expect(diagnosis.launch).toHaveBeenCalledWith('org', 'inc-1', 'user-1', undefined, {});
  });
});

// specs/20260921-101054-war-room-chat-context (FR-027, T048): the optional body.
describe('DiagnosisController.diagnose — optional { focus } body', () => {
  it('passes a body focus to the launcher, and an empty options object when the body carries none', async () => {
    const { controller, diagnosis } = buildController([{ seq: 0, type: 'incident.triggered' }]);
    await controller.diagnose('org', 'inc-1', req, { focus: 'the CDN origin' });
    expect(diagnosis.launch).toHaveBeenLastCalledWith('org', 'inc-1', 'user-1', undefined, { focus: 'the CDN origin' });
    await controller.diagnose('org', 'inc-1', req, {});
    expect(diagnosis.launch).toHaveBeenLastCalledWith('org', 'inc-1', 'user-1', undefined, {});
  });
});
