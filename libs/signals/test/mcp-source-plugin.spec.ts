// mcp-source-plugin.spec.ts — pluggable-core US4 (T086). Runs the generic MCP source
// against the in-process fixture server, which replays a REAL read-only capture from
// grafana/mcp-grafana (`fixtures/mcp/mcp-grafana-capture.json`). No real server, no
// credential.
import { PluginRegistry } from '../src';
import {
  McpSourceFactory,
  McpSourcePlugin,
  MCP_SOURCE,
  SourceConfigError,
  createPluginRegistry,
  paramsFromInputSchema,
  partitionTools,
} from '../src';
import { startMcpFixtureServer, type CapturedTool, type McpFixture } from './fixtures/mcp/fixture-server';

const BEARER = 'fixture-bearer';
const CTX = { tenantId: 't', actorId: 'a' };

/** The real capture annotates every tool, so the two shapes the spec's edge case names
 * (unannotated, and explicitly not read-only) are appended by the fixture. */
const UNANNOTATED: CapturedTool = {
  name: 'unannotated_probe',
  description: 'A tool whose server declared no annotations at all.',
  inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'free text' } } },
};
const WRITE: CapturedTool = {
  name: 'annotated_write',
  description: 'A tool the server explicitly marks as not read-only.',
  inputSchema: { type: 'object' },
  annotations: { readOnlyHint: false, destructiveHint: true },
};

