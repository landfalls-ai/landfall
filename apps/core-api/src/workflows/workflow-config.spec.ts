// workflow-config.spec.ts — feature 20260818 (incident-lifecycle-workflows).
// Unit tests for WorkflowConfigService's validation rules (spec.md's Edge
// Cases: unknown integration, unknown operation, disconnected-integration
// steps stay configured but unavailable — never a validation error).
import { BadRequestException } from '@nestjs/common';
import { WorkflowConfigService } from './workflow-config.service';
import type { WorkflowConfig } from './workflow-config.types';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveTenantIdBySlug: jest.fn(),
  orgByTenantId: jest.fn(),
  withTenant: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

function makeService(opts: { providers?: Array<{ id: string }>; plugins?: Array<{ source: string; operations: Array<{ operation: string; description: string }> }> } = {}) {
  persistence.resolveTenantIdBySlug.mockResolvedValue(TENANT_ID);
  persistence.orgByTenantId.mockResolvedValue({ workflowConfig: null });
  persistence.withTenant.mockImplementation(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({ organization: { update: jest.fn() } }),
  );

  const integrations = { listProviders: jest.fn(async () => ({ providers: opts.providers ?? [{ id: 'datadog' }, { id: 'aws' }] })) } as never;
  const signals = { listPlugins: jest.fn(async () => opts.plugins ?? [{ source: 'datadog', operations: [{ operation: 'query_metrics', description: 'x' }] }]) } as never;
  const prisma = {} as never;

  return new WorkflowConfigService(prisma, integrations, signals);
}

describe('WorkflowConfigService.put validation (feature 20260818)', () => {
  it('accepts a query step against a known integration + a real operation', async () => {
    const service = makeService();
    const config: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'query_metrics', enabled: true }], actionSteps: [] } },
    };
    await expect(service.put('acme', config)).resolves.toEqual(config);
  });

  it('rejects a query step against an unknown integration id', async () => {
    const service = makeService();
    const config: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'nonexistent', operation: 'x', enabled: true }], actionSteps: [] } },
    };
    await expect(service.put('acme', config)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a query step naming an operation the plugin does not support', async () => {
    const service = makeService();
    const config: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'datadog', operation: 'not_a_real_operation', enabled: true }], actionSteps: [] } },
    };
    await expect(service.put('acme', config)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a query step against a connected-but-not-agent-readable integration (unavailable, not invalid — FR-010)', async () => {
    const service = makeService({ providers: [{ id: 'pagerduty' }], plugins: [] });
    const config: WorkflowConfig = {
      stages: { converging: { querySteps: [{ id: 'q1', integrationId: 'pagerduty', operation: 'anything', enabled: true }], actionSteps: [] } },
    };
    await expect(service.put('acme', config)).resolves.toEqual(config);
  });

  it('accepts an action step against a known integration regardless of actionType (no adapter can validate a real ticketing type today — M5)', async () => {
    const service = makeService();
    const config: WorkflowConfig = {
      stages: { mitigating: { querySteps: [], actionSteps: [{ id: 'a1', integrationId: 'datadog', actionType: 'ticket.create', enabled: true }] } },
    };
    await expect(service.put('acme', config)).resolves.toEqual(config);
  });

  it('rejects an action step against an unknown integration id', async () => {
    const service = makeService();
    const config: WorkflowConfig = {
      stages: { mitigating: { querySteps: [], actionSteps: [{ id: 'a1', integrationId: 'nonexistent', actionType: 'ticket.create', enabled: true }] } },
    };
    await expect(service.put('acme', config)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('WorkflowConfigService.get (feature 20260818)', () => {
  it('returns the empty shape rather than 404 when nothing has been saved', async () => {
    const service = makeService();
    persistence.orgByTenantId.mockResolvedValue({ workflowConfig: null });
    await expect(service.get('acme')).resolves.toEqual({ stages: {} });
  });
});
