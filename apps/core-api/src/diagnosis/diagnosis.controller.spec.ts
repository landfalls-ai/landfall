// diagnosis.controller.spec.ts — 112-diagnosis-run-scope-fix, US3/T014.
//
// `guardAlreadyRunning` is a pure fold over the incident's own timeline (no
// new persisted state — see the guard's own doc comment). A Testcontainers
// integration test for this specific guard turned out to be inherently racy
// in THIS repo's test environment: `esm-loader.ts`'s dynamic import of
// `@landfall/diagnosis-agent` fails immediately under Jest (a pre-existing,
// unrelated limitation — see tasks.md T007/T013), which makes a real run
// reach its OWN terminal `agent.run.gaveup` event within milliseconds of
// `agent.run.started` — too fast to reliably observe the "still running"
// window a Testcontainers HTTP round-trip needs. The guard itself is a pure
// function of whatever timeline it's handed, so it is exercised directly
// here instead — deterministic, no infra, no timing dependency — which
// verifies the actual logic more strictly than a race-prone integration test
// could anyway.
import { ConflictException } from '@nestjs/common';
import { DiagnosisController } from './diagnosis.controller';
import type { IncidentsService } from '../incidents/incidents.service';
import type { DiagnosisService } from './diagnosis.service';

type TL = Array<{ seq: number; type: string }>;

function buildController(timeline: TL, state: { status?: string } = {}) {
  const incidents = {
    getTimeline: jest.fn().mockResolvedValue(timeline),
    getState: jest.fn().mockResolvedValue({ state }),
  } as unknown as IncidentsService;
  const diagnosis = {
    startRun: jest.fn().mockResolvedValue({ status: 'started', incidentId: 'inc-1' }),
  } as unknown as DiagnosisService;
  const controller = new DiagnosisController(diagnosis, incidents);
  return { controller, incidents, diagnosis };
}

const req = { user: { sub: 'user-1' } } as never;

describe('DiagnosisController.diagnose — guardAlreadyRunning (112-diagnosis-run-scope-fix, US3)', () => {
  it('refuses (409) when the most recent agent.run.started has no later terminal event', async () => {
    const timeline: TL = [{ seq: 0, type: 'incident.triggered' }, { seq: 1, type: 'agent.run.started' }];
    const { controller, diagnosis } = buildController(timeline);

    await expect(controller.diagnose('org', 'inc-1', req)).rejects.toThrow(ConflictException);
    expect(diagnosis.startRun).not.toHaveBeenCalled();
  });

  it('allows starting when the most recent run already concluded', async () => {
    const timeline: TL = [
      { seq: 0, type: 'incident.triggered' },
      { seq: 1, type: 'agent.run.started' },
      { seq: 2, type: 'agent.run.concluded' },
    ];
    const { controller, diagnosis } = buildController(timeline);

    await controller.diagnose('org', 'inc-1', req);
    expect(diagnosis.startRun).toHaveBeenCalledWith('org', 'inc-1', 'user-1');
  });

  it('allows starting when the most recent run already gave up', async () => {
    const timeline: TL = [
      { seq: 0, type: 'incident.triggered' },
      { seq: 1, type: 'agent.run.started' },
      { seq: 2, type: 'agent.run.gaveup' },
    ];
    const { controller, diagnosis } = buildController(timeline);

    await controller.diagnose('org', 'inc-1', req);
    expect(diagnosis.startRun).toHaveBeenCalledWith('org', 'inc-1', 'user-1');
  });

  it('allows starting when no run has ever started for this incident', async () => {
    const timeline: TL = [{ seq: 0, type: 'incident.triggered' }];
    const { controller, diagnosis } = buildController(timeline);

    await controller.diagnose('org', 'inc-1', req);
    expect(diagnosis.startRun).toHaveBeenCalledWith('org', 'inc-1', 'user-1');
  });

  it('refuses on the SECOND started run too, if that second one has not terminated either', async () => {
    // A prior started/concluded pair, then a second started with nothing after it.
    const timeline: TL = [
      { seq: 0, type: 'agent.run.started' },
      { seq: 1, type: 'agent.run.concluded' },
      { seq: 2, type: 'agent.run.started' },
    ];
    const { controller, diagnosis } = buildController(timeline);

    await expect(controller.diagnose('org', 'inc-1', req)).rejects.toThrow(ConflictException);
    expect(diagnosis.startRun).not.toHaveBeenCalled();
  });
});
