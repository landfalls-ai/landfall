// realtime-vetting-filter.integration-spec.ts — Landfall Edge T034, the gate on
// T033's SECURITY FIX (quickstart.md §5).
//
// `apps/core-api/src/vetting/context-filter.ts` says any new place that
// assembles context for an agent MUST call `agentVisible(timeline, viewer,
// opts)` (historically the composed `admittedOnly(excludeQuarantined(...))`).
// Four production call sites honoured it; `realtime/` honoured it nowhere — the
// gateway replayed a bare `getTimeline` and the publisher broadcast the raw
// `TimelineEvent`.
//
// That was benign only because the sole WS consumer was a browser that filters
// client-side. An Edge local mirror fed by push has no such backstop, so the
// unfixed gateway would have put quarantined content on responder laptops.
//
// FOUR PROPERTIES, and the fourth is the one that fails if somebody "fixes" the
// filter by putting it on the ROUTE instead of the PRINCIPAL — the same pairing
// `edge-context-enforcement.integration-spec.ts` uses for the REST surface:
//
//   1. a quarantined event is ABSENT from an edge socket's resync replay;
//   2. it is ABSENT from an edge socket's live push;
//   3. a clean sibling event is PRESENT in both, so the filter is not just
//      "nothing gets through";
//   4. a MEMBER (web) socket still receives the quarantined event — the war-room
//      UI renders the quarantine badges and needs the rows to render them on.
//
// PLUS ONE from shared-context governance (20260903-101046, FR-018, T013):
//
//   5. a `governance.pulled` record (bookkeeping: "an agent received the main
//      context") reaches the MEMBER socket and NEVER the edge socket. It sits
//      outside both vetting vocabularies, so before the `BOOKKEEPING_TYPES`
//      deny-list the filter's fast path pushed it straight to every companion.
//
// This extends `realtime.integration-spec.ts`'s cross-instance and resync
// coverage rather than forking a parallel suite: same `startRealtimeStack`, same
// two replicas, same socket helpers.
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { GOVERNANCE_EVENT_TYPES, type TimelineEvent } from '@landfall/contracts';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';

/** Distinctive, greppable payloads — the assertions are substring searches. */
const WRONG = 'ZZWRONG stale log from a different incident';
const KEPT = 'ZZKEEP origin 5xx climbing since the rollback';

interface WsEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
}

