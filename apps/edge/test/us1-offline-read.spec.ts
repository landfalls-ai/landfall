// us1-offline-read.spec.ts — US1 AS4 / FR-004 / SC-011 (Landfall Edge T044).
//
// *"Given an investigator with no connectivity, when they open their incident
// view, then they see the last known state clearly marked as stale, rather than
// an error or an empty view."*
//
// ⚠️ THE REQUIREMENT NAMES THREE FAILURES BY NAME, AND ALL THREE ARE ASSERTED
// AGAINST. "Not an error" and "not an empty view" are the two a reasonable
// implementation gets wrong in opposite directions — one throws, the other
// returns `[]` — and both are worse than the correct answer for the same reason:
// during an incident, an investigator reading an empty war room concludes
// nothing has happened, and one reading an error concludes Landfall is the
// problem. The third, "not a spinner", is structural rather than assertable
// here: `read-verbs.ts` cannot await a network call, so there is nothing for the
// panel to spin on.
//
// ⚠️ THE CONTROL PLANE IS ACTUALLY STOPPED. `stub.stop()` closes a real
// listening socket, so the daemon's next read gets a real `ECONNREFUSED` through
// the real `fetch` path. A mocked rejection would prove the client handles a
// rejected promise; this proves it handles a machine that lost the network.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { describeAge } from '../src/daemon/mirror/freshness';
import type { Aged, StatusResult } from '../src/daemon/ipc/protocol';
import type { TimelineRow } from '../src/daemon/ipc/read-verbs';
import { fakeSocketFactory, type FakeSocket } from './support/fake-socket';
import {
  STUB_JOIN_CODE,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

describe('US1: reading while the control plane is unreachable (FR-004, AS4)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let sockets: FakeSocket[];
  let stopped = false;
  /** ONE key store across the restart below. In production the key lives in the
   * macOS Keychain and outlives the process; a fresh `InMemoryMirrorKeyStore`
   * per daemon would mint a new key and make every existing row undecryptable —
   * which would be a test failing on its own fixture rather than on the
   * durability property it is checking. */
  let keyStore: InMemoryMirrorKeyStore;

  beforeEach(async () => {
    dir = mkdtempSync('/tmp/edge-us1-offline-');
    stopped = false;
    stub = await startStubControlPlane();
    stub.append({ type: 'incident.opened', payload: { title: 'CloudFront 5xx' } });
    stub.append({ type: 'edge.finding', payload: { summary: 'origin rolled back at 14:02' } });
    stub.brief.disproved.push({
      seq: 1,
      statement: 'It is not a WAF rule change',
      by: 'Rae',
      basis: 'disproved',
    });

    keyStore = new InMemoryMirrorKeyStore();
    const fake = fakeSocketFactory();
    sockets = fake.sockets;
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 't.sock'),
      lockPath: join(dir, 'run', 't.pid'),
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore,
      apiBase: stub.url,
      socketFactory: fake.factory,
    });
    await daemon.start();
  });

  afterEach(async () => {
    await daemon.stop();
    if (!stopped) await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async <T>(verb: string, params: Record<string, unknown> = {}): Promise<T> => {
    const handlers = (
      daemon as unknown as { verbs(): Record<string, (p: Record<string, unknown>) => unknown> }
    ).verbs();
    return (await handlers[verb]!(params)) as T;
  };

  /** Join while the network works, then take the network away. That order is
   * the scenario: an investigator who was in the room and then got on a plane. */
  const goOffline = async (): Promise<void> => {
    await call('join', { code: STUB_JOIN_CODE });
    sockets[0]!.connect();
    sockets[0]!.drop();
    await stub.stop();
    stopped = true;
  };

  it('serves the last known frame, marked stale with its age — not an error, not empty', async () => {
    await goOffline();

    const frame = await call<Aged<Record<string, unknown> | null>>('frame');

    // Not an error: the call resolved.
    // Not empty: there is real content in it.
    expect(frame.value).not.toBeNull();
    expect((frame.value as { incident: { title: string } }).incident.title).toBe('CloudFront 5xx');
    // Marked stale, with an age a human can read.
    expect(frame.stale).toBe(true);
    expect(Number.isFinite(frame.freshnessMs)).toBe(true);
    expect(describeAge(frame.freshnessMs)).toMatch(/just now|s ago|m ago/);
  });

  it('serves the last known timeline too, with the same staleness marking', async () => {
    await goOffline();

    const timeline = await call<Aged<TimelineRow[]>>('timeline', { sinceSeq: -1 });
    expect(timeline.value).toHaveLength(2);
    expect(timeline.stale).toBe(true);
    expect(timeline.asOfSeq).toBe(1);
  });

  it('reports the control plane as disconnected on `status`', async () => {
    await goOffline();
    const status = await call<StatusResult>('status');
    expect(status.controlPlane.connected).toBe(false);
    // The mirror's own position and age are on `status` too, so a panel that
    // renders the header before the frame arrives still has an honest badge.
    expect(status.mirror.asOfSeq).toBe(1);
    expect(Number.isFinite(status.mirror.freshnessMs)).toBe(true);
  });

  it('reports a NEVER-synced mirror as infinitely old rather than as fresh', async () => {
    // ⚠️ THE DANGEROUS DEFAULT. A daemon that has never reached the control
    // plane has no age to report, and every tempting answer — `0`, `-1`, the
    // process start time — reads as "current" somewhere downstream. Infinity is
    // the only value that cannot be mistaken for fresh.
    const status = await call<StatusResult>('status');
    expect(status.mirror.freshnessMs).toBe(Number.POSITIVE_INFINITY);
    expect(status.mirror.asOfSeq).toBe(-1);
    expect(describeAge(status.mirror.freshnessMs)).toBe('never synced');
  });

  it('says WHY it is disconnected, not merely that it is', async () => {
    await goOffline();
    // Trigger one disconnected poll, which is what a real daemon does every few
    // seconds while offline.
    await daemon.activeRoom!.live.pollOnce();
    const status = await call<StatusResult>('status');
    expect(status.controlPlane.connected).toBe(false);
    // A panel that can only say "disconnected" cannot tell a laptop on a plane
    // from a session that expired an hour ago, and those need different actions
    // from the person reading it.
    expect(status.controlPlane.reason).toBe('control plane unreachable');
  });

  it('keeps serving reads after the daemon restarts offline — the mirror is durable', async () => {
    await goOffline();
    await daemon.stop();

    // A new daemon on the SAME database, with the control plane still gone.
    // This is the laptop that was closed on a plane and reopened on the same
    // plane, and it is the case a purely in-memory mirror silently fails.
    const fake = fakeSocketFactory();
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 't2.sock'),
      lockPath: join(dir, 'run', 't2.pid'),
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore,
      apiBase: stub.url,
      socketFactory: fake.factory,
    });
    await daemon.start();
    // Re-attach without a network: `joinRoom`'s hydrate fails, and FR-004 says
    // that is not an error — it is last known state, marked stale.
    await daemon.joinRoom({
      apiBase: stub.url,
      slug: 'stub-org',
      incidentId: '0199a0f0-0000-7000-8000-0000000000aa',
      accessToken: 'stale-but-present',
    });

    const timeline = await call<Aged<TimelineRow[]>>('timeline', { sinceSeq: -1 });
    expect(timeline.value).toHaveLength(2);
    expect(timeline.stale).toBe(true);
  });
});
