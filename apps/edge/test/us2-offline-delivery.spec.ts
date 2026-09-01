// us2-offline-delivery.spec.ts — FR-010 / SC-011 (Landfall Edge T060;
// quickstart.md §4).
//
// *"Produce capture and a finding while the control plane is down, restore,
// assert everything publishes exactly once."*
//
// ⚠️ THE STUB RECORDS IDEMPOTENCY KEYS, AND quickstart.md §4 INSISTS ON IT FOR A
// REASON: *"so a duplicate is DETECTED rather than assumed absent."* Against an
// endpoint that ignored the key, a client that published every entry twice would
// produce a perfectly green test — the second copy would simply land and nobody
// would count it. `stub-control-plane.ts` therefore mirrors the shipped server's
// behaviour: `ContextAppendIdempotency`'s `@@unique([incidentId,
// idempotencyKey])` plus the replay-returns-the-original-`seq` path in
// `postgres-context-driver.ts`. Exactly-once here is at-least-once delivery plus
// server-side dedupe on T035's client-supplied key, and both halves are asserted.
//
// ⚠️ THE CONTROL PLANE IS ACTUALLY STOPPED, not mocked into rejecting. A closed
// listening socket produces a real `ECONNREFUSED` through the real `fetch` path;
// a mocked rejection proves the client handles a rejected promise, which is a
// different and much weaker claim.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { fakeSocketFactory, type FakeSocket } from './support/fake-socket';
import {
  STUB_INCIDENT_ID,
  STUB_JOIN_CODE,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

describe('US2: everything captured offline publishes exactly once on reconnect (FR-010, SC-011)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let sockets: FakeSocket[];
  let keyStore: InMemoryMirrorKeyStore;

  beforeEach(async () => {
    dir = mkdtempSync('/tmp/edge-us2-offline-');
    stub = await startStubControlPlane();
    keyStore = new InMemoryMirrorKeyStore();

    const fake = fakeSocketFactory();
    sockets = fake.sockets;
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 't.sock'),
      lockPath: join(dir, 'run', 't.pid'),
      dbPath: join(dir, 'mirror', 't.db'),
      spoolDir: join(dir, 'spool'),
      keyStore,
      apiBase: stub.url,
      socketFactory: fake.factory,
    });
    await daemon.start();
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async <T>(verb: string, params: Record<string, unknown> = {}): Promise<T> => {
    const handlers = (
      daemon as unknown as { verbs(): Record<string, (p: Record<string, unknown>) => unknown> }
    ).verbs();
    return (await handlers[verb]!(params)) as T;
  };

  /** Join, then take the network away — an investigator who was in the room and
   * then got on a plane. */
  const goOffline = async (): Promise<void> => {
    await call('join', { code: STUB_JOIN_CODE });
    sockets[0]?.connect();
    await daemon.drainSpool();
    sockets[0]?.drop();
    await stub.stop();
  };

  const produceWork = async (): Promise<void> => {
    for (let i = 0; i < 5; i += 1) {
      daemon.onHookEvent('claude-code', 'PostToolUse', {
        tool_name: 'Bash',
        tool_input: { command: `kubectl logs deploy/api --since=5m --tail=${i}00` },
        tool_response: 'no errors in window',
      });
    }
    await daemon.capture.drain();

    const finding = daemon.proposeFinding({
      text: 'the origin pool started returning 5xx right after the 14:02 rollback',
      confidence: 'high',
      artifacts: [{ sourceType: 'telemetry', quote: 'origin_5xx rate 0.4% to 31% at 14:02Z' }],
    });
    expect(finding.outcome).toBe('accepted');
  };

  it('queues capture and a finding while the control plane is down, losing nothing', async () => {
    await goOffline();
    await produceWork();

    // Nothing reached the server, because there is no server.
    expect(stub.contributions).toHaveLength(0);
    // Everything is durably queued: 5 captures + 1 finding.
    expect(daemon.spool.pending(STUB_INCIDENT_ID)).toHaveLength(6);
  });

  it('publishes every queued item exactly once when connectivity returns', async () => {
    await goOffline();
    await produceWork();

    // Restore: a NEW listener on the same port would be ideal but the port is
    // gone with the old server, so the daemon is re-pointed at a fresh stub —
    // which is what a laptop reconnecting to the same service looks like from
    // the client's side.
    const restored = await startStubControlPlane();
    try {
      const fake = fakeSocketFactory();
      await daemon.joinRoom({
        apiBase: restored.url,
        slug: 'stub-org',
        incidentId: STUB_INCIDENT_ID,
        accessToken: 'stub-edge-session-token',
      });
      fake.sockets[0]?.connect();
      await daemon.drainSpool();

      expect(restored.contributions).toHaveLength(6);
      const keys = restored.contributions.map((c) => c.idempotencyKey);
      expect(new Set(keys).size).toBe(6);
      expect(restored.contributions.filter((c) => c.kind === 'capture')).toHaveLength(5);
      expect(restored.contributions.filter((c) => c.kind === 'finding')).toHaveLength(1);
      // Every entry is resolved, and the file has been compacted back down.
      expect(daemon.spool.pending(STUB_INCIDENT_ID)).toHaveLength(0);
    } finally {
      await restored.stop();
    }
  });

  it('is exactly-once even when the SAME entry is published twice — the server dedupes on the client key', async () => {
    await goOffline();
    await produceWork();

    const restored = await startStubControlPlane();
    try {
      await daemon.joinRoom({
        apiBase: restored.url,
        slug: 'stub-org',
        incidentId: STUB_INCIDENT_ID,
        accessToken: 'stub-edge-session-token',
      });
      await daemon.drainSpool();
      expect(restored.contributions).toHaveLength(6);

      // ⚠️ NOW REPUBLISH THE SAME BODIES DELIBERATELY. This is the at-least-once
      // half made visible: a crash between the POST and the ack, or a
      // `publishing` entry recovered after a restart, produces exactly this.
      const attemptsBefore = restored.contributionAttempts.length;
      for (const contribution of [...restored.contributions]) {
        await daemon.activeRoom!.client.contribute('stub-org', STUB_INCIDENT_ID, contribution.body);
      }

      // The requests genuinely went out...
      expect(restored.contributionAttempts.length).toBe(attemptsBefore + 6);
      // ...and NOTHING new landed. The key is what makes the second delivery a
      // no-op instead of a second timeline entry.
      expect(restored.contributions).toHaveLength(6);
    } finally {
      await restored.stop();
    }
  });

  it('recovers an entry left mid-publish by a crashed process rather than losing or duplicating it', async () => {
    await goOffline();
    await produceWork();

    // Simulate the crash: an entry claimed (state `publishing`) with no ack,
    // exactly what a process killed between the POST and the response leaves.
    const stranded = daemon.spool.pending(STUB_INCIDENT_ID)[0]!;
    daemon.spool.claim(STUB_INCIDENT_ID, stranded.id);
    expect(daemon.spool.recover(STUB_INCIDENT_ID).map((e) => e.id)).toEqual([stranded.id]);

    const restored = await startStubControlPlane();
    try {
      await daemon.joinRoom({
        apiBase: restored.url,
        slug: 'stub-org',
        incidentId: STUB_INCIDENT_ID,
        accessToken: 'stub-edge-session-token',
      });
      await daemon.drainSpool();

      // Republished under its ORIGINAL key, so it lands once whether or not the
      // pre-crash attempt had already reached the server.
      expect(restored.contributions).toHaveLength(6);
      expect(
        restored.contributions.some((c) => c.idempotencyKey === stranded.idempotencyKey),
      ).toBe(true);
      expect(daemon.spool.recover(STUB_INCIDENT_ID)).toHaveLength(0);
    } finally {
      await restored.stop();
    }
  });

  it('publishes under the SERVER-issued agent instance id, never one the client invented', async () => {
    await goOffline();
    await produceWork();

    const restored = await startStubControlPlane();
    try {
      await daemon.joinRoom({
        apiBase: restored.url,
        slug: 'stub-org',
        incidentId: STUB_INCIDENT_ID,
        accessToken: 'stub-edge-session-token',
      });
      await daemon.drainSpool();

      // `EdgeService.grant()` checks the instance id against a real
      // `edge.participant.joined` for this incident — it is "the server-side
      // proof that an AGENT, not the human whose session token it holds, is the
      // one acting". A daemon that minted its own would be refused.
      for (const contribution of restored.contributions) {
        expect(contribution.agentInstanceId).toBe('0199a0f0-0000-7000-8000-0000000000cc');
      }
      // The registration happened against the control plane that was up at the
      // time — and is NOT repeated once held, which is the point of caching it.
      expect(stub.requests.some((r) => r.includes('/edge/join'))).toBe(true);
      expect(restored.requests.some((r) => r.includes('/edge/join'))).toBe(false);
    } finally {
      await restored.stop();
    }
  });
});
