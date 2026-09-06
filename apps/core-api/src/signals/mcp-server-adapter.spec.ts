// mcp-server-adapter.spec.ts — pluggable-core US4 (T084/T086): the `mcp-server`
// integration's `verify()` against the in-process replay fixture (a real read-only
// capture from grafana/mcp-grafana). Lives here rather than in libs/integrations because
// the fixture server is @landfall/signals' and this app's jest config resolves both libs.
import { IntegrationRegistry, McpServerIntegrationAdapter, validateConfig } from '@landfall/integrations';
import { startMcpFixtureServer, type McpFixture } from '../../../../libs/signals/test/fixtures/mcp/fixture-server';

const BEARER = 'fixture-bearer';
const CTX = { tenantId: 't' };

describe('McpServerIntegrationAdapter', () => {
  let fixture: McpFixture;
  const adapter = new McpServerIntegrationAdapter();

  beforeAll(async () => {
    fixture = await startMcpFixtureServer({ port: 0, bearerToken: BEARER });
  });
  afterAll(async () => {
    await fixture.close();
  });

  it('describes itself as a telemetry provider with url (required), bearerToken (secret), label, and a docs path', () => {
    expect(adapter.id).toBe('mcp-server');
    expect(adapter.capabilities).toEqual(['telemetry']);
    expect(adapter.docsPath).toBe('integrations/mcp-server');
    const fields = Object.fromEntries(adapter.configSchema.fields.map((f) => [f.key, f]));
    expect(fields.url).toMatchObject({ type: 'url', required: true });
    expect(fields.bearerToken).toMatchObject({ type: 'secret' });
    expect(fields.label).toMatchObject({ type: 'text' });
    expect(validateConfig(adapter.configSchema, {})).toMatchObject({ ok: false, missing: ['url'] });
  });

  it('verify = initialize + tools/list, reporting the read-only tool count', async () => {
    const readOnly = fixture.capture.toolsList.tools.filter((t) => t.annotations?.readOnlyHint === true).length;
    const total = fixture.capture.toolsList.tools.length;
    const res = await adapter.verify({ url: fixture.url, bearerToken: BEARER }, CTX);
    expect(res).toMatchObject({ ok: true, status: 'connected' });
    expect(res.detail).toContain('mcp-grafana');
    expect(res.detail).toContain(`${readOnly} read-only tools of ${total} offered`);
    // No tool was CALLED: verify lists, it never invokes.
    expect(fixture.calls).toHaveLength(0);
  });

  it('a rejected bearer token is a failed health check naming the cause', async () => {
    const res = await adapter.verify({ url: fixture.url, bearerToken: 'wrong' }, CTX);
    expect(res).toMatchObject({ ok: false, status: 'failed' });
    expect(res.detail).toMatch(/rejected the bearer token/);
  });

  it('an unreachable server fails with the transport error; a bad url fails before any request', async () => {
    const closed = await startMcpFixtureServer({ port: 0 });
    const url = closed.url;
    await closed.close();
    const down = await adapter.verify({ url }, CTX);
    expect(down.ok).toBe(false);
    expect(await adapter.verify({ url: 'not a url' }, CTX)).toMatchObject({ ok: false, detail: expect.stringMatching(/http/) });
  });

  it('runs through the registry health check like every other provider', async () => {
    const registry = new IntegrationRegistry().register(adapter);
    const res = await registry.runHealthCheck('mcp-server', { url: fixture.url, bearerToken: BEARER }, CTX);
    expect(res.ok).toBe(true);
    expect(registry.describe('telemetry').map((d) => d.id)).toContain('mcp-server');
  });
});
