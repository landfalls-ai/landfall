// integrations-scoped-connection.spec.ts — specs/20261002-124029-practice-rooms.
//
// `configure(..., { scopeIncidentId })` stores a connection that exists for one
// incident room (a demo room's sandbox). It is the product's own write for one demo:
// the scope reaches the store, and neither the activation event nor the
// `integration.connected` bus event (which would start an architecture mapping pass
// over a sandbox) fires. An ordinary configure is unchanged.
import { IntegrationsService } from './integrations.service';

function build() {
  const captured: Array<{ event: string }> = [];
  const analytics = { enabled: true, capture: (_userId: string | null, event: string) => captured.push({ event }) };
  const saved: Array<{ tenantId: string; row: Record<string, unknown> }> = [];
  const store = {
    list: () => Promise.resolve([]),
    save: (tenantId: string, row: Record<string, unknown>) => {
      saved.push({ tenantId, row });
      return Promise.resolve(undefined);
    },
    remove: () => Promise.resolve(undefined),
  };
  const prisma = { $queryRaw: () => Promise.resolve([{ id: 'tenant-1' }]) };
  const published: Array<{ subject: string; type: string }> = [];
  const bus = { publish: jest.fn(async (subject: string, event: { type: string }) => void published.push({ subject, type: event.type })) };
  // A stand-in AWS adapter whose verification always succeeds: no network.
  const awsAdapter = {
    id: 'aws',
    name: 'AWS',
    capabilities: [],
    configSchema: { fields: [{ key: 'region', label: 'Region', type: 'text', required: true }, { key: 'secretAccessKey', label: 'Secret', type: 'secret', required: false }] },
    verify: jest.fn(async () => ({ ok: true, status: 'connected' as const })),
  };
  const githubAdapter = { id: 'github', name: 'GitHub', capabilities: [], configSchema: { fields: [] } };
  const service = new IntegrationsService(
    prisma as never,
    store as never,
    {} as never,
    { nodeEnv: 'test', integrations: { allowInsecureUrls: true } } as never,
    awsAdapter as never,
    githubAdapter as never,
    {} as never,
    analytics as never,
    undefined,
    bus as never,
  );
  return { service, captured, saved, bus, published, awsAdapter };
}

const SCOPE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('IntegrationsService.configure with a room scope (demo sandbox)', () => {
  it('stores the scope, and publishes nothing and credits no activation', async () => {
    const { service, saved, bus, captured, awsAdapter } = build();
    const result = await service.configure(
      'acme',
      'aws',
      { region: 'us-east-1', secretAccessKey: 'test' },
      { connectionId: 'demo-418204776193', label: 'Demo sandbox', scopeIncidentId: SCOPE },
    );
    expect(result).toMatchObject({ integrationId: 'aws', connectionId: 'demo-418204776193', configured: true });
    // Verified before it was saved, like any AWS connection.
    expect(awsAdapter.verify).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);
    expect(saved[0].row).toMatchObject({ integrationId: 'aws', connectionId: 'demo-418204776193', label: 'Demo sandbox', scopeIncidentId: SCOPE, configured: true });
    expect(bus.publish).not.toHaveBeenCalled();
    expect(captured).toEqual([]);
  });

  it('an ordinary AWS configure still publishes integration.connected and carries no scope', async () => {
    const { service, saved, published, captured } = build();
    await service.configure('acme', 'aws', { region: 'us-east-1', secretAccessKey: 'test' }, { actorUserId: 'admin-1' });
    expect('scopeIncidentId' in saved[0].row).toBe(false);
    expect(published.map((p) => p.type)).toEqual(['integration.connected']);
    expect(captured).toEqual([{ event: 'integration.connected' }]);
  });

  it('a platform-seeded connection without a scope still reaches the bus (unchanged)', async () => {
    const { service, published, captured } = build();
    await service.configure('acme', 'aws', { region: 'us-east-1', secretAccessKey: 'test' }, { seededByPlatform: true });
    expect(published.map((p) => p.type)).toEqual(['integration.connected']);
    expect(captured).toEqual([]);
  });
});
