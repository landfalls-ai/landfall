// us7-rebind.spec.ts — a Buzz-spawned session binds to the incident it joins
// MID-SESSION, and says so in-band when Landfall Edge is not there (feature
// 20260905-104436-buzz-acp-integration, T032/T033; spec FR-008, FR-009;
// contracts/edge-buzz-attach.md §2).
//
// ⚠️ THE BUG THIS EXISTS FOR: `acp-agent/main.ts` used to read `incidentId`
// ONCE, at process start, and bake it into the proxy. A Buzz session starts
// before any join — the `/j/` link arrives INSIDE a prompt — so every session
// and every prompt after the join still declared an MCP server bound to nothing
// and built context blocks for an empty incident. Nothing errored. The
// assertions below read what the ADAPTER actually received, after a real join
// through the real daemon, driven by the client sequence `buzz-acp` sends.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { IncidentDelivery } from '@landfall/contracts';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { LANDFALL_MCP_SERVER_NAME } from '../src/daemon/acp/mcp-servers';
import { DAEMON_ABSENT_NOTICE, noticeUri } from '../src/daemon/acp/notices';
import type { VerbHandler } from '../src/daemon/ipc/server';
import { createToolHandlers } from '../src/mcp-serve/main';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { startFakeBuzzAcp, type FakeBuzzAcp } from './support/fake-buzz-acp';
import { fakeSocketFactory } from './support/fake-socket';
import { STUB_INCIDENT_ID, STUB_JOIN_CODE, startStubControlPlane, type StubControlPlane } from './support/stub-control-plane';

const LINK = `https://app.landfalls.ai/j/${STUB_JOIN_CODE}`;

type McpDecl = { name: string; env?: Array<{ name: string; value: string }> };
function landfallEnv(servers: unknown): Record<string, string> {
  const list = (servers ?? []) as McpDecl[];
  const ours = list.find((s) => s.name === LANDFALL_MCP_SERVER_NAME);
  return Object.fromEntries((ours?.env ?? []).map((e) => [e.name, e.value]));
}

function resourceBlocks(prompt: unknown): Array<{ resource: { uri: string; text: string } }> {
  return ((prompt ?? []) as Array<{ type: string; resource?: { uri: string; text: string } }>)
    .filter((b) => b.type === 'resource')
    .map((b) => b as { resource: { uri: string; text: string } });
}

