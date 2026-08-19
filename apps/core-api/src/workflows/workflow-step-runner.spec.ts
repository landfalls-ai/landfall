// workflow-step-runner.spec.ts — feature 20260818 (incident-lifecycle-workflows).
// Unit tests for WorkflowStepRunnerService.runStage directly (the exposed
// entry point, per this service's own header comment) — mocks
// resolveTenantIdBySlug/orgByTenantId (persistence-level RLS helpers, senior
// review S6) and every injected service, matching this repo's established
// convention for testing a NestJS service without a real Postgres/NATS
// (e.g. github.service.spec.ts's withTenant mock).
import { WorkflowStepRunnerService } from './workflow-step-runner.service';
import { WORKFLOW_FINDING_EVENT_TYPE, WORKFLOW_STEPS_STARTED_EVENT_TYPE, type WorkflowConfig } from './workflow-config.types';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
  orgByTenantId: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

function fakeIncidents(timelineEvents: Array<{ type: string; payload: Record<string, unknown>; seq: number }> = []) {
  const appended: Array<{ type: string; payload: unknown; actorId: string }> = [];
  const timeline = [...timelineEvents];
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
    timeline,
  };
}

function makeService(opts: {
  config: WorkflowConfig | null;
  timelineEvents?: Array<{ type: string; payload: Record<string, unknown>; seq: number }>;
  invoke?: jest.Mock;
  proposeAsSystem?: jest.Mock;
}) {
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT_ID);
  persistence.orgByTenantId.mockResolvedValue({ workflowConfig: opts.config });

  const { incidents, appended } = fakeIncidents(opts.timelineEvents);
  const bus = { subscribe: jest.fn() } as never;
  const prisma = {} as never;
  const signals = {
    resolveContext: jest.fn(async () => ({ ctx: { tenantId: TENANT_ID, actorId: 'system:workflow' }, entity: { kind: 'unknown', id: 'inc-1' } })),
    invoke: opts.invoke ?? jest.fn(async () => ({ ok: true, data: {} })),
  } as never;
  const remediation = {
    proposeAsSystem: opts.proposeAsSystem ?? jest.fn(async () => ({ remediationId: 'rem-1', version: 'v1', status: 'proposed' })),
  } as never;

  const service = new WorkflowStepRunnerService(bus, prisma, incidents as never, signals, remediation);
  return { service, appended, incidents };
}

