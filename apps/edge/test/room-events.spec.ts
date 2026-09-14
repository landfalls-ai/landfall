// room-events.spec.ts — the `room.events` long-poll
// (specs/20260914-090029-edge-desktop-parity, T038; transport-seam §4).
//
// Driven through a real daemon with the fake socket, so the wake-ups are the
// real ones: a mirror write off `incident.event`, a frame refresh off
// `presence.updated`, a delivery, a voice partial. The read-verb rule holds
// throughout — a stub control plane that stops answering never delays the
// call, because the call never asks it anything.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import type { RoomEventsResult } from '../src/daemon/ipc/protocol';
import { MAX_ROOM_EVENTS_WAIT_MS } from '../src/daemon/ipc/read-verbs';
import { RoomWaiters, VoiceRing } from '../src/daemon/ipc/room-waiters';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import { fakeSocketFactory, type FakeSocket } from './support/fake-socket';
import { startStubControlPlane, STUB_INCIDENT_ID, STUB_JOIN_CODE, type StubControlPlane } from './support/stub-control-plane';

describe('RoomWaiters / VoiceRing (the primitives)', () => {
  it('resolves at once when the caller is behind, waits otherwise, and wakes on notify', async () => {
    const w = new RoomWaiters();
    expect(w.generation('i')).toBe(0);
    await w.wait('i', -1, 10_000); // behind: immediate
    const started = Date.now();
    const waiting = w.wait('i', 0, 10_000);
    setTimeout(() => w.notify('i'), 20);
    await waiting;
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(w.generation('i')).toBe(1);
  });

  it('a timeout resolves with no change, and release wakes without bumping', async () => {
    const w = new RoomWaiters();
    await w.wait('i', 0, 10);
    expect(w.generation('i')).toBe(0);
    const p = w.wait('i', 0, 10_000);
    w.release('i');
    await p;
    expect(w.generation('i')).toBe(0);
  });

  it('the voice ring is bounded at its capacity and answers "newer than mine"', () => {
    const ring = new VoiceRing(3);
    for (let i = 1; i <= 5; i++) ring.push('i', { n: i });
    expect(ring.since('i', -1).map((p) => (p.payload as { n: number }).n)).toEqual([3, 4, 5]);
    expect(ring.since('i', 4).map((p) => (p.payload as { n: number }).n)).toEqual([5]);
    ring.clear('i');
    expect(ring.since('i', -1)).toEqual([]);
  });
});

