// T073/T074 — realtime propagation across instances (US8). Boots TWO app
// replicas sharing one Postgres + Redis. A socket.io client connects to
// replica B; an event appended via replica A's HTTP API must reach the B-side
// client through the Redis Socket.IO adapter within the < 2 s budget (SC-012,
// FR-034). Reconnect `resync` then replays a missed event by seq with no loss
// (FR-035).

import request from 'supertest';
import type { Server } from 'node:http';
import { io, type Socket } from 'socket.io-client';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';

/** Resolve with the first payload of `event`, or reject after `timeoutMs`. */
function waitForEvent<T = unknown>(
  socket: Socket,
  event: string,
  timeoutMs: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for "${event}" after ${timeoutMs}ms`));
    }, timeoutMs);
    function onEvent(payload: T): void {
      clearTimeout(timer);
      socket.off(event, onEvent);
      resolve(payload);
    }
    socket.once(event, onEvent);
  });
}

/** Connect a socket.io client to replica B's `/realtime` namespace + await connect. */
async function connectClient(
  urlB: string,
  token: string,
  slug: string,
): Promise<Socket> {
  const socket = io(`${urlB}/realtime`, {
    auth: { token, slug },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('WS connect timed out')),
      10_000,
    );
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return socket;
}

interface IncidentEventMsg {
  incidentId: string;
  seq: number;
  type: string;
}

describe('realtime (US8) cross-instance integration', () => {
  let stack: RealtimeStack;
  let serverA: Server;
  let ownerToken: string;
  let incidentId: string;
  const slug = 'realtime-org';

  beforeAll(async () => {
    stack = await startRealtimeStack();
    serverA = stack.appA.getHttpServer();

    ownerToken = await onboardUser(stack.appA, 'realtime-owner@example.com');

    await request(serverA)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Realtime Org', slug })
      .expect(201);

    const created = await request(serverA)
      .post(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    incidentId = created.body.id as string;
    expect(incidentId).toBeDefined();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const append = (event: {
    type: string;
    expectedSeq: number;
    payload: Record<string, unknown>;
  }) =>
    request(serverA)
      .post(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(event);

  /** The next free seq, read from the timeline head on replica A. Feature
   * 20260904-095747 (FR-021): the create in beforeAll already committed
   * `incident.opened` at seq 0 in the same transaction as the row, so the
   * first live append below lands at 1, never 0. Read, not assumed. */
  const nextSeq = async (): Promise<number> => {
    const tl = (
      await request(serverA)
        .get(`/o/${slug}/incidents/${incidentId}/events`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200)
    ).body as Array<{ seq?: number }>;
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
  };
  /** Seq of the event the first test appends live; the resync test replays
   * from it (the last seq that client had seen). */
  let liveSeq: number;

  it('delivers an event appended on A to a subscriber on B within 2s (T073, SC-012)', async () => {
    const socket = await connectClient(stack.urlB, ownerToken, slug);
    try {
      const snapshotP = waitForEvent(socket, 'incident.snapshot', 5_000);
      socket.emit('incident.subscribe', { incidentId });
      const snapshot = (await snapshotP) as { incidentId: string };
      expect(snapshot.incidentId).toBe(incidentId);

      // Now go live: append on replica A, expect it on the B-side client.
      liveSeq = await nextSeq();
      expect(liveSeq).toBe(1); // seq 0 is the server's declaration (FR-021)
      const eventP = waitForEvent<IncidentEventMsg>(
        socket,
        'incident.event',
        2_000,
      );
      const started = Date.now();
      await append({
        type: 'incident.opened',
        expectedSeq: liveSeq,
        payload: { title: 'DB latency spike', severity: 'sev2' },
      }).expect(201);

      const event = await eventP;
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(event.incidentId).toBe(incidentId);
      expect(event.seq).toBe(liveSeq);
      expect(event.type).toBe('incident.opened');
    } finally {
      socket.disconnect();
    }
  }, 30_000);

  it('replays events missed while disconnected on resync (T074, FR-035)', async () => {
    // Append the next seq while NO client is connected — this is the "missed" event.
    const missedSeq = await nextSeq();
    expect(missedSeq).toBe(liveSeq + 1);
    await append({
      type: 'severity.changed',
      expectedSeq: missedSeq,
      payload: { severity: 'sev1' },
    }).expect(201);

    // Reconnect and resync from the last seq the client had seen (liveSeq).
    const socket = await connectClient(stack.urlB, ownerToken, slug);
    try {
      const missedP = waitForEvent<IncidentEventMsg>(
        socket,
        'incident.event',
        5_000,
      );
      socket.emit('resync', { incidentId, sinceSeq: liveSeq });

      const missed = await missedP;
      expect(missed.seq).toBe(missedSeq);
      expect(missed.type).toBe('severity.changed');

      // Still live after resync: a fresh append (the next seq) arrives too.
      const liveP = waitForEvent<IncidentEventMsg>(
        socket,
        'incident.event',
        2_000,
      );
      const freshSeq = await nextSeq();
      expect(freshSeq).toBe(missedSeq + 1);
      await append({
        type: 'status.changed',
        expectedSeq: freshSeq,
        payload: { status: 'mitigated' },
      }).expect(201);
      const live = await liveP;
      expect(live.seq).toBe(freshSeq);
    } finally {
      socket.disconnect();
    }
  }, 30_000);

  it('refuses a WS connection without a valid session token', async () => {
    const socket = io(`${stack.urlB}/realtime`, {
      auth: { token: 'not-a-valid-token', slug },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    try {
      // The server emits `error` then disconnects; assert we get one of them.
      const outcome = await new Promise<string>((resolve) => {
        socket.once('error', () => resolve('error'));
        socket.once('disconnect', () => resolve('disconnect'));
        setTimeout(() => resolve('none'), 5_000);
      });
      expect(['error', 'disconnect']).toContain(outcome);
    } finally {
      socket.disconnect();
    }
  }, 30_000);
});
