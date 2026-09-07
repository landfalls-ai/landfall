// us7-daemon-verbs.spec.ts — the two daemon verbs `landfall-edge mcp-serve`
// needed and nothing else had (feature 20260905-104436-buzz-acp-integration,
// T030; `protocol.ts`'s `TOOL_VERBS`; contracts/edge-buzz-attach.md §3).
//
// ⚠️ THE ASSERTIONS ARE ABOUT THE FAR END. "the verb returned accepted" and "the
// contribution reached the control plane under the agent's identity, as the
// kind it was sent as, redacted" are different claims, and only the second is
// what FR-025/FR-026 need. So `contribute` is asserted on the DAEMON'S SPOOL
// (kind, body, redaction) and then on the STUB CONTROL PLANE (what was POSTed).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import {
  FORBIDDEN_VERBS,
  IPC_VERBS,
  READ_VERBS,
  TOOL_VERBS,
  WRITE_VERBS,
  type ContributeAck,
  type SearchResult,
  type SignalsCatalogResult,
  type SignalsQueryResult,
} from '../src/daemon/ipc/protocol';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { fakeSocketFactory } from './support/fake-socket';
import {
  STUB_AGENT_INSTANCE_ID,
  STUB_INCIDENT_ID,
  STUB_JOIN_CODE,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('T030 — the tool verbs (search, contribute)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let client: DaemonRpcClient;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-us7-verbs-'));
    stub = await startStubControlPlane();
    stub.append({ type: 'chat.message', payload: { text: 'the origin pool is saturated' } });
    stub.append({ type: 'edge.finding', payload: { text: 'cache hit rate fell at 14:02' } });
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'v.sock'),
      lockPath: join(dir, 'run', 'v.pid'),
      dbPath: join(dir, 'mirror', 'v.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fakeSocketFactory().factory,
    });
    await daemon.start();
    client = new DaemonRpcClient({ socketPath: daemon.socketPath });
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('declares the tool verbs, in their own category, and forbids the same names as before', () => {
    // 20260906-204144-data-source-sdk (T021) appended `signals.catalog` and
    // `signals.query`: both await the network, so they belong here and not
    // among the reads.
    expect([...TOOL_VERBS]).toEqual(['search', 'contribute', 'signals.catalog', 'signals.query']);
    for (const verb of TOOL_VERBS) {
      expect(IPC_VERBS as readonly string[]).toContain(verb);
      // NOT a read (reads never touch the network) and NOT a write (writes are
      // the panel's decision DTOs). See `protocol.ts`.
      expect(READ_VERBS as readonly string[]).not.toContain(verb);
      expect(WRITE_VERBS as readonly string[]).not.toContain(verb);
    }
    for (const forbidden of FORBIDDEN_VERBS) expect(IPC_VERBS as readonly string[]).not.toContain(forbidden);
  });

  it('refuses every tool verb before a room is joined, with a reason and no network call', async () => {
    await expect(client.call('search', { query: 'origin' })).rejects.toThrow(/join a war room first/);
    const ack = await client.call<ContributeAck>('contribute', { kind: 'finding', text: 'x' });
    expect(ack).toEqual({ outcome: 'refused', reason: expect.stringMatching(/join a war room first/) });
    await expect(client.call('signals.catalog')).rejects.toThrow(/join a war room first/);
    await expect(client.call('signals.query', { source: 'loki', operation: 'queryRange' })).rejects.toThrow(/join a war room first/);
    expect(stub.requests.filter((r) => r.includes('/edge/') || r.includes('/plugins'))).toHaveLength(0);
  });

  it('`signals.catalog` goes to the incident-scoped catalog route under the registered instance (20260906-204144-data-source-sdk)', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    const catalog = await client.call<SignalsCatalogResult>('signals.catalog');
    expect(catalog.map((c) => c.source)).toEqual(['loki']);
    expect(catalog[0].kinds).toEqual(['logs']);
    expect(catalog[0].operations.map((o) => o.operation)).toEqual(['queryRange']);
    const hit = stub.requests.find((r) => r.includes(`/incidents/${STUB_INCIDENT_ID}/plugins?`));
    expect(hit).toBeDefined();
    expect(hit).toContain(`agentInstanceId=${STUB_AGENT_INSTANCE_ID}`);
  });

  it('`signals.query` POSTs the shipped invoke body with the instance id, and returns the RawResult verbatim', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    const result = await client.call<SignalsQueryResult>('signals.query', {
      source: 'loki',
      operation: 'queryRange',
      params: { query: '{app="core-api"}' },
      account: 'prod-eu',
    });
    expect(result).toMatchObject({ source: 'loki', operation: 'queryRange', params: { query: '{app="core-api"}' } });
    expect(result.raw).toBeDefined();
    expect(stub.invocations).toHaveLength(1);
    expect(stub.invocations[0].source).toBe('loki');
    expect(stub.invocations[0].body).toMatchObject({
      operation: 'queryRange',
      params: { query: '{app="core-api"}' },
      accountId: 'prod-eu',
      agentInstanceId: STUB_AGENT_INSTANCE_ID,
    });
    expect(stub.invocations[0].body).not.toHaveProperty('connectionId');
  });

  it('`signals.query` refuses a missing source or operation without asking the network', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    await expect(client.call('signals.query', { source: 'loki' })).rejects.toThrow(/source and an operation/);
    await expect(client.call('signals.query', { operation: 'queryRange' })).rejects.toThrow(/source and an operation/);
    expect(stub.invocations).toHaveLength(0);
  });

  it('`search` goes to the control plane’s own search route and returns its hits', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    const result = await client.call<SearchResult>('search', { query: 'origin pool' });
    expect(result.hits).toHaveLength(1);
    expect((result.hits[0] as { payload: { text: string } }).payload.text).toContain('origin pool');
    const hit = stub.requests.find((r) => r.includes('/edge/context/search'));
    expect(hit).toBeDefined();
    // Attributed to the registered agent instance, like every other edge read.
    expect(hit).toContain(`agentInstanceId=${STUB_AGENT_INSTANCE_ID}`);
    expect(hit).toContain('q=origin%20pool');
  });

  it('`search` refuses an empty query without asking the network', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    await expect(client.call('search', { query: '   ' })).rejects.toThrow(/non-empty/);
    expect(stub.requests.filter((r) => r.includes('/edge/context/search'))).toHaveLength(0);
  });

  it('`contribute` finding → spooled as `finding`, redacted, then POSTed under the agent instance', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    const ack = await client.call<ContributeAck>('contribute', {
      kind: 'finding',
      text: 'the deploy at 14:02 used AKIAIOSFODNN7EXAMPLE as its key',
      confidence: 'high',
      resource: 'cloudfront-origin',
    });
    expect(ack.outcome).toBe('accepted');
    if (ack.outcome !== 'accepted') return;
    // Rule 4 of the write verbs, applied here too: the credential never
    // reached disk — the spooled body is already redacted, and the ack says
    // how much was removed.
    expect(ack.redactionCount).toBeGreaterThan(0);

    await waitFor(() => stub.contributions.length === 1, 'the finding to publish');
    const posted = stub.contributions[0]!;
    expect(posted.kind).toBe('finding');
    expect(posted.agentInstanceId).toBe(STUB_AGENT_INSTANCE_ID);
    expect(String(posted.body.text)).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(posted.body).toMatchObject({ confidence: 'high', resource: 'cloudfront-origin', publishedVia: 'direct' });
    // The stub maps it to the same event type the shipped server does, and it
    // is what the admission gate stages (`gated: true` server-side).
    expect(stub.events.at(-1)!.type).toBe('edge.finding');
  });

  it('`contribute` action → spooled as `action`, published as a propose-only `edge.action.proposed`', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    const ack = await client.call<ContributeAck>('contribute', {
      kind: 'action',
      description: 'Roll back the origin config to the 13:50 revision',
      dryRunPreview: 'Undo: re-apply the 14:02 revision',
      // An execution field a caller might smuggle. It never reaches the body.
      execute: true,
    });
    expect(ack.outcome).toBe('accepted');
    await waitFor(() => stub.contributions.length === 1, 'the action to publish');
    const posted = stub.contributions[0]!;
    expect(posted.kind).toBe('action');
    expect(posted.body).not.toHaveProperty('execute');
    expect(posted.body.description).toContain('Roll back');
    expect(stub.events.at(-1)!.type).toBe('edge.action.proposed');
  });

  it('`contribute` note → spooled as `note`', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    const ack = await client.call<ContributeAck>('contribute', { kind: 'note', text: 'Artifact: report.md (12 bytes)' });
    expect(ack.outcome).toBe('accepted');
    expect(daemon.spool.all(STUB_INCIDENT_ID).map((e) => e.kind)).toContain('note');
  });

  it('dedupes the same contribution on content, and refuses an empty or unknown one', async () => {
    await client.call('join', { code: STUB_JOIN_CODE });
    // The content-hash dedupe lives on the SPOOL, so it only sees an entry that
    // has not been published yet. Hold the control plane at 503 so the first
    // finding stays pending; otherwise a fast drain (CI runners, not laptops)
    // publishes it between the two calls and the second is truthfully "new".
    stub.contributeStatus = 503;
    try {
      const first = await client.call<ContributeAck>('contribute', { kind: 'finding', text: 'same finding' });
      const second = await client.call<ContributeAck>('contribute', { kind: 'finding', text: 'same finding' });
      expect(first.outcome).toBe('accepted');
      expect(second.outcome).toBe('duplicate');
    } finally {
      stub.contributeStatus = 0;
    }
    expect(await client.call<ContributeAck>('contribute', { kind: 'finding', text: '   ' })).toMatchObject({ outcome: 'refused' });
    expect(await client.call<ContributeAck>('contribute', { kind: 'execute', text: 'x' })).toMatchObject({ outcome: 'refused' });
  });
});