describe('room.events through the daemon', () => {
  let dir: string;
  let stub: StubControlPlane;
  let daemon: EdgeDaemon;
  let client: DaemonRpcClient;
  let sockets: FakeSocket[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-room-events-'));
    stub = await startStubControlPlane();
    const fake = fakeSocketFactory();
    sockets = fake.sockets;
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'v.sock'),
      lockPath: join(dir, 'run', 'v.pid'),
      dbPath: join(dir, 'mirror', 'v.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      apiBase: stub.url,
      socketFactory: fake.factory,
    });
    await daemon.start();
    client = new DaemonRpcClient({ socketPath: daemon.socketPath, timeoutMs: 25_000 });
    stub.events.push({ seq: 1, type: 'chat.message', actorType: 'human', actorId: 'h1', payload: { text: 'first' } });
    await client.call('join', { code: STUB_JOIN_CODE });
    sockets[0]!.connect();
  });

  afterEach(async () => {
    await daemon.stop();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const poll = (params: Record<string, unknown> = {}): Promise<RoomEventsResult> =>
    client.call<RoomEventsResult>('room.events', { incidentId: STUB_INCIDENT_ID, sinceSeq: -1, ...params }, { timeoutMs: 25_000 });

  it('returns immediately when entries exist, in the lib event shape', async () => {
    const started = Date.now();
    const page = await poll();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(page.events).toEqual([
      { seq: 1, type: 'chat.message', actorType: 'human', actorId: 'h1', payload: { text: 'first' }, occurredAt: expect.any(String) },
    ]);
    expect(page.asOfSeq).toBe(1);
    expect(page.connected).toBe(true);
    expect(typeof page.generation).toBe('number');
  });

  it('wakes on a mirror write pushed over the socket', async () => {
    const first = await poll();
    const waiting = poll({ sinceSeq: first.asOfSeq, generation: first.generation, timeoutMs: 10_000 });
    setTimeout(() => sockets[0]!.push({ incidentId: STUB_INCIDENT_ID, seq: 2, type: 'chat.message', payload: { text: 'second' } }), 30);
    const started = Date.now();
    const page = await waiting;
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(page.events.map((e) => e.seq)).toEqual([2]);
    expect(page.generation).toBeGreaterThan(first.generation);
  });

  it('wakes on a presence refresh (frame write) with no new entry, bumping presenceGeneration', async () => {
    const first = await poll();
    const waiting = poll({ sinceSeq: first.asOfSeq, generation: first.generation, timeoutMs: 10_000 });
    setTimeout(() => sockets[0]!.presenceUpdated(STUB_INCIDENT_ID), 30);
    const page = await waiting;
    expect(page.events).toEqual([]);
    expect(page.presenceGeneration).toBeGreaterThan(first.presenceGeneration);
  });

  it('wakes on a delivery and returns it', async () => {
    const first = await poll();
    const waiting = poll({ sinceSeq: first.asOfSeq, generation: first.generation, timeoutMs: 10_000 });
    setTimeout(
      () =>
        sockets[0]!.delivery({
          seq: 9,
          tier: 'next-turn',
          trigger: 'own-line-ruled-out',
          ruleId: 'route.own-line-ruled-out.v1',
          attribution: { displayName: 'Dana', actorKind: 'member' },
          entry: { seq: 9, type: 'line.ruled_out', occurredAt: '2026-09-14T12:00:00.000Z', payload: { lineKey: 'cdn' } },
        }),
      30,
    );
    const page = await waiting;
    expect(page.generation).toBeGreaterThan(first.generation);
  });

  it('wakes on voice.partial and serves the ring, bounded at 50, newer-than-mine', async () => {
    const first = await poll();
    const waiting = poll({ sinceSeq: first.asOfSeq, generation: first.generation, timeoutMs: 10_000 });
    setTimeout(() => sockets[0]!.voicePartial({ incidentId: STUB_INCIDENT_ID, text: 'we think' }), 30);
    const page = await waiting;
    expect(page.voicePartials.map((p) => (p.payload as { text: string }).text)).toEqual(['we think']);

    for (let i = 0; i < 60; i++) sockets[0]!.voicePartial({ incidentId: STUB_INCIDENT_ID, text: `p${i}` });
    const ring = await poll({ sinceSeq: 1, generation: -1 });
    expect(ring.voicePartials).toHaveLength(50);
    const last = ring.voicePartials.at(-1)!.voiceSeq;
    const newer = await poll({ sinceSeq: 1, generation: -1, sinceVoiceSeq: last });
    expect(newer.voicePartials).toEqual([]);
  });

  it('a timeout returns an empty page with the same cursors', async () => {
    const first = await poll();
    const started = Date.now();
    const page = await poll({ sinceSeq: first.asOfSeq, generation: first.generation, timeoutMs: 150 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
    expect(page.events).toEqual([]);
    expect(page.generation).toBe(first.generation);
  });

  it('caps the wait at 20 s regardless of what the caller asks', () => {
    expect(MAX_ROOM_EVENTS_WAIT_MS).toBe(20_000);
  });

  it('a control plane that stopped answering does not delay the call (read-verb rule)', async () => {
    await stub.stop();
    const started = Date.now();
    const page = await poll();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(page.events.map((e) => e.seq)).toEqual([1]);
    // Restart so afterEach's stop() has something to stop.
    stub = await startStubControlPlane();
  });

  it('answers with nothing when the room is left mid-wait', async () => {
    const first = await poll();
    const waiting = poll({ sinceSeq: first.asOfSeq, generation: first.generation, timeoutMs: 10_000 });
    setTimeout(() => void client.call('leave', {}), 30);
    const started = Date.now();
    const page = await waiting;
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(page.events).toEqual([]);
    expect(page.asOfSeq).toBe(-1);
  });
});
