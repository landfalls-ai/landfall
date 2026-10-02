// demo-seed.service.spec.ts — offline unit coverage of FR-001 idempotency: a
// second seed call for the same tenant never produces a second demo incident,
// and a failure never escapes the best-effort call. No Nest, no real DB, no
// real network — plantCtfFlags is stubbed via jest.mock.
import { DemoSeedService, MARKER_PAGE } from './demo-seed.service';
import type { IncidentsService } from '../incidents/incidents.service';

jest.mock('@landfall/simulation', () => ({
  plantCtfFlags: jest.fn().mockResolvedValue([]),
}));

interface MarkerRow { incidentId: string; type: string; payload: Record<string, unknown> }

/** The tenant's `demo.marked` events, newest first. A string is one guided-demo marker on that incident. */
function makeTx(markers: string | null | MarkerRow[]) {
  const rows: MarkerRow[] = Array.isArray(markers)
    ? markers
    : markers
      ? [{ incidentId: markers, type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } }]
      : [];
  return {
    $executeRaw: jest.fn().mockResolvedValue(undefined),
    timelineEvent: {
      // Paged like the real query: newest first, `skip` and `take` honoured.
      findMany: jest.fn(async (args: { skip?: number; take?: number }) => rows.slice(args?.skip ?? 0, (args?.skip ?? 0) + (args?.take ?? rows.length))),
    },
  };
}

function makePrisma(existingIncidentId: string | null | MarkerRow[]) {
  const tx = makeTx(existingIncidentId);
  const prisma = {
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(tx)),
  } as unknown as ConstructorParameters<typeof DemoSeedService>[1];
  return { prisma, tx };
}

function makeConfig(enabled: boolean, practiceSlugs: string[] = []) {
  return {
    firstRunDemoEnabled: enabled,
    practiceEnabledFor: (slug: string) => practiceSlugs.includes(slug),
    demoSandbox: { endpoint: 'http://localhost:4566', region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' },
  } as unknown as ConstructorParameters<typeof DemoSeedService>[0];
}

/** Feature 046 (FR-013): the demo sandbox is seeded as an ORDINARY AWS
 * integration connection. The double records what was configured so the test can
 * assert there is no demo-specific provider — just `aws` pointed elsewhere. */
function makeIntegrations() {
  const configure = jest.fn().mockResolvedValue({});
  const listConnections = jest.fn().mockResolvedValue({ connections: [] });
  return {
    double: { configure, listConnections } as unknown as ConstructorParameters<typeof DemoSeedService>[3],
    configure,
    listConnections,
  };
}

describe('DemoSeedService — FR-001 idempotency + FR-008 default-off', () => {
  it('seeds exactly once when no synthetic incident exists yet, tagging the demo.marked event', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'incident-1' });
    const appendEvent = jest.fn().mockResolvedValue({});
    const incidents = { create, appendEvent } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);

    await svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1');

    expect(create).toHaveBeenCalledTimes(1);
    // Feature 102: the seeder now declares that this incident is a DEMO one.
    // Nothing about the incident changes; the fourth argument exists so
    // analytics can separate seeded incidents from real ones (FR-015), which it
    // could not do before — the browser call site hardcoded `is_demo: false`
    // and the seeded incident had no browser call site at all.
    expect(create).toHaveBeenCalledWith('acme', 'user-1', undefined, 'demo');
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

  // ---- feature 046, FR-013/SC-006 ----

  it('seeds the sandbox as an ORDINARY aws connection — no demo-specific provider', async () => {
    const incidents = {
      create: jest.fn().mockResolvedValue({ id: 'incident-1' }),
      appendEvent: jest.fn().mockResolvedValue({}),
    } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const integrations = makeIntegrations();
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, integrations.double);

    await svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1');

    // The provider id is `aws` — the same one an administrator configures. There
    // is no `demo` provider and no second registry to select between.
    expect(integrations.configure).toHaveBeenCalledWith(
      'acme',
      'aws',
      expect.objectContaining({ endpoint: 'http://localhost:4566', region: 'us-east-1' }),
      expect.objectContaining({ label: expect.any(String) }),
    );
  });

  it('does not overwrite an administrator\'s own AWS connection with the sandbox', async () => {
    const incidents = {
      create: jest.fn().mockResolvedValue({ id: 'incident-1' }),
      appendEvent: jest.fn().mockResolvedValue({}),
    } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const integrations = makeIntegrations();
    integrations.listConnections.mockResolvedValue({
      connections: [{ integrationId: 'aws', connectionId: 'production' }],
    });
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, integrations.double);

    await svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1');

    expect(integrations.configure).not.toHaveBeenCalled();
  });

  it('still creates the demo incident when the connection seed fails (best-effort, FR-015)', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'incident-1' });
    const incidents = { create, appendEvent: jest.fn().mockResolvedValue({}) } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const integrations = makeIntegrations();
    integrations.configure.mockRejectedValue(new Error('secrets backend down'));
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, integrations.double);

    // Never throws — organization creation must not fail over a demo seed.
    await expect(
      svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1'),
    ).resolves.toBeUndefined();
  });

  it('skips seeding when a synthetic incident already exists for the tenant', async () => {
    const create = jest.fn();
    const incidents = { create, appendEvent: jest.fn() } as unknown as IncidentsService;
    const { prisma } = makePrisma('existing-incident');
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);

    await svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1');

    expect(create).not.toHaveBeenCalled();
  });

  it('does nothing when FIRST_RUN_DEMO_ENABLED is off (FR-008)', async () => {
    const create = jest.fn();
    const incidents = { create, appendEvent: jest.fn() } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(false), prisma, incidents, makeIntegrations().double);

    await svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1');

    expect(create).not.toHaveBeenCalled();
  });

  it('never throws even when incident creation fails (best-effort, must not block org creation)', async () => {
    const incidents = {
      create: jest.fn().mockRejectedValue(new Error('db down')),
      appendEvent: jest.fn(),
    } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);

    await expect(svc.seedFirstRunDemo('acme', '11111111-1111-4111-8111-111111111111', 'user-1')).resolves.toBeUndefined();
  });

  it('explicitly filters the demo.marked lookup by tenantId, not RLS alone (regression: caught a real cross-tenant leak on real AWS dev, where DATABASE_URL connects as a superuser that bypasses RLS entirely)', async () => {
    const tenantId = '11111111-1111-4111-8111-111111111111';
    const { prisma, tx } = makePrisma(null);
    const incidents = { create: jest.fn(), appendEvent: jest.fn() } as unknown as IncidentsService;
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);

    await svc.findDemoIncidentId(tenantId);

    expect(tx.timelineEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ tenantId, type: 'demo.marked' }) }),
    );
  });
});

