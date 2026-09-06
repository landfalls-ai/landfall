// signals-catalog.integration-spec.ts — pluggable-core US4 (T086, constitution integration
// DoD item 2): a tenant with an `mcp-server` connection sees the server's READ-ONLY tools in
// the investigator's catalog, through the same per-tenant registry every other source goes
// through, with no agent-side special-casing. The MCP server is the in-process replay
// fixture (`libs/signals/test/fixtures/mcp/fixture-server.ts`), which serves a real
// read-only capture from grafana/mcp-grafana. Real stack otherwise: Postgres, the durable
// config store, the tenant registry, the HTTP surface.
import type { Server } from 'node:http';
import request from 'supertest';
import type { ConfigStore } from '@landfall/integrations';
import type { ConnectedPlugin, RawResult } from '@landfall/signals';
import { CONFIG_STORE } from '../../src/integrations/config-store.token';
import { startMcpFixtureServer, type McpFixture } from '../../../../libs/signals/test/fixtures/mcp/fixture-server';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

const BEARER = 'catalog-fixture-bearer';

describe('pluggable-core US4 — an MCP server in the tenant catalog', () => {
  jest.setTimeout(300_000);

  let fixture: McpFixture;
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let tenantId: string;
  let readOnlyCount: number;
  let totalCount: number;
  const slug = 'mcp-catalog-org';

  beforeAll(async () => {
    fixture = await startMcpFixtureServer({ port: 0, bearerToken: BEARER });
    totalCount = fixture.capture.toolsList.tools.length;
    readOnlyCount = fixture.capture.toolsList.tools.filter((t) => t.annotations?.readOnlyHint === true).length;

    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'mcp-catalog-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'MCP Catalog Org', slug })
      .expect(201);
    const org = await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    tenantId = org!.id;

    // THIS organization's connection, written through the production store — the same
    // row the Integrations wizard writes: url + label as non-secrets, the token as a secret.
    const configStore = stack.app.get<ConfigStore>(CONFIG_STORE);
    await configStore.save(tenantId, {
      integrationId: 'mcp-server',
      connectionId: 'default',
      label: 'Grafana MCP',
      configured: true,
      nonSecrets: { url: fixture.url, label: 'Grafana MCP' },
      secretKeys: ['bearerToken'],
      secrets: { bearerToken: BEARER },
      configuredAt: new Date().toISOString(),
    });
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    await fixture?.close();
  });

  const listPlugins = async (): Promise<ConnectedPlugin[]> => {
    const res = await request(server)
      .get(`/o/${slug}/plugins`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return (res.body as { plugins: ConnectedPlugin[] }).plugins;
  };

  it('lists the server as source mcp-server with exactly its read-only tools, labelled, with a context hint', async () => {
    const plugins = await listPlugins();
    const mcp = plugins.filter((p) => p.source === 'mcp-server');
    expect(mcp).toHaveLength(1);
    const [entry] = mcp;
    expect(entry.connectionId).toBe('default');
    expect(entry.label).toBe('Grafana MCP');
    expect(entry.contextHint).toMatch(/external MCP server/);
    expect(entry.operations).toHaveLength(readOnlyCount);
    expect(readOnlyCount).toBeLessThan(totalCount);
    const names = entry.operations.map((o) => o.operation);
    expect(names).toEqual(expect.arrayContaining(['list_datasources', 'search_dashboards', 'query_prometheus']));
    expect(names).not.toContain('update_dashboard');
    expect(names).not.toContain('create_incident');
    // Descriptor docs on every entry (what the agent's catalog carries).
    for (const op of entry.operations) {
      expect(typeof op.description).toBe('string');
      expect(typeof op.params).toBe('object');
    }
    // Verify listed, invoke did not: nothing was CALLED to build the catalog.
    expect(fixture.calls).toHaveLength(0);
  });

  it('an invoke of a read-only tool passes the server result through; a write tool is refused before any call', async () => {
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'mcp catalog probe', entityHint: 'service:web-edge', severity: 'sev3' })
      .expect(201);
    const incidentId = trig.body.incidentId as string;

    const invoke = (operation: string) =>
      request(server)
        .post(`/o/${slug}/incidents/${incidentId}/plugins/mcp-server/invoke`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ operation, params: {} })
        .expect(201);

    const ok = (await invoke('list_datasources')).body as RawResult;
    expect(ok.partial).toBeFalsy();
    expect(ok.source).toBe('mcp-server');
    const raw = ok.raw as { content: Array<{ text: string }> };
    expect(raw.content[0].text).toContain('landfall-prometheus');
    expect(fixture.calls).toEqual([{ name: 'list_datasources', arguments: {} }]);

    const refused = (await invoke('update_dashboard')).body as RawResult;
    expect(refused.partial).toBe(true);
    expect(refused.error).toMatch(/Unknown mcp-server operation/);
    expect(fixture.calls).toHaveLength(1);
  });

  it('a second organization with no MCP connection does not see it', async () => {
    const otherToken = await onboardUser(stack.app, 'mcp-catalog-other@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ name: 'No MCP Org', slug: 'no-mcp-org' })
      .expect(201);
    const res = await request(server)
      .get('/o/no-mcp-org/plugins')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect((res.body as { plugins: ConnectedPlugin[] }).plugins.some((p) => p.source === 'mcp-server')).toBe(false);
  });
});