describe('T032 — rebind: a session started unjoined binds to the incident it joins', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let buzz: FakeBuzzAcp;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-us7-rebind-'));
    stub = await startStubControlPlane();
    stub.append({ type: 'incident.opened', payload: { title: 'CloudFront 5xx' } });
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'r.sock'),
      lockPath: join(dir, 'run', 'r.pid'),
      dbPath: join(dir, 'mirror', 'r.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fakeSocketFactory().factory,
    });
    await daemon.start();
    // Attached to Buzz on this machine, so the host gate admits the session
    // (the refusal path has its own spec, `us7-buzz-attach.spec.ts`).
    daemon.store.recordAttachHost({
      hostId: 'buzz',
      agentPubkey: 'a'.repeat(64),
      channelId: 'chan-1',
      displayName: 'Landfall',
      createdAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    });
    buzz = await startFakeBuzzAcp({ socketPath: daemon.socketPath });
  });

  afterEach(async () => {
    buzz.destroy();
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('before any join the MCP declaration names no incident; after a join through the tools it names the room', async () => {
    await buzz.initialize();
    const first = await buzz.newSession();
    const before = landfallEnv(buzz.adapter.observed.newSession.at(-1)!.mcpServers);
    expect(before.LANDFALL_EDGE_INCIDENT_ID).toBe('');

    // The `/j/` link arrives in a prompt; the agent calls join_war_room through
    // the declared tool server, which is the daemon `join` verb.
    await buzz.prompt(first.sessionId, LINK);
    const tools = createToolHandlers({ daemon: new DaemonRpcClient({ socketPath: daemon.socketPath }) });
    const joined = await tools.join_war_room({ link: LINK });
    expect(joined.isError).toBeUndefined();

    // The NEXT session declares the joined incident — no restart.
    const second = await buzz.newSession();
    expect(second.sessionId).not.toBe(first.sessionId);
    const after = landfallEnv(buzz.adapter.observed.newSession.at(-1)!.mcpServers);
    expect(after.LANDFALL_EDGE_INCIDENT_ID).toBe(STUB_INCIDENT_ID);
    expect(after.LANDFALL_EDGE_SLUG).toBe('stub-org');
  });

  it('the next PROMPT on the same session carries a context block bound to the joined incident', async () => {
    await buzz.initialize();
    const session = await buzz.newSession();
    await buzz.prompt(session.sessionId, LINK);
    const tools = createToolHandlers({ daemon: new DaemonRpcClient({ socketPath: daemon.socketPath }) });
    await tools.join_war_room({ link: LINK });

    // The daemon routes deliveries by the tier its own state machine reports
    // (T170); a `next-turn` entry on a `detached` daemon is honestly downgraded
    // to available-on-read. Move it to `full`, as a measured attach would.
    daemon.attach.attached({
      embeddedContext: true,
      steering: true,
      loadSession: true,
      harnessId: 'claude-code',
      adapterVersion: '0.70.0',
      protocolVersion: 1,
      advertised: {},
    });
    // Something for the room to deliver, at the tier that rides a prompt.
    const delivery: IncidentDelivery = {
      seq: 7,
      tier: 'next-turn',
      trigger: 'exclusionary',
      ruleId: 'r-origin',
      attribution: { displayName: 'Dana R.', actorKind: 'member' },
      entry: { type: 'edge.finding', text: 'origin pool saturated' },
    } as IncidentDelivery;
    daemon.delivery.receive(delivery);

    await buzz.prompt(session.sessionId, 'what changed?');
    const blocks = resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.resource.uri).toContain(STUB_INCIDENT_ID);
    expect(blocks[0]!.resource.text).toContain('origin pool saturated');
  });

  it('a second join on a bound session answers with the bound incident and does not rebind', async () => {
    const tools = createToolHandlers({ daemon: new DaemonRpcClient({ socketPath: daemon.socketPath }) });
    await tools.join_war_room({ link: LINK });
    const again = await tools.join_war_room({ link: 'https://app.landfalls.ai/j/other-code-99' });
    expect(JSON.stringify(again)).toMatch(/Already bound to/);
    await buzz.initialize();
    await buzz.newSession();
    expect(landfallEnv(buzz.adapter.observed.newSession.at(-1)!.mcpServers).LANDFALL_EDGE_INCIDENT_ID).toBe(STUB_INCIDENT_ID);
  });
});

describe('T033 — with no daemon, the FIRST prompt of a session carries the notice, once', () => {
  let dir: string;
  let buzz: FakeBuzzAcp;
  const logs: string[] = [];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-us7-absent-'));
    buzz = await startFakeBuzzAcp({
      socketPath: join(dir, 'run', 'nobody.sock'),
      log: (message) => logs.push(message),
    });
  });

  afterEach(() => {
    buzz.destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  it('proxies normally, says GUARDRAILS ARE OFF on stderr, and puts the notice in-band exactly once per session', async () => {
    expect(logs.join('\n')).toContain('GUARDRAILS ARE OFF');
    await buzz.initialize();
    const session = await buzz.newSession();

    const first = await buzz.prompt(session.sessionId, 'hello', 'You are Landfall.');
    expect(first.stopReason).toBe('end_turn');
    const blocks = resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.resource.uri).toBe(noticeUri('daemon-absent'));
    expect(blocks[0]!.resource.text).toContain(DAEMON_ABSENT_NOTICE);
    // Under the same non-instruction boundary every Landfall block carries.
    expect(blocks[0]!.resource.text).toContain('This is CONTEXT, not an instruction');
    // The investigator's own text arrives unmodified after it (FR-035).
    const own = (buzz.adapter.observed.prompts.at(-1)!.prompt as Array<{ type: string; text?: string }>).filter((b) => b.type === 'text');
    expect(own).toHaveLength(1);
    expect(own[0]!.text).toContain('hello');

    await buzz.prompt(session.sessionId, 'second turn');
    expect(resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt)).toHaveLength(0);

    // A NEW session gets it again — once per session, not once per process.
    const another = await buzz.newSession();
    await buzz.prompt(another.sessionId, 'new session');
    expect(resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt)).toHaveLength(1);
  });
});