// specs/20261002-124029-practice-rooms: the Demo sandbox marks its rooms with the
// same event type, and replaces the guided demo where it is on.
describe('DemoSeedService and the Demo sandbox', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const practiceMarker = (incidentId: string): MarkerRow => ({
    incidentId,
    type: 'demo.marked',
    payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } },
  });
  const guidedMarker = (incidentId: string): MarkerRow => ({ incidentId, type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } });

  it('never adopts a Demo sandbox room as the guided demo: GET /demo mounts no wizard on it', async () => {
    const incidents = { create: jest.fn(), appendEvent: jest.fn() } as unknown as IncidentsService;
    const { prisma } = makePrisma([practiceMarker('practice-room')]);
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);
    expect(await svc.findDemoIncidentId(tenantId)).toBeNull();
  });

  it('still finds the guided demo behind newer Demo sandbox rooms', async () => {
    const incidents = { create: jest.fn(), appendEvent: jest.fn() } as unknown as IncidentsService;
    const { prisma } = makePrisma([practiceMarker('practice-2'), practiceMarker('practice-1'), guidedMarker('guided-room')]);
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);
    expect(await svc.findDemoIncidentId(tenantId)).toBe('guided-room');
  });

  it('finds the guided demo however many Demo sandbox runs came after it, and stops reading once it has', async () => {
    const incidents = { create: jest.fn(), appendEvent: jest.fn() } as unknown as IncidentsService;
    const many = Array.from({ length: 2 * MARKER_PAGE + 17 }, (_, i) => practiceMarker(`practice-${i}`));
    const { prisma, tx } = makePrisma([...many, guidedMarker('guided-room'), guidedMarker('older-guided-room')]);
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);
    expect(await svc.findDemoIncidentId(tenantId)).toBe('guided-room');
    expect(tx.timelineEvent.findMany).toHaveBeenCalledTimes(3);
    expect(tx.timelineEvent.findMany.mock.calls.map(([args]) => [args.skip, args.take])).toEqual([
      [0, MARKER_PAGE],
      [MARKER_PAGE, MARKER_PAGE],
      [2 * MARKER_PAGE, MARKER_PAGE],
    ]);
  });

  it('answers null, after reading every page, for an organization that only ever played Demo sandbox runs', async () => {
    const incidents = { create: jest.fn(), appendEvent: jest.fn() } as unknown as IncidentsService;
    const { prisma, tx } = makePrisma(Array.from({ length: MARKER_PAGE }, (_, i) => practiceMarker(`practice-${i}`)));
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);
    expect(await svc.findDemoIncidentId(tenantId)).toBeNull();
    // A full first page means there may be more: one more, empty, read settles it.
    expect(tx.timelineEvent.findMany).toHaveBeenCalledTimes(2);
  });

  it('seeds nothing on organization creation while the Demo sandbox is on for that organization', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'incident-1' });
    const incidents = { create, appendEvent: jest.fn() } as unknown as IncidentsService;
    const { prisma, tx } = makePrisma(null);
    const integrations = makeIntegrations();
    const svc = new DemoSeedService(makeConfig(true, ['acme']), prisma, incidents, integrations.double);

    await svc.seedFirstRunDemo('acme', tenantId, 'user-1');

    expect(create).not.toHaveBeenCalled();
    expect(integrations.configure).not.toHaveBeenCalled();
    expect(tx.timelineEvent.findMany).not.toHaveBeenCalled();
  });

  it('still seeds for an organization the Demo sandbox is not on for', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'incident-1' });
    const incidents = { create, appendEvent: jest.fn().mockResolvedValue({}) } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(true, ['other-org']), prisma, incidents, makeIntegrations().double);

    await svc.seedFirstRunDemo('acme', tenantId, 'user-1');

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('refuses a member-initiated replay while the Demo sandbox is on', async () => {
    const create = jest.fn();
    const incidents = { create, appendEvent: jest.fn(), getState: jest.fn() } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(true, ['acme']), prisma, incidents, makeIntegrations().double);

    await expect(svc.startDemo('acme', tenantId, 'user-1')).rejects.toThrow(/Demo sandbox/);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('DemoSeedService.startDemo — member-initiated replay', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';

  it('seeds a fresh demo incident when none exists yet', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'incident-1' });
    const appendEvent = jest.fn().mockResolvedValue({});
    const getState = jest.fn();
    const incidents = { create, appendEvent, getState } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);

    const result = await svc.startDemo('acme', tenantId, 'user-1');

    expect(result).toEqual({ incidentId: 'incident-1' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(getState).not.toHaveBeenCalled(); // nothing existed to check
  });

  it('reuses the live demo incident instead of forking a second one', async () => {
    const create = jest.fn();
    const getState = jest.fn().mockResolvedValue({ state: { status: 'open' } });
    const incidents = { create, appendEvent: jest.fn(), getState } as unknown as IncidentsService;
    const { prisma } = makePrisma('existing-incident');
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);

    const result = await svc.startDemo('acme', tenantId, 'user-1');

    expect(result).toEqual({ incidentId: 'existing-incident' });
    expect(create).not.toHaveBeenCalled();
  });

  it('seeds a fresh incident when the prior demo has already been archived', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'incident-2' });
    const getState = jest.fn().mockResolvedValue({ state: { status: 'archived' } });
    const incidents = {
      create,
      appendEvent: jest.fn().mockResolvedValue({}),
      getState,
    } as unknown as IncidentsService;
    const { prisma } = makePrisma('old-archived-incident');
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);

    const result = await svc.startDemo('acme', tenantId, 'user-1');

    expect(result).toEqual({ incidentId: 'incident-2' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('refuses when the guided demo is not enabled in this environment', async () => {
    const incidents = {
      create: jest.fn(),
      appendEvent: jest.fn(),
      getState: jest.fn(),
    } as unknown as IncidentsService;
    const { prisma } = makePrisma(null);
    const svc = new DemoSeedService(makeConfig(false), prisma, incidents, makeIntegrations().double);

    await expect(svc.startDemo('acme', tenantId, 'user-1')).rejects.toThrow(
      /not enabled/i,
    );
    expect(incidents.create).not.toHaveBeenCalled();
  });

  it('orders the demo-incident lookup by most recent, so a repeated replay resolves the latest one', async () => {
    const { prisma, tx } = makePrisma(null);
    const incidents = { create: jest.fn(), appendEvent: jest.fn(), getState: jest.fn() } as unknown as IncidentsService;
    const svc = new DemoSeedService(makeConfig(true), prisma, incidents, makeIntegrations().double);

    await svc.findDemoIncidentId(tenantId);

    expect(tx.timelineEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }] }),
    );
  });
});
