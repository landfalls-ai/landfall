// demo-seed.service.spec.ts — offline unit coverage of FR-001 idempotency: a
// second seed call for the same tenant never produces a second demo incident,
// and a failure never escapes the best-effort call. No Nest, no real DB, no
// real network — plantCtfFlags is stubbed via jest.mock.
import { DemoSeedService } from './demo-seed.service';
import type { IncidentsService } from '../incidents/incidents.service';

jest.mock('@landfall/simulation', () => ({
  plantCtfFlags: jest.fn().mockResolvedValue([]),
}));

function makeTx(existingIncidentId: string | null) {
  return {
    $executeRaw: jest.fn().mockResolvedValue(undefined),
    timelineEvent: {
      findFirst: jest.fn().mockResolvedValue(existingIncidentId ? { incidentId: existingIncidentId } : null),
    },
  };
}

function makePrisma(existingIncidentId: string | null) {
  const tx = makeTx(existingIncidentId);
  const prisma = {
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(tx)),
  } as unknown as ConstructorParameters<typeof DemoSeedService>[1];
  return { prisma, tx };
}

function makeConfig(enabled: boolean) {
  return {
    firstRunDemoEnabled: enabled,
    demoAws: { endpoint: 'http://localhost:4566', region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' },
  } as unknown as ConstructorParameters<typeof DemoSeedService>[0];
}

describe('DemoSeedService — FR-001 idempotency + FR-008 default-off', () => {
  it('seeds exactly once when no synthetic incident exists yet, tagging the demo.marked event', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'incident-1' });
    const appendEvent = jest.fn().mockResolvedValue({});
    const incidents = { create, appendEvent } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents);

    await svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1');

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('acme', 'user-1');
    expect(appendEvent).toHaveBeenCalledWith(
      'acme',
      'incident-1',
      expect.objectContaining({
        type: 'demo.marked',
        expectedSeq: 0,
        payload: expect.objectContaining({ synthetic: true, scenario: 'cloudfront-5xx' }),
      }),
      'user-1',
    );
  });

  it('skips seeding when a synthetic incident already exists for the tenant', async () => {
    const create = jest.fn();
    const incidents = { create, appendEvent: jest.fn() } as unknown as IncidentsService;
    const { prisma } = makePrisma('existing-incident');
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents);

    await svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1');

    expect(create).not.toHaveBeenCalled();
  });

  it('does nothing when FIRST_RUN_DEMO_ENABLED is off (FR-008)', async () => {
    const create = jest.fn();
    const incidents = { create, appendEvent: jest.fn() } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(false), prisma, incidents);

    await svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1');

    expect(create).not.toHaveBeenCalled();
  });

  it('never throws even when incident creation fails (best-effort, must not block org creation)', async () => {
    const incidents = {
      create: jest.fn().mockRejectedValue(new Error('db down')),
      appendEvent: jest.fn(),
    } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents);

    await expect(svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1')).resolves.toBeUndefined();
  });

  it('explicitly filters the demo.marked lookup by tenantId, not RLS alone (regression: caught a real cross-tenant leak on real AWS dev, where DATABASE_URL connects as a superuser that bypasses RLS entirely)', async () => {
    const tenantId = '11111111-1111-4111-8111-111111111111';
    const { prisma, tx } = makePrisma(null);
    const incidents = { create: jest.fn(), appendEvent: jest.fn() } as unknown as IncidentsService;
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents);

    await svc.findDemoIncidentId(tenantId);

    expect(tx.timelineEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ tenantId }) }),
    );
  });
});