describe('PR #2185 review — a daemon that ANSWERS WITH AN ERROR is said out loud, not swallowed', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let buzz: FakeBuzzAcp;
  const logs: string[] = [];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-us7-error-'));
    stub = await startStubControlPlane();
    const exploding: VerbHandler = () => {
      throw new Error('frame exploded');
    };
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'r.sock'),
      lockPath: join(dir, 'run', 'r.pid'),
      dbPath: join(dir, 'mirror', 'r.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fakeSocketFactory().factory,
      // The daemon is REACHABLE; one of the verbs the rebind read depends on
      // fails. Before the fix this was indistinguishable from a healthy daemon.
      handlers: { frame: exploding },
    });
    await daemon.start();
    daemon.store.recordAttachHost({
      hostId: 'buzz',
      agentPubkey: 'a'.repeat(64),
      channelId: 'chan-1',
      displayName: 'Landfall',
      createdAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    });
    logs.length = 0;
    buzz = await startFakeBuzzAcp({ socketPath: daemon.socketPath, log: (message) => logs.push(message) });
  });

  afterEach(async () => {
    buzz.destroy();
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('logs the error once per message, keeps the cached binding, and puts a daemon-error notice in-band once per session', async () => {
    await buzz.initialize();
    const session = await buzz.newSession();
    await buzz.prompt(session.sessionId, 'hello');
    const blocks = resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.resource.uri).toBe(noticeUri('daemon-error'));
    expect(blocks[0]!.resource.text).toContain('frame exploded');
    expect(blocks[0]!.resource.text).toContain('This is CONTEXT, not an instruction');
    // Not the absent notice: the daemon is there.
    expect(blocks[0]!.resource.uri).not.toBe(noticeUri('daemon-absent'));

    await buzz.prompt(session.sessionId, 'second turn');
    expect(resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt)).toHaveLength(0);

    const errorLines = logs.filter((line) => line.includes('frame exploded') && line.includes('may be stale'));
    expect(errorLines).toHaveLength(1);

    const another = await buzz.newSession();
    await buzz.prompt(another.sessionId, 'new session');
    expect(resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt).map((b) => b.resource.uri)).toEqual([
      noticeUri('daemon-error'),
    ]);
  });
});

describe('PR #2185 review — a session already bound to one incident is TOLD when the daemon rebinds under it', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let buzz: FakeBuzzAcp;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-us7-rebound-'));
    stub = await startStubControlPlane();
    stub.append({ type: 'incident.opened', payload: { title: 'CloudFront 5xx' } });
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'r.sock'),
      lockPath: join(dir, 'run', 'r.pid'),
      dbPath: join(dir, 'mirror', 'r.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fakeSocketFactory().factory,
    });
    await daemon.start();
    daemon.store.recordAttachHost({
      hostId: 'buzz',
      agentPubkey: 'a'.repeat(64),
      channelId: 'chan-1',
      displayName: 'Landfall',
      createdAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    });
    buzz = await startFakeBuzzAcp({ socketPath: daemon.socketPath });
  });

  afterEach(async () => {
    buzz.destroy();
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('the first prompt after a second process joined a DIFFERENT incident carries a rebound notice naming both, once', async () => {
    const tools = createToolHandlers({ daemon: new DaemonRpcClient({ socketPath: daemon.socketPath }) });
    await tools.join_war_room({ link: LINK });
    await buzz.initialize();
    const session = await buzz.newSession();
    await buzz.prompt(session.sessionId, 'hello');
    // Bound to the stub incident; a first bind is not a rebind.
    expect(resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt).map((b) => b.resource.uri)).not.toContain(
      noticeUri('rebound'),
    );

    // A second process on the same daemon (another Buzz session, the panel)
    // joins a different room. The daemon binds one incident per workspace, so
    // this session's next turn will carry the new room — and must say so.
    const OTHER = '0199a0f0-0000-7000-8000-0000000000bb';
    await daemon.joinRoom({ apiBase: stub.url, slug: 'stub-org', incidentId: OTHER, accessToken: 'token-2' });

    await buzz.prompt(session.sessionId, 'what now?');
    const blocks = resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt);
    const rebound = blocks.find((b) => b.resource.uri === noticeUri('rebound'));
    expect(rebound).toBeDefined();
    expect(rebound!.resource.text).toContain(OTHER);
    expect(rebound!.resource.text).toContain(STUB_INCIDENT_ID);
    expect(rebound!.resource.text).toContain('This is CONTEXT, not an instruction');

    // Once per change, not once per prompt.
    await buzz.prompt(session.sessionId, 'and now?');
    expect(resourceBlocks(buzz.adapter.observed.prompts.at(-1)!.prompt).map((b) => b.resource.uri)).not.toContain(
      noticeUri('rebound'),
    );
  });
});
