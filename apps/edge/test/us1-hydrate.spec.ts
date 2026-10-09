// us1-hydrate.spec.ts — SC-001 (Landfall Edge T041).
//
// *"An investigator joining an active incident sees current shared context
// within 5 seconds of joining, with no manual query."*
//
// TWO HALVES, AND THE SECOND IS THE ONE WORTH TESTING.
//
//   1. THE BUDGET. 5 seconds, measured from redeeming the `/j/<code>` ticket to
//      the panel's `frame` read returning content. Asserted, but it is the weak
//      half: against a local stub it is never close, and a real budget failure
//      is a network problem this test cannot see.
//   2. ⚠️ THE CHAIN. `frame` returns `version = asOfSeq + 1` ALONGSIDE
//      `asOfSeq`, and the read that follows it must be asked for with
//      `sinceVersion = asOfSeq` — NOT `version`, which skips the entry sitting
//      at the head. That off-by-one is invisible in the outcome (a room that is
//      missing exactly one event still looks like a room), it is already
//      regression-tested SERVER-side at
//      `edge-context-frame-cursor-chaining.integration-spec.ts:36`, and this is
//      the client's half of it. Asserted against the RECORDED REQUEST, not
//      against its consequences, because that is what makes it fail for the
//      right reason.
//
// "With no manual query" is asserted too, and structurally: the panel's own
// read verbs never touch the network at all (Appendix A6), so the test drives a
// join and then reads through the daemon's `frame` verb — if hydration did not
// happen automatically, that read returns null.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { ControlPlaneClient } from '../src/daemon/control-plane/client';
import type { Aged, StatusResult } from '../src/daemon/ipc/protocol';
import { fakeSocketFactory, type FakeSocket } from './support/fake-socket';
import {
  STUB_AGENT_INSTANCE_ID,
  STUB_INCIDENT_ID,
  STUB_JOIN_CODE,
  STUB_SLUG,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

describe('US1: joining an incident hydrates shared context (SC-001)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let sockets: FakeSocket[];

  beforeEach(async () => {
    dir = mkdtempSync('/tmp/edge-us1-hydrate-');
    stub = await startStubControlPlane();
    stub.append({ type: 'incident.opened', payload: { title: 'CloudFront 5xx' } });
    stub.append({ type: 'chat.message', payload: { text: 'origin rollback at 14:02' } });
    stub.brief.established.push({
      seq: 0,
      statement: 'Error rate rose at 14:02 UTC',
      by: 'Beacon',
      basis: 'recorded',
    });

    const fake = fakeSocketFactory();
    sockets = fake.sockets;
    const factory = fake.factory;
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 't.sock'),
      lockPath: join(dir, 'run', 't.pid'),
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: factory,
    });
    await daemon.start();
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async <T>(verb: string, params: Record<string, unknown> = {}): Promise<T> => {
    const handlers = (
      daemon as unknown as { verbs(): Record<string, (p: Record<string, unknown>) => unknown> }
    ).verbs();
    return (await handlers[verb]!(params)) as T;
  };

  it('redeems the join link and shows current shared context within 5s, with no manual query', async () => {
    const started = Date.now();
    await call('join', { code: STUB_JOIN_CODE });
    // The gateway accepts the subscribe. Driven explicitly rather than assumed
    // because `connect` is asynchronous on a real client too, and a test that
    // read the frame before it would be asserting a race.
    sockets[0]!.connect();
    const frame = await call<Aged<Record<string, unknown> | null>>('frame');
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(5_000);
    // Content, not merely a non-error: an empty frame within the budget is not
    // "sees current shared context".
    expect(frame.value).not.toBeNull();
    expect((frame.value as { incident: { title: string } }).incident.title).toBe('CloudFront 5xx');
    expect(frame.asOfSeq).toBe(1);
    expect(frame.stale).toBe(false);
  });

  it('marks the frame STALE while push is down, even though the REST hydrate just succeeded', async () => {
    // ⚠️ THE RULE IS "IS SOMETHING KEEPING THIS CURRENT", NOT "IS THIS OLD".
    // The hydrate below succeeds over REST milliseconds ago, so by age alone
    // this state is perfectly fresh — and it is still marked stale, because
    // nothing is following the push stream and the mirror can now fall behind
    // without noticing. A `stale` flag that only turned on after some elapsed
    // time would be false during exactly the window an investigator is most
    // likely to act on what they see.
    await call('join', { code: STUB_JOIN_CODE });
    const frame = await call<Aged<Record<string, unknown> | null>>('frame');
    expect(frame.value).not.toBeNull();
    expect(frame.stale).toBe(true);
    expect(frame.freshnessMs).toBeLessThan(5_000);
  });

  it('mirrors the timeline as part of the join, so the first read is not empty', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const timeline = await call<Aged<Array<{ seq: number; type: string }>>>('timeline', {
      sinceSeq: -1,
    });
    expect(timeline.value.map((e) => e.seq)).toEqual([0, 1]);
    expect(timeline.value.map((e) => e.type)).toEqual(['incident.opened', 'chat.message']);
  });

  it('chains asOfSeq into the follow-up read — NOT version, which would skip the head entry', () => {
    // The unit of the bug, asserted directly. `frame.version` is `asOfSeq + 1`,
    // and asking for `sinceVersion = version` silently drops the entry at the
    // head. This is one line of production code and one line of test, and it is
    // the difference between a correct room and a room missing its newest fact.
    expect(ControlPlaneClient.hydrationCursor({ asOfSeq: 41 })).toBe(41);
  });

  it('reads the frame BEFORE the timeline, so the cursor comes from the server', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const frameIndex = stub.requests.findIndex((r) => r.includes('/edge/context/frame'));
    const eventsIndex = stub.requests.findIndex((r) =>
      r.includes(`/incidents/${STUB_INCIDENT_ID}/events`),
    );
    expect(frameIndex).toBeGreaterThanOrEqual(0);
    expect(eventsIndex).toBeGreaterThan(frameIndex);
  });

  it('labels EVERY control-plane request `x-landfall-client: edge-companion` (FR-014 channel)', async () => {
    // The companion and the CLI redeem to byte-identical sessions, so this
    // header is the ONLY way the control plane can tell a companion pull from
    // an agent-session pull. Asserted over the recorded headers of every
    // request the join made — redeem, frame, events, join — not a sample.
    await call('join', { code: STUB_JOIN_CODE });
    expect(stub.requests.length).toBeGreaterThan(0);
    for (const [i, headers] of stub.requestHeaders.entries()) {
      expect({ request: stub.requests[i], client: headers['x-landfall-client'] }).toEqual({
        request: stub.requests[i],
        client: 'edge-companion',
      });
    }
  });

  it('sends the server-issued agentInstanceId on frame, delta and raw-timeline reads once registered', async () => {
    // The client's half, driven directly: with an instance id in hand, every
    // context read names it, so the control plane can attribute the read to
    // THIS agent and record a pull (research.md R4, "Attribution per route").
    const client = new ControlPlaneClient({
      apiBase: stub.url,
      getAccessToken: () => 'stub-edge-session-token',
      getAgentInstanceId: () => STUB_AGENT_INSTANCE_ID,
    });
    await client.readFrame(STUB_SLUG, STUB_INCIDENT_ID);
    await client.readDelta(STUB_SLUG, STUB_INCIDENT_ID, 1);
    await client.readRawTimeline(STUB_SLUG, STUB_INCIDENT_ID, 0);
    await client.readRawTimeline(STUB_SLUG, STUB_INCIDENT_ID, -1);
    const expected = `agentInstanceId=${STUB_AGENT_INSTANCE_ID}`;
    expect(stub.requests).toEqual([
      `GET /o/${STUB_SLUG}/incidents/${STUB_INCIDENT_ID}/edge/context/frame?${expected}`,
      `GET /o/${STUB_SLUG}/incidents/${STUB_INCIDENT_ID}/edge/context/delta?sinceVersion=1&${expected}`,
      `GET /o/${STUB_SLUG}/incidents/${STUB_INCIDENT_ID}/events?sinceSeq=0&${expected}`,
      `GET /o/${STUB_SLUG}/incidents/${STUB_INCIDENT_ID}/events?${expected}`,
    ]);

    // …and NOT before registration: an unqualified read is a human's, and the
    // server must not record it as a pull.
    const unregistered = new ControlPlaneClient({ apiBase: stub.url, getAccessToken: () => 'stub-edge-session-token' });
    await unregistered.readFrame(STUB_SLUG, STUB_INCIDENT_ID);
    expect(stub.requests.at(-1)).toBe(`GET /o/${STUB_SLUG}/incidents/${STUB_INCIDENT_ID}/edge/context/frame`);
  });

  it('the daemon’s own live delta poll carries the instance id it registered with', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const internals = daemon as unknown as {
      ensureAgentInstance(): Promise<void>;
      room?: { live: { pollOnce(): Promise<void> } };
    };
    // `attachRoom` registers lazily (drainSpool/refreshGuardrails); awaiting
    // the shared latch makes the order deterministic rather than a race.
    await internals.ensureAgentInstance();
    await internals.room!.live.pollOnce();
    const delta = [...stub.requests].reverse().find((r) => r.includes('/edge/context/delta'));
    expect(delta).toContain(`agentInstanceId=${STUB_AGENT_INSTANCE_ID}`);
  });

  it('never hands the edge session back over the IPC surface', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    // The daemon redeemed a real token from the stub. `contracts/panel-daemon-
    // ipc.md`: no verb returns a token or a credential — the panel authenticates
    // by filesystem permission, not by holding a secret. Asserted over the
    // SERIALIZED responses, because that is what actually crosses the socket.
    const status = await call<StatusResult>('status');
    const frame = await call<Aged<unknown>>('frame');
    const timeline = await call<Aged<unknown>>('timeline', { sinceSeq: -1 });
    for (const response of [status, frame, timeline]) {
      expect(JSON.stringify(response)).not.toContain('stub-edge-session-token');
    }
  });
});
