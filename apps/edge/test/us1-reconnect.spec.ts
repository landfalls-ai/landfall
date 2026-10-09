// us1-reconnect.spec.ts — US1 AS3 / FR-003 (Landfall Edge T043).
//
// *"Given an investigator whose connection to the control plane drops, when
// connectivity returns, then their view reconciles to current state with no
// missing and no duplicated entries."*
//
// ⚠️ T043 IS EXPLICIT: **DO NOT TEST WITH A GRACEFUL DISCONNECT.** A test that
// stops the writer, drops the socket, restores it and then resumes is testing
// the easy case, and the easy case has never been the one that breaks. The hard
// case is a drop MID-STREAM WITH WRITES STILL LANDING — because that is when the
// two failure modes appear:
//
//   • A GAP: entries that landed during the outage are never asked for, because
//     the client resubscribed instead of resyncing, or resynced from the wrong
//     cursor.
//   • A DUPLICATE: the resync replay overlaps events the client already had, and
//     a mirror that appends rather than upserting shows the same finding twice
//     to somebody reading a timeline under time pressure.
//
// So this posts 20 entries in a loop, kills the connection mid-loop, keeps
// posting into the outage, restores, and asserts EXACTLY 20 entries, once each,
// in `seq` order. Not "at least 20", not "roughly in order" — the requirement is
// an exact set and an exact ordering, and anything weaker passes for a mirror
// that is quietly wrong.
//
// ⚠️ AND THE #1030 CASE IS TESTED AS A DISCONNECT. The gateway can reject a
// subscribe with an `error` payload while the SOCKET STAYS UP. In the web app
// that went unheard for months: `connect` had already flipped the room to
// "live", so it looked connected while zero events arrived and no fallback poll
// engaged. Here it must degrade exactly like a drop.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import type { Aged, StatusResult } from '../src/daemon/ipc/protocol';
import type { TimelineRow } from '../src/daemon/ipc/read-verbs';
import { fakeSocketFactory, type FakeSocket } from './support/fake-socket';
import {
  STUB_JOIN_CODE,
  startStubControlPlane,
  type StubControlPlane,
} from './support/stub-control-plane';

const TOTAL_ENTRIES = 20;
/** Where the connection dies. Deliberately mid-loop rather than at a boundary:
 * a disconnect between two batches is a different, easier event than one in the
 * middle of a burst. */
const KILL_AT = 7;
/** How long the outage lasts, in entries. Entries keep landing on the control
 * plane throughout, which is the half a graceful test omits. */
const OUTAGE_LENGTH = 6;

