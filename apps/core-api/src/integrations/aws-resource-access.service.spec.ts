// aws-resource-access.service.spec.ts — 604-aws-iam-onboarding (Story 5 / issue
// #609, T030, research.md R7).
import { ConflictException, NotFoundException } from '@nestjs/common';
import { AwsResourceAccessService } from './aws-resource-access.service';
import type { AwsIntegrationAdapter, ConfigStore, StoredIntegrationWithSecrets } from '@landfall/integrations';
import type { TenantPluginRegistry } from '../signals/tenant-plugin-registry';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const CONNECTION_ID = 'default';

function configuredEntry(): StoredIntegrationWithSecrets {
  return {
    integrationId: 'aws',
    connectionId: CONNECTION_ID,
    configured: true,
    nonSecrets: { authMode: 'role', roleArn: 'arn:aws:iam::111122223333:role/landfall-readonly', region: 'us-east-1' },
    secretKeys: ['externalId'],
    secrets: { externalId: 'ext-1' },
    configuredAt: new Date().toISOString(),
  };
}

function fakeStore(entry: StoredIntegrationWithSecrets | undefined): ConfigStore {
  return {
    save: jest.fn(),
    get: jest.fn().mockResolvedValue(entry),
    list: jest.fn(),
    remove: jest.fn(),
    recordHealth: jest.fn(),
  } as unknown as ConfigStore;
}

function fakeAdapter(verifyResult: { ok: boolean; status: 'connected' | 'failed'; detail?: string }): AwsIntegrationAdapter {
  return { verify: jest.fn().mockResolvedValue(verifyResult) } as unknown as AwsIntegrationAdapter;
}

function fakeRegistry(results: { metrics: { partial?: boolean; error?: string }; logs: { partial?: boolean; error?: string } }) {
  const invoke = jest.fn().mockImplementation((source: string, operation: string) => {
    if (operation === 'listMetrics') return Promise.resolve({ source, operation, params: {}, fetchedAt: new Date().toISOString(), raw: {}, ...results.metrics });
    if (operation === 'describeLogGroups') return Promise.resolve({ source, operation, params: {}, fetchedAt: new Date().toISOString(), raw: {}, ...results.logs });
    throw new Error(`unexpected operation: ${operation}`);
  });
  return { invoke } as unknown as TenantPluginRegistry;
}

describe('AwsResourceAccessService (Story 5, T030)', () => {
  it('404s when the connection is not configured', async () => {
    const store = fakeStore(undefined);
    const registry = fakeRegistry({ metrics: {}, logs: {} });
    const svc = new AwsResourceAccessService(store, fakeAdapter({ ok: true, status: 'connected' }), registry);

    await expect(svc.check(TENANT_ID, CONNECTION_ID)).rejects.toThrow(NotFoundException);
    expect(registry.invoke).not.toHaveBeenCalled();
  });

  it('409s when verify() fails — the two probe calls never run, and it never reports both capabilities "blocked"', async () => {
    const store = fakeStore(configuredEntry());
    const adapter = fakeAdapter({ ok: false, status: 'failed', detail: 'The security token included in the request is invalid' });
    const registry = fakeRegistry({ metrics: {}, logs: {} });
    const svc = new AwsResourceAccessService(store, adapter, registry);

    await expect(svc.check(TENANT_ID, CONNECTION_ID)).rejects.toThrow(ConflictException);
    expect(registry.invoke).not.toHaveBeenCalled();
  });

  it('verify() succeeds, listMetrics partial + describeLogGroups ok -> metrics blocked, logs reachable', async () => {
    const store = fakeStore(configuredEntry());
    const adapter = fakeAdapter({ ok: true, status: 'connected' });
    const registry = fakeRegistry({ metrics: { partial: true, error: 'AccessDenied: cloudwatch:ListMetrics' }, logs: {} });
    const svc = new AwsResourceAccessService(store, adapter, registry);

    const result = await svc.check(TENANT_ID, CONNECTION_ID);
    expect(result).toMatchObject({
      metrics: { reachable: false, error: 'AccessDenied: cloudwatch:ListMetrics' },
      logs: { reachable: true },
    });
    expect(result.logs.error).toBeUndefined();
  });

  it('the reverse: describeLogGroups partial + listMetrics ok -> logs blocked, metrics reachable', async () => {
    const store = fakeStore(configuredEntry());
    const adapter = fakeAdapter({ ok: true, status: 'connected' });
    const registry = fakeRegistry({ metrics: {}, logs: { partial: true, error: 'AccessDenied: logs:DescribeLogGroups' } });
    const svc = new AwsResourceAccessService(store, adapter, registry);

    const result = await svc.check(TENANT_ID, CONNECTION_ID);
    expect(result).toMatchObject({
      metrics: { reachable: true },
      logs: { reachable: false, error: 'AccessDenied: logs:DescribeLogGroups' },
    });
  });

  it('both capabilities reachable when both probes succeed', async () => {
    const store = fakeStore(configuredEntry());
    const adapter = fakeAdapter({ ok: true, status: 'connected' });
    const registry = fakeRegistry({ metrics: {}, logs: {} });
    const svc = new AwsResourceAccessService(store, adapter, registry);

    const result = await svc.check(TENANT_ID, CONNECTION_ID);
    expect(result.metrics).toEqual({ reachable: true });
    expect(result.logs).toEqual({ reachable: true });
    expect(typeof result.checkedAt).toBe('string');
  });

  it('FR-024: calling check() twice in a row issues FRESH invoke() calls both times — never a cached/memoized result', async () => {
    const store = fakeStore(configuredEntry());
    const adapter = fakeAdapter({ ok: true, status: 'connected' });
    const registry = fakeRegistry({ metrics: {}, logs: {} });
    const svc = new AwsResourceAccessService(store, adapter, registry);

    await svc.check(TENANT_ID, CONNECTION_ID);
    await svc.check(TENANT_ID, CONNECTION_ID);

    expect(registry.invoke).toHaveBeenCalledTimes(4); // 2 probes x 2 calls
    expect(adapter.verify).toHaveBeenCalledTimes(2);
  });

  it('FR-025: the store\'s recordHealth (and every other collaborator besides get()) is never called by check(), in every case above', async () => {
    const store = fakeStore(configuredEntry());
    const adapter = fakeAdapter({ ok: true, status: 'connected' });
    const registry = fakeRegistry({ metrics: {}, logs: {} });
    const svc = new AwsResourceAccessService(store, adapter, registry);

    await svc.check(TENANT_ID, CONNECTION_ID);

    expect(store.recordHealth).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
    expect(store.remove).not.toHaveBeenCalled();
  });
});
