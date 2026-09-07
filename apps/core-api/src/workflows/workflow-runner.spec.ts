// workflow-runner.spec.ts — the WorkflowRunner port (pluggable-core T119,
// research R24): the default `steps` runner still runs a stage exactly as
// before (same fixtures as workflow-step-runner.spec.ts), the in-memory runner
// records the call, the subscriber dispatches through whichever runner is
// bound, and the resolver's three outcomes.
import type { AppConfigService } from '@landfall/config';
import type { DomainEvent } from '@landfall/events';
import { InMemoryWorkflowRunner } from './in-memory-workflow-runner';
import { resolveWorkflowRunner } from './resolve-workflow-runner';
import type { WorkflowRunner } from './runner.port';
import { WORKFLOW_FINDING_EVENT_TYPE, type WorkflowConfig } from './workflow-config.types';
import { WorkflowStepRunnerService } from './workflow-step-runner.service';
import { WorkflowStepSubscriber } from './workflow-step-subscriber';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
  orgByTenantId: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

function fakeIncidents() {
  const appended: Array<{ type: string; payload: unknown; actorId: string }> = [];
  const timeline: Array<{ type: string; payload: Record<string, unknown>; seq: number }> = [];
  return {
    incidents: {
      getTimeline: jest.fn(async () => timeline),
      appendSystemEvent: jest.fn(async (_slug: string, _id: string, dto: { type: string; payload: unknown }, actorId: string) => {
        const entry = { ...dto, seq: timeline.length, actorId } as unknown as { type: string; payload: Record<string, unknown>; seq: number };
        timeline.push(entry);
        appended.push({ type: dto.type, payload: dto.payload, actorId });
        return entry;
      }),
    },
    appended,
  };
}

function makeStepsRunner(config: WorkflowConfig | null, invoke = jest.fn(async () => ({ ok: true, data: {} }))) {
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT_ID);
  persistence.orgByTenantId.mockResolvedValue({ workflowConfig: config, slug: 'acme' });
  const { incidents, appended } = fakeIncidents();
  const signals = {
    resolveContext: jest.fn(async () => ({ ctx: { tenantId: TENANT_ID, actorId: 'system:workflow' }, entity: { kind: 'unknown', id: 'inc-1' } })),
    invoke,
  } as never;
  const remediation = { proposeAsSystem: jest.fn() } as never;
  const runner = new WorkflowStepRunnerService({} as never, incidents as never, signals, remediation);
  return { runner, appended, invoke };
}

const config = (workflowRunner: string, nodeEnv = 'test') =>
  ({ workflowRunner, nodeEnv }) as unknown as Pick<AppConfigService, 'workflowRunner' | 'nodeEnv'>;

const stageEvent = (type: string, payload: Record<string, unknown>): DomainEvent =>
  ({ type, payload, streamKey: 'incident:inc-1', tenantId: TENANT_ID }) as unknown as DomainEvent;

describe('WorkflowRunner port (T119)', () => {
  it('the default steps runner implements the port and runs a stage as before', async () => {
    const wf: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'query_metrics', enabled: true }], actionSteps: [] } },
    };
    const { runner, appended, invoke } = makeStepsRunner(wf);
    const port: WorkflowRunner = runner;
    expect(port.name).toBe('steps');
    expect(port.capabilities()).toEqual({ durable: false });

    await port.runStage('acme', 'inc-1', 'converging');

    expect(invoke).toHaveBeenCalledWith('datadog', 'query_metrics', {}, expect.anything(), 'inc-1');
    expect(appended.some((e) => e.type === WORKFLOW_FINDING_EVENT_TYPE)).toBe(true);
  });

  it('the in-memory runner records the call and runs nothing', async () => {
    const runner = new InMemoryWorkflowRunner('test');
    expect(runner.name).toBe('memory');
    expect(runner.capabilities()).toEqual({ durable: false });
    await runner.runStage('acme', 'inc-1', 'mitigating');
    expect(runner.calls).toEqual([{ slug: 'acme', incidentId: 'inc-1', stage: 'mitigating' }]);
  });

  it('the in-memory runner refuses NODE_ENV=production', () => {
    expect(() => new InMemoryWorkflowRunner('production')).toThrow(/must never be used in production/);
  });

  it('the subscriber dispatches a stage.changed event through the bound runner', async () => {
    persistence.orgByTenantId.mockResolvedValue({ slug: 'acme' });
    const runner = new InMemoryWorkflowRunner('test');
    const bus = { subscribe: jest.fn(async () => undefined) };
    const subscriber = new WorkflowStepSubscriber(bus as never, {} as never, runner);

    await subscriber.onModuleInit();
    expect(bus.subscribe).toHaveBeenCalledWith('landfall.events.*.incident.*', expect.any(Function));

    await subscriber.onEvent(stageEvent('stage.changed', { stage: 'converging' }));
    await subscriber.onEvent(stageEvent('status.changed', { status: 'resolved' }));
    await subscriber.onEvent(stageEvent('status.changed', { status: 'investigating' }));
    await subscriber.onEvent(stageEvent('chat.message', { text: 'hi' }));

    expect(runner.calls).toEqual([
      { slug: 'acme', incidentId: 'inc-1', stage: 'converging' },
      { slug: 'acme', incidentId: 'inc-1', stage: 'landfall' },
    ]);
  });

  it('a runner failure never escapes the subscriber', async () => {
    persistence.orgByTenantId.mockResolvedValue({ slug: 'acme' });
    const runner: WorkflowRunner = {
      name: 'boom',
      capabilities: () => ({ durable: false }),
      runStage: jest.fn(async () => {
        throw new Error('boom');
      }),
    };
    const subscriber = new WorkflowStepSubscriber({ subscribe: jest.fn() } as never, {} as never, runner);
    await expect(subscriber.onEvent(stageEvent('stage.changed', { stage: 'converging' }))).resolves.toBeUndefined();
    expect(runner.runStage).toHaveBeenCalled();
  });

  describe('resolveWorkflowRunner', () => {
    const steps = { name: 'steps', capabilities: () => ({ durable: false }), runStage: jest.fn() } as WorkflowRunner;

    it('steps: returns the step runner the module hands in', () => {
      expect(resolveWorkflowRunner(config('steps'), steps)).toBe(steps);
    });

    it('memory: builds the recording runner', () => {
      expect(resolveWorkflowRunner(config('memory'), steps)).toBeInstanceOf(InMemoryWorkflowRunner);
    });

    it('memory under NODE_ENV=production refuses to construct', () => {
      expect(() => resolveWorkflowRunner(config('memory', 'production'), steps)).toThrow(/must never be used in production/);
    });

    it('unknown value: throws naming WORKFLOW_RUNNER and the accepted values, never falls back', () => {
      expect(() => resolveWorkflowRunner(config('temporal'), steps)).toThrow(/WORKFLOW_RUNNER="temporal".*steps, memory/);
    });
  });
});