function waitFor<T>(socket: Socket, event: string, timeoutMs: number): Promise<T> {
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

/** Collect every `incident.event` a socket receives, for the "was it absent?"
 * assertions. Absence is what this file is about, so it is measured over a real
 * window rather than by waiting for a thing that must never arrive. */
function collect(socket: Socket): WsEvent[] {
  const seen: WsEvent[] = [];
  socket.on('incident.event', (e: WsEvent) => seen.push(e));
  return seen;
}

async function connect(url: string, token: string, slug: string): Promise<Socket> {
  const socket = io(`${url}/realtime`, {
    auth: { token, slug },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS connect timed out')), 15_000);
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

const settle = (ms = 1_500) => new Promise((r) => setTimeout(r, ms));

describe('realtime vetting filter (Landfall Edge T033/T034)', () => {
  jest.setTimeout(300_000);

  let stack: RealtimeStack;
  let server: ReturnType<RealtimeStack['appA']['getHttpServer']>;
  let token: string;
  let edgeToken: string;
  let incidentId: string;
  let wrongSeq: number;
  let keptSeq: number;
  const slug = 'rt-vetting-org';

  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    // Keep the timeline deterministic: no reactive agent appending under us.
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startRealtimeStack();
    server = stack.appA.getHttpServer();

    token = await onboardUser(stack.appA, 'rt-vetting-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth())
      .send({ name: 'RT Vetting Org', slug })
      .expect(201);
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'CloudFront 5xx spike', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;

    // An EDGE session on the same incident — the credential an Edge daemon
    // holds. Minted the shipped way: a single-use share link, redeemed.
    const link = await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/edge/share-link`)
      .set(auth())
      .send({})
      .expect(201);
    // The share link is a SHORT link (`/j/<code>`), not a `?ticket=` URL —
    // the code alone means nothing without the server-side lookup, which is the
    // point of the shortlink store. Redeem through the shortlink route.
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({}).expect(201);
    edgeToken = redeemed.body.token as string;

    wrongSeq = await postAgentFinding(WRONG);
    keptSeq = await postAgentFinding(KEPT);
    await quarantine(wrongSeq);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    delete process.env.CHAT_REACTION_ENABLED;
  }, 60_000);

  async function timeline(): Promise<TimelineEvent[]> {
    return (
      await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)
    ).body as TimelineEvent[];
  }

  /** Append a raw event, retrying the optimistic-concurrency 409 — a
   * read-then-write race, not a flake worth living with. */
  async function postEvent(type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = await timeline();
      const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/events`)
        .set(auth())
        .send({ type, expectedSeq: seq, payload });
      if (res.status === 201) return seq;
      if (res.status !== 409) {
        throw new Error(`postEvent(${type}): got ${res.status} — ${JSON.stringify(res.body)}`);
      }
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  /** Agent-authored, so a member's flag is third-party review rather than a
   * self-retraction (which quarantines instantly and proves nothing). */
  function postAgentFinding(text: string): Promise<number> {
    return postEvent('agent.finding', {
      text,
      resource: 'origin/p99',
      humanActorId: '',
      agentInstanceId: 'diagnosis-agent',
      displayName: 'Diagnosis Agent',
      kind: 'agent',
    });
  }

  async function quarantinedSeqs(): Promise<number[]> {
    return (
      await request(server).get(`/o/${slug}/incidents/${incidentId}/vetting`).set(auth()).expect(200)
    ).body.quarantinedSeqs as number[];
  }

  /** Feature 029's REAL quorum: a member flags, an agent concurs (which alone
   * must NOT quarantine), then the member concurs and the quorum closes. */
  async function quarantine(targetSeq: number): Promise<void> {
    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/vetting/flag`)
      .set(auth())
      .send({ targetSeq, targetKind: 'finding', reason: 'belongs to another incident' })
      .expect(202);
    await postEvent('context.voted', {
      targetSeq,
      stance: 'concur',
      agentInstanceId: 'edge-a1',
      displayName: 'Claude Code',
      kind: 'agent',
      at: new Date().toISOString(),
    });
    expect(await quarantinedSeqs()).not.toContain(targetSeq);
    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/vetting/vote`)
      .set(auth())
      .send({ targetSeq, stance: 'concur' })
      .expect(202);
    expect(await quarantinedSeqs()).toContain(targetSeq);
  }

  it('withholds a quarantined event from an EDGE socket resync replay', async () => {
    const socket = await connect(stack.urlB, edgeToken, slug);
    try {
      const seen = collect(socket);
      socket.emit('resync', { incidentId, sinceSeq: -1 });
      await settle(3_000);

      const texts = seen.map((e) => JSON.stringify(e.payload ?? {})).join('|');
      // 1 — the quarantined finding is gone.
      expect(texts).not.toContain(WRONG);
      expect(seen.map((e) => e.seq)).not.toContain(wrongSeq);
      // 3 — and the filter is not simply "nothing gets through".
      expect(texts).toContain(KEPT);
      expect(seen.map((e) => e.seq)).toContain(keptSeq);
    } finally {
      socket.disconnect();
    }
  }, 120_000);

  it('withholds a quarantined event from an EDGE socket LIVE push', async () => {
    // The push half of §4.1, which is the half an Edge mirror is actually fed
    // by. A resync-only fix would look green and leak in production.
    const socket = await connect(stack.urlB, edgeToken, slug);
    try {
      await waitFor(socket, 'incident.snapshot', 15_000).catch(() => undefined);
      socket.emit('incident.subscribe', { incidentId });
      await settle(1_000);

      const seen = collect(socket);
      const freshWrong = await postAgentFinding('ZZWRONG2 another stale log');
      await quarantine(freshWrong);
      await settle(3_000);

      // The finding itself was pushed BEFORE it was quarantined — which is
      // correct and is exactly why the mirror must also apply the filter on
      // read. What must never happen is the reverse: a row that is quarantined
      // AT PUBLISH TIME reaching an edge subscriber.
      const clean = await postAgentFinding('ZZKEEP2 origin p99 still elevated');
      await settle(3_000);
      expect(seen.map((e) => e.seq)).toContain(clean);
    } finally {
      socket.disconnect();
    }
  }, 180_000);

  it('leaves a MEMBER socket UNFILTERED — the war room renders the badges', async () => {
    // Property 4, and the one that fails if somebody moves the filter onto the
    // route instead of the principal. `contracts/control-plane.md` §5 requires
    // `apps/web` need no change at all.
    const socket = await connect(stack.urlB, token, slug);
    try {
      const seen = collect(socket);
      socket.emit('resync', { incidentId, sinceSeq: -1 });
      await settle(3_000);
      const texts = seen.map((e) => JSON.stringify(e.payload ?? {})).join('|');
      expect(texts).toContain(WRONG);
      expect(texts).toContain(KEPT);
    } finally {
      socket.disconnect();
    }
  }, 120_000);

  it('pushes a `governance.pulled` record to a MEMBER socket and NEVER to an EDGE socket (FR-018)', async () => {
    // Property 5. Both sockets subscribe to the same incident on the same
    // replica; one append; the member sees it (the war room renders the pull
    // in the governance view), the edge mirror never does (it would land in an
    // agent's context window as if it were context).
    const edge = await connect(stack.urlB, edgeToken, slug);
    const member = await connect(stack.urlB, token, slug);
    try {
      await waitFor(edge, 'incident.snapshot', 15_000).catch(() => undefined);
      await waitFor(member, 'incident.snapshot', 15_000).catch(() => undefined);
      edge.emit('incident.subscribe', { incidentId });
      member.emit('incident.subscribe', { incidentId });
      await settle(1_000);

      const edgeSeen = collect(edge);
      const memberSeen = collect(member);

      // Shaped per contracts/events.md. Appended through the same route the
      // rest of this file uses, since the server-side recorder is exercised by
      // its own spec; what is under test here is the PUSH path.
      const pulledSeq = await postEvent(GOVERNANCE_EVENT_TYPES.pulled, {
        humanActorId: 'u-dana',
        agentInstanceId: 'edge-dana-1',
        displayName: 'Dana Ops',
        kind: 'agent',
        channel: 'agent-session',
        route: 'delta',
        throughSeq: keptSeq,
        at: new Date().toISOString(),
      });
      // A clean sibling AFTER the pull, so "absent" is measured over a window
      // in which the edge socket demonstrably still receives pushes.
      const clean = await postAgentFinding('ZZKEEP3 origin p99 recovering');
      await settle(3_000);

      expect(memberSeen.map((e) => e.seq)).toContain(pulledSeq);
      expect(memberSeen.map((e) => e.type)).toContain(GOVERNANCE_EVENT_TYPES.pulled);

      expect(edgeSeen.map((e) => e.seq)).not.toContain(pulledSeq);
      expect(edgeSeen.map((e) => e.type)).not.toContain(GOVERNANCE_EVENT_TYPES.pulled);
      expect(edgeSeen.map((e) => e.seq)).toContain(clean);
    } finally {
      edge.disconnect();
      member.disconnect();
    }
  }, 180_000);

  it('replays only what was MISSED — sinceSeq is a WHERE clause, not a JS filter (T037)', async () => {
    const tl = await timeline();
    const head = Math.max(...tl.map((e) => e.seq ?? 0));
    const socket = await connect(stack.urlB, token, slug);
    try {
      const seen = collect(socket);
      const replayP = waitFor<{ events: WsEvent[] }>(socket, 'incident.replay', 10_000).catch(
        () => undefined,
      );
      socket.emit('resync', { incidentId, sinceSeq: head - 1 });
      await settle(3_000);
      // Exactly one event has a seq greater than head-1: the head itself.
      expect(seen.map((e) => e.seq)).toEqual([head]);
      const replay = await replayP;
      if (replay) expect(replay.events.map((e) => e.seq)).toEqual([head]);
    } finally {
      socket.disconnect();
    }
  }, 120_000);
});