describe('McpSourcePlugin against the mcp-grafana replay fixture', () => {
  let fixture: McpFixture;
  let capturedReadOnly: number;
  let capturedTotal: number;

  beforeAll(async () => {
    fixture = await startMcpFixtureServer({ port: 0, bearerToken: BEARER, extraTools: [UNANNOTATED, WRITE] });
    capturedTotal = fixture.capture.toolsList.tools.length;
    capturedReadOnly = fixture.capture.toolsList.tools.filter((t) => t.annotations?.readOnlyHint === true).length;
    expect(capturedTotal).toBeGreaterThan(50);
    expect(capturedReadOnly).toBeGreaterThan(40);
    expect(capturedReadOnly).toBeLessThan(capturedTotal);
  });

  afterAll(async () => {
    await fixture.close();
  });

  const plugin = (over: Partial<ConstructorParameters<typeof McpSourcePlugin>[0]> = {}) =>
    new McpSourcePlugin({ url: fixture.url, bearerToken: BEARER, label: 'Grafana MCP', ...over });

  it('advertises nothing before discovery — never a guessed tool', () => {
    expect(plugin().operations()).toEqual([]);
  });

  it('operations() is tools/list filtered to readOnlyHint === true; unannotated and write tools are excluded', async () => {
    const p = plugin();
    const discovery = await p.refresh();
    expect(discovery.readOnly).toHaveLength(capturedReadOnly);
    expect(discovery.excluded).toHaveLength(capturedTotal - capturedReadOnly + 2);
    expect(discovery.excluded).toContainEqual({ name: 'unannotated_probe', reason: 'unannotated' });
    expect(discovery.excluded).toContainEqual({ name: 'annotated_write', reason: 'not-read-only' });
    // Real captured write tools from mcp-grafana are out too.
    expect(discovery.excluded.map((e) => e.name)).toEqual(expect.arrayContaining(['update_dashboard', 'create_incident', 'delete_snapshot']));

    const ops = p.operations();
    const names = ops.map((o) => o.operation);
    expect(names).toEqual(expect.arrayContaining(['list_datasources', 'search_dashboards', 'query_prometheus', 'query_loki_logs']));
    expect(names).not.toContain('update_dashboard');
    expect(names).not.toContain('unannotated_probe');
    expect(names).not.toContain('annotated_write');
    // Catalog shape: every entry has a description and string param hints from inputSchema.
    for (const op of ops) {
      expect(typeof op.description).toBe('string');
      expect(op.description.length).toBeGreaterThan(0);
      expect(typeof op.params).toBe('object');
    }
    const search = ops.find((o) => o.operation === 'search_dashboards')!;
    expect(Object.keys(search.params)).toContain('query');
    expect(search.params.query).toMatch(/string/);
    await p.close();
  });

  it('invoke() is tools/call with the result passed through verbatim as raw', async () => {
    const p = plugin();
    await p.refresh();
    const result = await p.invoke('list_datasources', {}, CTX);
    expect(result.source).toBe(MCP_SOURCE);
    expect(result.operation).toBe('list_datasources');
    expect(result.partial).toBeFalsy();
    const raw = result.raw as { content: Array<{ type: string; text: string }> };
    expect(raw.content[0].type).toBe('text');
    // The captured Grafana answer, byte for byte.
    expect(raw.content[0].text).toBe((fixture.capture.toolsCall.result.content[0] as { text: string }).text);
    expect(raw.content[0].text).toContain('landfall-prometheus');
    expect(fixture.calls.at(-1)).toEqual({ name: 'list_datasources', arguments: {} });
    await p.close();
  });

  it('a tool the catalog does not offer is an unknown operation — the registry envelope carries it, the server is never called', async () => {
    const p = plugin();
    await p.refresh();
    const registry = new PluginRegistry();
    registry.register(p);
    const before = fixture.calls.length;
    for (const op of ['update_dashboard', 'annotated_write', 'unannotated_probe', 'no_such_tool']) {
      const result = await registry.invoke(MCP_SOURCE, op, {}, CTX);
      expect(result.partial).toBe(true);
      expect(result.error).toMatch(/Unknown mcp-server operation/);
    }
    expect(fixture.calls.length).toBe(before);
    await p.close();
  });

  it('a tool result flagged isError lands as partial with the message', async () => {
    const p = plugin();
    await p.refresh();
    // Listed read-only, but the capture has no replay for it: the fixture answers isError.
    const result = await p.invoke('search_dashboards', { query: 'x' }, CTX);
    expect(result.partial).toBe(true);
    expect(result.error).toMatch(/reported an error/);
    expect(result.error).toMatch(/no replay recorded/);
    await p.close();
  });

  it('a transport failure becomes partial: true with the error message, and the next call reconnects', async () => {
    const second = await startMcpFixtureServer({ port: 0 });
    const p = new McpSourcePlugin({ url: second.url, label: 'flaky' });
    await p.refresh();
    const port = second.port;
    await second.close();
    const failed = await p.invoke('list_datasources', {}, CTX);
    expect(failed.partial).toBe(true);
    expect(failed.error).toMatch(/mcp-server "flaky"/);
    // Bring a server back on the same port: the plugin dropped its dead session.
    const revived = await startMcpFixtureServer({ port });
    try {
      const ok = await p.invoke('list_datasources', {}, CTX);
      expect(ok.partial).toBeFalsy();
    } finally {
      await p.close();
      await revived.close();
    }
  });

  it('the bearer token rides on every request: a wrong one cannot list or call', async () => {
    const p = plugin({ bearerToken: 'wrong' });
    await expect(p.refresh()).rejects.toThrow(/unauthorized/);
    await p.close();
  });

  describe('McpSourceFactory', () => {
    const factory = new McpSourceFactory();
    // specs/107-url-read-time-revalidation (M4): buildFrom now validates the
    // address ONCE, before ever constructing the transport (see that
    // factory's own header comment) — `fixture.url` is a real local
    // `http://127.0.0.1:<port>` server, so these existing tests need the same
    // dev/CI posture `remoteInsecureAllowed` already grants the remote-source
    // factory's own reference-server tests.
    const localDeps = { remoteInsecureAllowed: true };

    it('buildFrom validates the stored connection, discovers tools, and the plugin is ready', async () => {
      const built = (await factory.buildFrom({ url: fixture.url, label: 'Grafana MCP' }, { bearerToken: BEARER }, localDeps)) as McpSourcePlugin;
      expect(built.source).toBe(MCP_SOURCE);
      expect(built.operations()).toHaveLength(capturedReadOnly);
      expect(built.label).toBe('Grafana MCP');
      await built.close();
    });

    it('refuses a missing or non-http url as invalid-config', async () => {
      await expect(factory.buildFrom({}, {}, {})).rejects.toMatchObject({ kind: 'invalid-config', reason: /has no url/ });
      await expect(factory.buildFrom({ url: 'ftp://x' }, {}, {})).rejects.toMatchObject({ kind: 'invalid-config', reason: /http\(s\)/ });
    });

    it('refuses a forbidden address even when the URL is well-formed (specs/107, address re-validation)', async () => {
      await expect(factory.buildFrom({ url: 'https://169.254.169.254/mcp' }, {}, {})).rejects.toMatchObject({
        kind: 'invalid-config',
        reason: /url refused: link-local/,
      });
    });

    it('an unreachable server or a rejected token is a refusal, not a catalog entry that would fail', async () => {
      const err = await factory.buildFrom({ url: fixture.url }, { bearerToken: 'wrong' }, localDeps).catch((e) => e);
      expect(err).toBeInstanceOf(SourceConfigError);
      expect((err as SourceConfigError).kind).toBe('invalid-config');
      expect((err as SourceConfigError).reason).toMatch(/could not be listed/);
    });

    it('contextHint frames the connection as an external read-only tool source', () => {
      expect(factory.contextHint({ label: 'Grafana MCP' })).toMatch(/"Grafana MCP" is an external MCP server/);
      expect(factory.contextHint({})).toMatch(/read-only tool source/);
    });

    it('createPluginRegistry({ mcp }) builds the plugin through the same factory', async () => {
      const registry = createPluginRegistry({ mcp: { url: fixture.url, bearerToken: BEARER } });
      const p = registry.get(MCP_SOURCE) as McpSourcePlugin;
      expect(p).toBeInstanceOf(McpSourcePlugin);
      await p.refresh();
      expect(registry.list()[0].operations.length).toBe(capturedReadOnly);
      await p.close();
    });
  });
});

describe('pure helpers', () => {
  it('partitionTools: unannotated is excluded as unannotated, false as not-read-only, true offered', () => {
    const r = partitionTools([
      { name: 'a', inputSchema: { type: 'object' } },
      { name: 'b', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } },
      { name: 'c', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
      { name: 'd', inputSchema: { type: 'object' }, annotations: { destructiveHint: false } },
    ]);
    expect(r.readOnly.map((t) => t.name)).toEqual(['c']);
    expect(r.excluded).toEqual([
      { name: 'a', reason: 'unannotated' },
      { name: 'b', reason: 'not-read-only' },
      { name: 'd', reason: 'unannotated' },
    ]);
  });

  it('paramsFromInputSchema: name → "type[, required] — description"', () => {
    expect(
      paramsFromInputSchema({
        type: 'object',
        properties: { query: { type: 'string', description: 'Search text' }, limit: { type: 'integer' }, kind: { enum: ['a', 'b'] } },
        required: ['query'],
      }),
    ).toEqual({ query: 'string, required — Search text', limit: 'integer', kind: 'enum' });
    expect(paramsFromInputSchema(undefined)).toEqual({});
  });
});