describe('US1: reconciling after a hostile disconnect (FR-003, AS3)', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let sockets: FakeSocket[];

  beforeEach(async () => {
    dir = mkdtempSync('/tmp/edge-us1-reconnect-');
    stub = await startStubControlPlane();
    const fake = fakeSocketFactory();
    sockets = fake.sockets;
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 't.sock'),
      lockPath: join(dir, 'run', 't.pid'),
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fake.factory,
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

  /** Append on the control plane, and push it to the client only while the
   * client is actually connected — which is exactly what a real gateway does. */
  const produce = (index: number, connected: boolean, socket: FakeSocket): void => {
    const event = stub.append({
      type: 'edge.finding',
      payload: { summary: `finding ${index}` },
    });
    if (connected) socket.push({ ...event, incidentId: undefined });
  };

  it('reconciles to exactly 20 entries, once each, in seq order — through a mid-load drop', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const socket = sockets[0]!;
    socket.connect();

    let connected = true;
    for (let i = 0; i < TOTAL_ENTRIES; i++) {
      if (i === KILL_AT) {
        // The connection dies WHILE writes are in flight. Nothing pauses.
        socket.drop();
        connected = false;
      }
      if (i === KILL_AT + OUTAGE_LENGTH) {
        // Back up. `connect` resyncs from `lastSeq` and the connect-time
        // catch-up reads the raw window; both are idempotent, which is the
        // point — the overlap between them is where a duplicate would appear.
        socket.connect();
        await flush();
        connected = true;
      }
      produce(i, connected, socket);
    }

    // ⚠️ NO EXPLICIT RECONCILE HERE, DELIBERATELY. An earlier draft called
    // `reconciler.catchUp()` at this point and the test passed — but it would
    // have passed with the connect-time catch-up deleted, which is the one
    // behaviour under test. All this waits for is the asynchronous catch-up the
    // RECONNECT already started. It WAITS, it does not trigger: a fixed 10 ms
    // was enough on a laptop and once too short on a loaded CI runner
    // (2026-09-21, PR #2260, 19 of 20 rows), so the wait is until the mirror
    // holds the full count or two seconds pass; the assertions below stay exact
    // either way.
    const timeline = await settle(
      () => call<Aged<TimelineRow[]>>('timeline', { sinceSeq: -1 }),
      (t) => t.value.length >= TOTAL_ENTRIES,
    );
    const seqs = timeline.value.map((e) => e.seq);

    // EXACT, on all three axes.
    expect(seqs).toHaveLength(TOTAL_ENTRIES);
    expect(new Set(seqs).size).toBe(TOTAL_ENTRIES);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(seqs).toEqual(Array.from({ length: TOTAL_ENTRIES }, (_, i) => i));

    // And the CONTENT survived, not just the count: a mirror that stored twenty
    // rows with the wrong payloads would pass every assertion above.
    expect(
      timeline.value.map((e) => (e.payload as { summary: string }).summary),
    ).toEqual(Array.from({ length: TOTAL_ENTRIES }, (_, i) => `finding ${i}`));
  });

  it('resyncs from lastSeq on reconnect rather than resubscribing from nothing', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const socket = sockets[0]!;
    socket.connect();
    const first = stub.append({ type: 'edge.finding', payload: { summary: 'a' } });
    socket.push(first);
    socket.drop();
    socket.connect();

    // The FIRST connect has no position and subscribes; the SECOND has one and
    // resyncs. Getting this backwards is how a client silently skips everything
    // that happened while it was away — the gateway rejoins the room before
    // replaying precisely so a `resync` loses nothing.
    expect(socket.sentOf('incident.subscribe')).toHaveLength(1);
    const resyncs = socket.sentOf('resync') as Array<{ sinceSeq: number }>;
    expect(resyncs).toHaveLength(1);
    expect(resyncs[0]!.sinceSeq).toBe(first.seq);
  });

  it('applies a replayed event once — the replay/live overlap is where a duplicate lives', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const socket = sockets[0]!;
    socket.connect();
    const event = stub.append({ type: 'edge.finding', payload: { summary: 'only once' } });

    socket.push(event); // live
    socket.push(event); // the same event again, from a resync replay

    const timeline = await call<Aged<TimelineRow[]>>('timeline', { sinceSeq: -1 });
    expect(timeline.value.filter((e) => e.seq === event.seq)).toHaveLength(1);
  });

  it('treats a rejected subscribe as a disconnect, not as a live connection (#1030)', async () => {
    await call('join', { code: STUB_JOIN_CODE });
    const socket = sockets[0]!;
    socket.connect();
    expect((await call<StatusResult>('status')).controlPlane.connected).toBe(true);

    // ⚠️ The transport stays up. Only the ROOM was refused. A client that kept
    // reporting "connected" here would freeze with a green light on, which is
    // exactly what happened in the web app until #1030.
    socket.rejectSubscribe('Unknown workspace');

    const status = await call<StatusResult>('status');
    expect(status.controlPlane.connected).toBe(false);
    expect(status.controlPlane.reason).toContain('subscribe rejected');
    // And the read still works, marked stale — never an error, never empty.
    const frame = await call<Aged<unknown>>('frame');
    expect(frame.value).not.toBeNull();
    expect(frame.stale).toBe(true);
  });
});

/** Let the microtask queue drain, so an `await`-chain started by an event
 * handler completes before the next assertion. */
async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

/** Poll `read` until `done` holds or two seconds pass; returns the last read.
 * Waiting on the OBSERVED state, not on a guessed duration, is what keeps an
 * asynchronous-catch-up test both honest and stable. */
async function settle<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 2000;
  let last = await read();
  while (!done(last) && Date.now() < deadline) {
    await flush();
    last = await read();
  }
  return last;
}
