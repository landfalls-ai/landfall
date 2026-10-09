// integrations-remote-source.spec.ts, 20260906-204144-data-source-sdk (T056): the service-side
// half of the remote source's connection lifecycle (research R6). `remote-source` is registered
// with the platform probe, it is verified BEFORE save, and what verify learns
// (`HealthResult.data`: the captured capabilities) is merged into the stored non-secrets on
// configure and refreshed on every successful health check. Same construction as
// integrations-analytics.spec.ts; the network is a real reference server on an ephemeral port.
import { startReferenceServer, type ReferenceServer } from '@landfall/signals';
import type { StoredIntegrationWithSecrets } from '@landfall/integrations';
import { IntegrationsService } from './integrations.service';

let server: ReferenceServer;
beforeAll(async () => {
  server = await startReferenceServer({ token: 'dev-token' });
});
afterAll(async () => {
  await server.stop();
});

function build() {
  const rows = new Map<string, StoredIntegrationWithSecrets>();
  const key = (id: string, c: string) => `${id} ${c}`;
  const store = {
    list: async () => [...rows.values()],
    get: async (_t: string, id: string, c: string) => rows.get(key(id, c)),
    save: async (_t: string, row: StoredIntegrationWithSecrets) => {
      rows.set(key(row.integrationId, row.connectionId), row);
    },
    remove: async () => undefined,
    recordHealth: async (_t: string, id: string, c: string, status: 'connected' | 'failed', at: string) => {
      const row = rows.get(key(id, c));
      if (row) Object.assign(row, { lastHealthStatus: status, lastHealthCheckAt: at });
    },
  };
  const prisma = { $queryRaw: () => Promise.resolve([{ id: 'tenant-1' }]) };
  const awsAdapter = { id: 'aws', name: 'AWS', capabilities: [], configSchema: { fields: [] } };
  const githubAdapter = { id: 'github', name: 'GitHub', capabilities: [], configSchema: { fields: [] } };
  const analytics = { enabled: true, capture: jest.fn() };
  const service = new IntegrationsService(
    prisma as never,
    store as never,
    {} as never,
    // specs/106-url-ssrf-boundary: the reference server below is a real local
    // http (not https) fixture on loopback — exactly the shape
    // `INTEGRATIONS_ALLOW_INSECURE_URL`/`allowInsecureUrls` exists for in a
    // non-production process. `remote-source` is also an `'allow-private'`
    // tier provider (E1), but the ADDRESS tier is orthogonal to the SCHEME
    // gate: `http://` still needs this flag regardless of address policy.
    { nodeEnv: 'test', integrations: { allowInsecureUrls: true } } as never,
    awsAdapter as never,
    githubAdapter as never,
    {} as never,
    analytics as never,
  );
  return { service, rows, key };
}

describe('IntegrationsService, remote source (20260906-204144-data-source-sdk)', () => {
  it('lists remote-source as a telemetry provider with the contract fields', async () => {
    const { service } = build();
    const listed = (await service.listProviders('acme')).providers.find((p) => p.id === 'remote-source');
    expect(listed).toBeDefined();
    // `allowPlainHttpPrivate` is hidden: this deployment lists no organization for it.
    expect(listed!.configSchema.fields.map((f) => f.key)).toEqual(['baseUrl', 'transport', 'bearerToken', 'clientCert', 'clientKey']);
  });

  it('configure verifies before save and stores the captured capabilities in nonSecrets', async () => {
    const { service, rows, key } = build();
    await service.configure('acme', 'remote-source', { baseUrl: server.httpUrl, transport: 'http', bearerToken: 'dev-token' }, { connectionId: 'acme', label: 'Acme' });
    const row = rows.get(key('remote-source', 'acme'))!;
    expect(row.configured).toBe(true);
    expect(row.secretKeys).toEqual(['bearerToken']);
    expect(row.nonSecrets).toMatchObject({ baseUrl: server.httpUrl, transport: 'http', sourceName: 'fake' });
    const caps = row.nonSecrets.capabilities as { kinds: string[]; operations: unknown[]; protocolVersion: string; capturedAt: string };
    expect(caps.kinds).toEqual(['metrics', 'logs']);
    expect(caps.operations).toHaveLength(4);
    expect(caps.protocolVersion).toBe('1');
    expect(Date.parse(caps.capturedAt)).toBeGreaterThan(0);
    expect(JSON.stringify(row.nonSecrets)).not.toContain('dev-token');
  });

  it('configure refuses a credential the service rejects and writes nothing', async () => {
    const { service, rows } = build();
    await expect(service.configure('acme', 'remote-source', { baseUrl: server.httpUrl, transport: 'http', bearerToken: 'wrong' }, { connectionId: 'acme' })).rejects.toThrow(
      /credentials were refused/,
    );
    expect(rows.size).toBe(0);
  });

  it('a health check on a saved connection re-captures the capabilities and keeps the health outcome', async () => {
    const { service, rows, key } = build();
    await service.configure('acme', 'remote-source', { baseUrl: server.httpUrl, transport: 'http', bearerToken: 'dev-token' }, { connectionId: 'acme' });
    const row = rows.get(key('remote-source', 'acme'))!;
    // Simulate a stale capture: the next check must overwrite it.
    row.nonSecrets = { ...row.nonSecrets, capabilities: { kinds: [], operations: [], protocolVersion: '1', capturedAt: '2000-01-01T00:00:00.000Z' } };

    const result = await service.healthCheck('acme', 'remote-source', {}, 'acme');
    expect(result.status).toBe('connected');
    const after = rows.get(key('remote-source', 'acme'))!;
    const caps = after.nonSecrets.capabilities as { kinds: string[]; capturedAt: string };
    expect(caps.kinds).toEqual(['metrics', 'logs']);
    expect(caps.capturedAt).not.toBe('2000-01-01T00:00:00.000Z');
    expect(after.lastHealthStatus).toBe('connected');
    expect(after.secrets).toEqual({ bearerToken: 'dev-token' });
  });

  it('a pre-save Test connection stores nothing', async () => {
    const { service, rows } = build();
    const result = await service.healthCheck('acme', 'remote-source', { baseUrl: server.httpUrl, transport: 'http', bearerToken: 'dev-token' }, 'acme');
    expect(result.status).toBe('connected');
    expect(result.data).toMatchObject({ sourceName: 'fake' });
    expect(rows.size).toBe(0);
  });
});
