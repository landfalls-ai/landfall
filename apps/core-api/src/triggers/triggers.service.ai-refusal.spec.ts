// triggers.service.ai-refusal.spec.ts: specs/20261010-cost-guardrails, review S2 of PR #2354.
//
// A monitoring webhook opens an incident and, when DIAGNOSIS_AUTOSTART is on, starts the investigation in
// the same process (trigger-ingest runs the launcher inline). When the AI guard refuses that run, the
// incident is still open and intake is unaffected, but the room used to learn nothing: the only trace was
// a log line. The refusal now reaches the room as an `agent.run.gaveup` event carrying the reason.
import { Logger } from '@nestjs/common';
import { AiGuardrailException } from '../ai-guardrails/ai-guardrail.exception';
import { TriggersService } from './triggers.service';

const ORG = { id: 'tenant-1', slug: 'acme' };
const settle = () => new Promise((resolve) => setImmediate(resolve));

function build(launch: jest.Mock) {
  const diagnosis = { launch, recordRefused: jest.fn(async () => undefined) };
  const service = new TriggersService(
    {} as never,
    {} as never,
    {} as never,
    { diagnosisAutostart: true } as never,
    diagnosis as never,
    {} as never,
    undefined,
    undefined,
    {} as never,
  );
  const autostart = (incidentId = 'inc-1', actor = 'trigger') =>
    (service as unknown as { autostartDiagnosis(o: typeof ORG, i: string, a: string): void }).autostartDiagnosis(ORG, incidentId, actor);
  return { diagnosis, autostart };
}

const refusal = { ok: false as const, code: 'org_daily_cap' as const, status: 429 as const, message: 'This organization has used its limit of 20 investigations.' };

describe('webhook started investigations and the AI guard (S2)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('a run the guard refuses is recorded in the room, with the reason', async () => {
    const launch = jest.fn(async () => {
      throw new AiGuardrailException(refusal);
    });
    const { diagnosis, autostart } = build(launch);
    autostart('inc-9');
    await settle();
    expect(launch).toHaveBeenCalledWith('acme', 'inc-9', 'trigger', 'tenant-1');
    expect(diagnosis.recordRefused).toHaveBeenCalledWith('acme', 'inc-9', refusal);
  });

  it('an ordinary failure is only logged: it is not a refusal and does not touch the room', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { diagnosis, autostart } = build(jest.fn(async () => Promise.reject(new Error('nats down'))));
    autostart();
    await settle();
    expect(diagnosis.recordRefused).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('auto-start diagnosis failed: nats down'));
  });

  it('a successful launch records nothing', async () => {
    const { diagnosis, autostart } = build(jest.fn(async () => ({ status: 'started', incidentId: 'inc-1' })));
    autostart();
    await settle();
    expect(diagnosis.recordRefused).not.toHaveBeenCalled();
  });

  it('a failure to record the refusal never escapes: the trigger response is not affected', async () => {
    const launch = jest.fn(async () => {
      throw new AiGuardrailException(refusal);
    });
    const { diagnosis, autostart } = build(launch);
    diagnosis.recordRefused.mockRejectedValueOnce(new Error('append failed'));
    expect(() => autostart()).not.toThrow();
    await settle(); // an unhandled rejection here would fail the run
  });
});