describe('WorkflowStepRunnerService.runStage (feature 20260818)', () => {
  it('an unconfigured stage is a true no-op (FR-014)', async () => {
    const { service, appended } = makeService({ config: { stages: {} } });
    await service.runStage('acme', 'inc-1', 'converging');
    expect(appended).toHaveLength(0);
  });

  it('a null config (never saved) is a true no-op', async () => {
    const { service, appended } = makeService({ config: null });
    await service.runStage('acme', 'inc-1', 'converging');
    expect(appended).toHaveLength(0);
  });

  it('runs an enabled, unscoped query step and posts a workflow.finding', async () => {
    const config: WorkflowConfig = {
      stages: {
        converging: {
          querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'query_metrics', enabled: true }],
          actionSteps: [],
        },
      },
    };
    const invoke = jest.fn(async () => ({ ok: true, data: { series: [] } }));
    const { service, appended } = makeService({ config, invoke });

    await service.runStage('acme', 'inc-1', 'converging');

    expect(invoke).toHaveBeenCalledWith('datadog', 'query_metrics', {}, expect.anything(), 'inc-1');
    const finding = appended.find((e) => e.type === WORKFLOW_FINDING_EVENT_TYPE);
    expect(finding).toBeDefined();
    expect((finding!.payload as Record<string, unknown>).stepId).toBe('q1');
  });

  it('translates integrationId to the signals source vocabulary (aws -> cloudwatch)', async () => {
    const config: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'aws', operation: 'getMetricStatistics', enabled: true }], actionSteps: [] } },
    };
    const invoke = jest.fn(async () => ({ ok: true, data: {} }));
    const { service } = makeService({ config, invoke });

    await service.runStage('acme', 'inc-1', 'converging');

    expect(invoke).toHaveBeenCalledWith('cloudwatch', 'getMetricStatistics', {}, expect.anything(), 'inc-1');
  });

  it('a disabled step never runs', async () => {
    const config: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'x', enabled: false }], actionSteps: [] } },
    };
    const invoke = jest.fn();
    const { service, appended } = makeService({ config, invoke });

    await service.runStage('acme', 'inc-1', 'converging');

    expect(invoke).not.toHaveBeenCalled();
    expect(appended).toHaveLength(1); // only the workflow.steps.started marker
  });

  it('a trigger-source-scoped step only runs when the incident matches (US2 AC2)', async () => {
    const config: WorkflowConfig = {
      stages: {
        converging: {
          querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'x', triggerSourceScope: 'pagerduty', enabled: true }],
          actionSteps: [],
        },
      },
    };
    const invoke = jest.fn(async () => ({ ok: true }));
    const timelineEvents = [{ type: 'incident.triggered', payload: { source: 'datadog' }, seq: 0 }];
    const { service } = makeService({ config, invoke, timelineEvents });

    await service.runStage('acme', 'inc-1', 'converging');

    expect(invoke).not.toHaveBeenCalled(); // incident's source is 'datadog', step scoped to 'pagerduty'
  });

  it('a matching trigger-source scope runs the step', async () => {
    const config: WorkflowConfig = {
      stages: {
        converging: {
          querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'x', triggerSourceScope: 'pagerduty', enabled: true }],
          actionSteps: [],
        },
      },
    };
    const invoke = jest.fn(async () => ({ ok: true }));
    const timelineEvents = [{ type: 'incident.triggered', payload: { source: 'pagerduty' }, seq: 0 }];
    const { service } = makeService({ config, invoke, timelineEvents });

    await service.runStage('acme', 'inc-1', 'converging');

    expect(invoke).toHaveBeenCalled();
  });

  it('a query step failure posts a failure finding and does not throw (FR-007)', async () => {
    const config: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'x', enabled: true }], actionSteps: [] } },
    };
    const invoke = jest.fn(async () => {
      throw new Error('boom');
    });
    const { service, appended } = makeService({ config, invoke });

    await expect(service.runStage('acme', 'inc-1', 'converging')).resolves.toBeUndefined();

    const finding = appended.find((e) => e.type === WORKFLOW_FINDING_EVENT_TYPE);
    expect((finding!.payload as Record<string, unknown>).error).toBe('boom');
  });

  it('one step failing does not stop a second step from running (FR-007)', async () => {
    const config: WorkflowConfig = {
      stages: {
        converging: {
          querySteps: [
            { id: 'q1', integrationId: 'datadog', operation: 'x', enabled: true },
            { id: 'q2', integrationId: 'aws', operation: 'y', enabled: true },
          ],
          actionSteps: [],
        },
      },
    };
    let calls = 0;
    const invoke = jest.fn(async () => {
      calls++;
      if (calls === 1) throw new Error('first step fails');
      return { ok: true };
    });
    const { service, appended } = makeService({ config, invoke });

    await service.runStage('acme', 'inc-1', 'converging');

    expect(invoke).toHaveBeenCalledTimes(2);
    const findings = appended.filter((e) => e.type === WORKFLOW_FINDING_EVENT_TYPE);
    expect(findings).toHaveLength(2);
  });

  it('an action step calls proposeAsSystem with origin workflow, never propose', async () => {
    const config: WorkflowConfig = {
      stages: { mitigating: { querySteps: [], actionSteps: [{ id: 'a1', integrationId: 'jira', actionType: 'ticket.create', enabled: true }] } },
    };
    const proposeAsSystem = jest.fn(async () => ({ remediationId: 'rem-1', version: 'v1', status: 'proposed' as const }));
    const { service } = makeService({ config, proposeAsSystem });

    await service.runStage('acme', 'inc-1', 'mitigating');

    expect(proposeAsSystem).toHaveBeenCalledWith(
      'acme',
      'inc-1',
      'system:workflow',
      expect.objectContaining({ actionType: 'ticket.create', origin: 'workflow' }),
    );
  });

  it('idempotency: a second runStage for the same incident+stage is a no-op (senior review S2)', async () => {
    const config: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'x', enabled: true }], actionSteps: [] } },
    };
    const invoke = jest.fn(async () => ({ ok: true }));
    const { service, incidents } = makeService({ config, invoke });

    await service.runStage('acme', 'inc-1', 'converging');
    await service.runStage('acme', 'inc-1', 'converging');

    expect(invoke).toHaveBeenCalledTimes(1);
    const startedCalls = (incidents.appendSystemEvent as jest.Mock).mock.calls.filter(
      (c) => c[2].type === WORKFLOW_STEPS_STARTED_EVENT_TYPE,
    );
    expect(startedCalls).toHaveLength(1);
  });

  it('idempotency is per-stage, not per-incident: a different stage still runs', async () => {
    const config: WorkflowConfig = {
      stages: {
        converging: { querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'x', enabled: true }], actionSteps: [] },
        mitigating: { querySteps: [{ id: 'q2', integrationId: 'datadog', operation: 'x', enabled: true }], actionSteps: [] },
      },
    };
    const invoke = jest.fn(async () => ({ ok: true }));
    const { service } = makeService({ config, invoke });

    await service.runStage('acme', 'inc-1', 'converging');
    await service.runStage('acme', 'inc-1', 'mitigating');

    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
