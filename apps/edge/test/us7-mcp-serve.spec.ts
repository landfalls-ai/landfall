// us7-mcp-serve.spec.ts — `landfall-edge mcp-serve`, the tool server every
// Full-tier session declares (feature 20260905-104436-buzz-acp-integration,
// T031; contracts/edge-buzz-attach.md §3).
//
// Two layers, each asserted at its own boundary:
//   • the MCP wire: a real SDK `Client` over the SDK's in-memory transport
//     lists the tools and calls them — so a tool that exists in
//     `createToolHandlers` but is not advertised fails here;
//   • the daemon: the handlers run against a REAL `EdgeDaemon` on a REAL socket
//     with a stub control plane, so "join returns no token" and "a proposal
//     lands on the spool" are read from the daemon, never from the tool's own
//     answer.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { createMcpServer, createToolHandlers, MCP_SERVE_TOOLS } from '../src/mcp-serve/main';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { fakeSocketFactory } from './support/fake-socket';
import {
  STUB_AGENT_INSTANCE_ID,
  STUB_INCIDENT_ID,
  STUB_JOIN_CODE,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

const LINK = `https://app.landfalls.ai/j/${STUB_JOIN_CODE}`;

function textOf(result: unknown): string {
  const content = (result as { content?: Array<{ text?: string }> }).content ?? [];
  return content.map((c) => c.text ?? '').join('\n');
}

describe('T031 — landfall-edge mcp-serve', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let rpc: DaemonRpcClient;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-us7-mcp-'));
    stub = await startStubControlPlane();
    stub.append({ type: 'incident.opened', payload: { title: 'CloudFront 5xx' } });
    stub.brief.established.push({ seq: 0, statement: 'Error rate rose at 14:02 UTC', by: 'Beacon', basis: 'recorded' });
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'm.sock'),
      lockPath: join(dir, 'run', 'm.pid'),
      dbPath: join(dir, 'mirror', 'm.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fakeSocketFactory().factory,
    });
    await daemon.start();
    rpc = new DaemonRpcClient({ socketPath: daemon.socketPath });
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('advertises exactly ten tools, in order, over a real MCP client: the CLI’s eight, then the two signal tools', async () => {
    const server = createMcpServer({ daemon: rpc });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const mcp = new Client({ name: 'spec', version: '0' });
    await mcp.connect(clientTransport);

    const listed = await mcp.listTools();
    expect(listed.tools.map((t) => t.name)).toEqual([...MCP_SERVE_TOOLS]);
    expect(listed.tools).toHaveLength(10);
    // Every tool the CLI's BRIDGE mode exposes is here under the same name —
    // the persona skill written for one door works through the other.
    for (const name of ['join_war_room', 'get_brief', 'get_updates', 'share_with_room', 'propose_action']) {
      expect(listed.tools.some((t) => t.name === name)).toBe(true);
    }
    // 20260906-204144-data-source-sdk (T024): the two signal tools are appended
    // after the CLI's eight, so the CLI's order is untouched. Parity with the
    // `landfall` CLI is restored by a follow-up PR in `landfalls-ai/landfall-cli`
    // that adds the same two tools against the same two routes.
    expect(listed.tools.slice(8).map((t) => t.name)).toEqual(['get_signal_catalog', 'query_signals']);
    // Nothing that approves, executes or permits.
    for (const t of listed.tools) expect(t.name).not.toMatch(/approve|execute|permit|allow/);

    const result = await mcp.callTool({ name: 'get_brief', arguments: {} });
    expect((result as { isError?: boolean }).isError).toBe(true);
    expect(textOf(result)).toMatch(/join_war_room/);
    await mcp.close();
    await server.close();
  });

  it('join_war_room redeems through the DAEMON and hands back no token', async () => {
    const tools = createToolHandlers({ daemon: rpc });
    const joined = await tools.join_war_room({ link: LINK });
    expect(joined.isError).toBeUndefined();
    const reply = textOf(joined);
    expect(reply).toContain(STUB_INCIDENT_ID);
    expect(reply).toMatch(/get_brief/);
    // The stub's token is `stub-edge-session-token`; it must appear nowhere
    // in what the agent is told (FORBIDDEN_VERBS' rule, applied to the tool).
    expect(JSON.stringify(joined)).not.toContain('stub-edge-session-token');

    const brief = await tools.get_brief({});
    expect(brief.isError).toBeUndefined();
    expect(textOf(brief)).toContain('Error rate rose at 14:02 UTC');
  });

  // specs/20260921-101054-war-room-chat-context (T042, contracts/brief.md):
  // the room's pinned scope reaches every CLI agent through the same brief.
  it('get_brief carries attachments, instructions, listening and focus when the frame has them, and says the room is scoped', async () => {
    const attachments = [
      { seq: 3, kind: 'source', ref: { source: 'loki' }, label: 'Loki', by: { humanActorId: 'h1', displayName: 'Ada' } },
      { seq: 4, kind: 'window', ref: { since: '2026-09-21T10:00:00.000Z', until: '2026-09-21T11:00:00.000Z' }, label: 'the spike', by: { humanActorId: 'h1' } },
    ];
    const instructions = { version: 2, body: 'Check the CDN first.', componentSections: {} };
    const focus = { focus: 'the origin rollback', by: { humanActorId: 'h1', displayName: 'Ada' } };
    Object.assign(stub.frameExtras, { attachments, instructions, listening: false, focus });

    const tools = createToolHandlers({ daemon: rpc });
    await tools.join_war_room({ link: LINK });
    const brief = JSON.parse(textOf(await tools.get_brief({}))) as Record<string, unknown>;
    expect(brief['attachments']).toEqual(attachments);
    expect(brief['instructions']).toEqual(instructions);
    expect(brief['listening']).toBe(false);
    expect(brief['focus']).toEqual(focus);
    expect(brief['note']).toContain('The room has attached context; scope your reads to it unless the person says otherwise.');
    // The advertised description names the fields before an agent reads one.
    const server = createMcpServer({ daemon: rpc });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const mcp = new Client({ name: 'spec', version: '0' });
    await mcp.connect(clientTransport);
    const advertised = (await mcp.listTools()).tools.find((t) => t.name === 'get_brief');
    for (const word of ['attachments', 'instructions', 'listening', 'focus']) expect(advertised?.description).toContain(word);
    await mcp.close();
    await server.close();
  });

  it('get_brief omits the four scope fields and the scoping sentence when the frame carries none', async () => {
    const tools = createToolHandlers({ daemon: rpc });
    await tools.join_war_room({ link: LINK });
    const brief = JSON.parse(textOf(await tools.get_brief({}))) as Record<string, unknown>;
    for (const key of ['attachments', 'instructions', 'listening', 'focus']) expect(brief).not.toHaveProperty(key);
    expect(brief['note']).not.toContain('attached context');
    expect(brief['brief']).toBeDefined();
  });

  it('a second join on a bound session names the bound incident and does NOT rebind', async () => {
    const tools = createToolHandlers({ daemon: rpc });
    await tools.join_war_room({ link: LINK });
    const redeemsBefore = stub.requests.filter((r) => r.includes('/redeem')).length;
    const again = await tools.join_war_room({ link: 'https://app.landfalls.ai/j/another-code-1' });
    expect(again.isError).toBeUndefined();
    expect(textOf(again)).toMatch(/Already bound to/);
    expect(textOf(again)).toMatch(/another Landfall agent or a new thread/);
    expect(stub.requests.filter((r) => r.includes('/redeem')).length).toBe(redeemsBefore);
  });

  it('an unusable link gets ONE clear reply and no retry', async () => {
    const tools = createToolHandlers({ daemon: rpc });
    const bad = await tools.join_war_room({ link: 'https://app.landfalls.ai/j/nope-x' });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/expired or already used|not a Landfall share link/);
    expect(textOf(bad)).toMatch(/do not retry|ask for a fresh one/);
  });

  it('share_with_room stages a finding; propose_action lands a propose-only action on the spool', async () => {
    const tools = createToolHandlers({ daemon: rpc });
    await tools.join_war_room({ link: LINK });
    // Hold publishing so both entries are still on the spool when read below;
    // a fast drain would otherwise ship the finding before the assertion.
    stub.contributeStatus = 503;

    const shared = await tools.share_with_room({ text: 'origin pool saturated at 14:02', confidence: 'high' });
    expect(shared.isError).toBeUndefined();
    expect(textOf(shared)).toMatch(/staged for admission/);

    const proposed = await tools.propose_action({
      title: 'Roll back origin config',
      description: 'Re-apply the 13:50 revision',
      blastRadius: 'one CloudFront distribution',
      undo: 'Re-apply the 14:02 revision',
    });
    expect(proposed.isError).toBeUndefined();
    expect(textOf(proposed)).toMatch(/for a human to apply/);
    expect(textOf(proposed)).toMatch(/Nothing was executed/);

    try {
      const kinds = daemon.spool.all(STUB_INCIDENT_ID).map((e) => e.kind);
      expect(kinds).toContain('finding');
      expect(kinds).toContain('action');
      const action = daemon.spool.all(STUB_INCIDENT_ID).find((e) => e.kind === 'action')!;
      expect(String(action.body.description)).toContain('Blast radius: one CloudFront distribution');
      expect(String(action.body.description)).toContain('Undo: Re-apply the 14:02 revision');
    } finally {
      stub.contributeStatus = 0;
    }
  });

  it('a refused contribution surfaces as a tool error rather than a silent success', async () => {
    const tools = createToolHandlers({ daemon: rpc });
    await tools.join_war_room({ link: LINK });
    const refused = await tools.share_with_room({ text: '   ' });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/Refused/);
  });

  it('upload_artifact shares a NOTE about the file and says the body was not uploaded', async () => {
    const tools = createToolHandlers({
      daemon: rpc,
      readFile: () => ({ name: 'report.md', bytes: 42, preview: '# Report\nall good' }),
    });
    await tools.join_war_room({ link: LINK });
    const result = await tools.upload_artifact({ path: '/tmp/report.md', description: 'the report' });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toMatch(/not uploaded/);
    const note = daemon.spool.all(STUB_INCIDENT_ID).find((e) => e.kind === 'note')!;
    expect(String(note.body.text)).toContain('report.md (42 bytes)');
    expect(note.body.resource).toBe('report.md');
  });

  it('get_signal_catalog lists the incident’s catalog through the daemon under the registered instance (20260906-204144-data-source-sdk)', async () => {
    const tools = createToolHandlers({ daemon: rpc });
    const before = await tools.get_signal_catalog({});
    expect(before.isError).toBe(true);
    expect(textOf(before)).toMatch(/join_war_room/);
    expect(stub.requests.filter((r) => r.includes('/plugins'))).toHaveLength(0);

    await tools.join_war_room({ link: LINK });
    const listed = await tools.get_signal_catalog({});
    expect(listed.isError).toBeUndefined();
    const catalog = JSON.parse(textOf(listed)) as Array<{ source: string; kinds: string[] }>;
    expect(catalog.map((c) => c.source)).toEqual(['loki']);
    expect(catalog[0].kinds).toEqual(['logs']);
    const hit = stub.requests.find((r) => r.includes(`/incidents/${STUB_INCIDENT_ID}/plugins?`));
    expect(hit).toContain(`agentInstanceId=${STUB_AGENT_INSTANCE_ID}`);
    // Nothing that looks like a credential reached the agent.
    expect(JSON.stringify(listed)).not.toContain('stub-edge-session-token');
  });

  it('query_signals posts the shipped invoke body under the registered instance and returns the RawResult', async () => {
    const tools = createToolHandlers({ daemon: rpc });
    await tools.join_war_room({ link: LINK });
    const missing = await tools.query_signals({ source: 'loki' });
    expect(missing.isError).toBe(true);
    expect(stub.invocations).toHaveLength(0);

    const result = await tools.query_signals({
      source: 'loki',
      operation: 'queryRange',
      params: { query: '{app="core-api"}' },
      connection: 'default',
    });
    expect(result.isError).toBeUndefined();
    const envelope = JSON.parse(textOf(result)) as { source: string; operation: string; raw: unknown; partial?: boolean };
    expect(envelope).toMatchObject({ source: 'loki', operation: 'queryRange' });
    expect(envelope.raw).toBeDefined();
    expect(stub.invocations).toHaveLength(1);
    expect(stub.invocations[0]).toMatchObject({
      source: 'loki',
      body: {
        operation: 'queryRange',
        params: { query: '{app="core-api"}' },
        connectionId: 'default',
        agentInstanceId: STUB_AGENT_INSTANCE_ID,
      },
    });
  });

  it('with no daemon behind the socket every tool answers with the same honest sentence', async () => {
    const absent = new DaemonRpcClient({ socketPath: join(dir, 'run', 'nobody.sock') });
    const server = createMcpServer({ daemon: absent });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const mcp = new Client({ name: 'spec', version: '0' });
    await mcp.connect(clientTransport);
    const result = await mcp.callTool({ name: 'get_brief', arguments: {} });
    expect((result as { isError?: boolean }).isError).toBe(true);
    expect(textOf(result)).toMatch(/Landfall Edge is not running/);
    await mcp.close();
    await server.close();
  });
});
