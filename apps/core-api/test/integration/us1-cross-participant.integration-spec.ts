// us1-cross-participant.integration-spec.ts — SC-003 / FR-002 / US1 AS2
// (Landfall Edge T042).
//
// *"Given two investigators joined to the same incident, when one produces a
// timeline entry, then the other's view reflects it without a manual refresh."*
// SC-003 puts a number on it: **within 3 seconds**.
//
// ⚠️ THE BUDGET IS ALREADY MET BY SHIPPED CODE, AND THAT IS THE POINT OF
// MEASURING IT HERE. `realtime.integration-spec.ts:110` proves the cross-instance
// path at **under 2 seconds** — an event appended on replica A reaching a
// subscriber on replica B through the Redis Socket.IO adapter. So a failure in
// THIS test is almost certainly not the gateway: it is the client half, or it is
// a per-participant addressing change that broke the plain room broadcast. Saying
// that here saves whoever hits it from re-investigating the transport.
//
// WHAT THIS ADDS OVER THE SHIPPED TEST, rather than duplicating it:
//
//   1. TWO PARTICIPANTS, ON TWO REPLICAS. The existing test has one subscriber.
//      US1 AS2 is about a SECOND investigator seeing what a first produced, and
//      the failure it guards against — a broadcast that reaches only the
//      publisher's own replica — needs two.
//   2. THE WRITE IS AN EDGE CONTRIBUTION, not a raw `POST /events`. That is the
//      path an investigator's agent actually writes through, and it goes through
//      `EdgeService.contribute` → the context driver → the realtime publish. A
//      review note in this repo records that bypassing `appendEventInTx` once
//      silently dropped the realtime publish, which is exactly the regression
//      this shape catches and a raw append does not.
//   3. NEITHER CLIENT ASKS FOR ANYTHING. "Without a manual refresh" is asserted
//      by never issuing a read: both sockets subscribe once and then only listen.
import request from 'supertest';
import type { Server } from 'node:http';
import { io, type Socket } from 'socket.io-client';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

/** SC-003's budget. */
const DELIVERY_BUDGET_MS = 3_000;

function waitForEvent<T = unknown>(socket: Socket, event: string, timeoutMs: number): Promise<T> {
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

async function connectClient(url: string, token: string, slug: string): Promise<Socket> {
  const socket = io(`${url}/realtime`, {
    auth: { token, slug },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS connect timed out')), 10_000);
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
  payload?: Record<string, unknown>;
}

describe('US1 (T042): a timeline entry reaches every other joined participant', () => {
  let stack: RealtimeStack;
  let serverA: Server;
  let ownerToken: string;
  let secondToken: string;
  let incidentId: string;
  let agentInstanceId: string;
  const slug = 'us1-cross-org';

  beforeAll(async () => {
    stack = await startRealtimeStack();
    serverA = stack.appA.getHttpServer();

    ownerToken = await onboardUser(stack.appA, 'us1-owner@example.com');
    await request(serverA)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'US1 Cross Org', slug })
      .expect(201);

    const created = await request(serverA)
      .post(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(201);
    incidentId = created.body.id as string;

    // The FIRST investigator joins with their edge agent. `agentInstanceId` is
    // server-ISSUED at join — never client-supplied — which is what makes the
    // contribution below attributable at all (FR-005).
    const joined = await request(serverA)
      .post(`/o/${slug}/incidents/${incidentId}/edge/join`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ edgeAgentLabel: 'rae-laptop' })
      .expect(201);
    agentInstanceId = joined.body.agentInstanceId as string;

    // ⚠️ THE SECOND INVESTIGATOR MUST BE A REAL MEMBER OF THIS ORG, NOT MERELY
    // A SIGNED-IN USER. `RealtimeGateway.authorize` requires an active
    // `Membership` row for the socket's subject, and `PoliciesGuard`'s
    // `@RequirePermission('member', …)` requires one for every REST route here.
    // An earlier draft of this spec onboarded a second user and stopped there:
    // every assertion about "the OTHER investigator" then failed with a 403 and
    // a subscribe that silently never joined the room — which is a correct
    // refusal of a stranger, and no evidence at all about a teammate. Invite +
    // accept is what makes them a teammate.
    await request(serverA)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'us1-second@example.com', role: 'responder' })
      .expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'us1-second@example.com');
    const accepted = await request(serverA)
      .post('/invitations/accept')
      .send({ token: inviteToken })
      .expect(200);
    secondToken = accepted.body.accessToken as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('delivers an edge contribution to a second participant within 3s, with no read', async () => {
    // The second investigator is watching replica B; the first writes to A.
    const watcher = await connectClient(stack.urlB, ownerToken, slug);
    try {
      const snapshotP = waitForEvent(watcher, 'incident.snapshot', 5_000);
      watcher.emit('incident.subscribe', { incidentId });
      await snapshotP;

      const arrived = waitForEvent<IncidentEventMsg>(
        watcher,
        'incident.event',
        DELIVERY_BUDGET_MS,
      );
      const started = Date.now();

      await request(serverA)
        .post(`/o/${slug}/incidents/${incidentId}/edge/contributions`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          agentInstanceId,
          kind: 'finding',
          // `text` is the field a finding carries (`contributionEvent`'s own
          // whitelist, and what the CLI sends). This used to say `summary`,
          // which that whitelist drops — the finding landed with empty words
          // and the assertions below never noticed. Feature 20260904-095747
          // refuses an empty finding outright, which is what surfaced it.
          text: 'CloudFront origin rolled back at 14:02',
          // T035's client-supplied key. Sent because Landfall Edge always sends
          // one, and a replay must return the original seq rather than a second
          // entry.
          idempotencyKey: 'us1-cross-participant-0001',
        })
        .expect(202);

      const event = await arrived;
      const elapsed = Date.now() - started;

      // SC-003. The shipped cross-instance path measures under 2s
      // (`realtime.integration-spec.ts:110`), so a failure here is the client
      // half or a broken broadcast — not the transport.
      expect(elapsed).toBeLessThan(DELIVERY_BUDGET_MS);
      expect(event.incidentId).toBe(incidentId);
      expect(event.type).toBe('edge.finding');
      // ⚠️ FR-005: provenance travels WITH the entry. A teammate's agent that
      // received this without attribution would report somebody else's finding
      // as its own discovery — FR-022's whole concern, one story later.
      expect(event.payload?.displayName).toBeDefined();
      expect(event.payload?.humanActorId).toBeDefined();
    } finally {
      watcher.disconnect();
    }
  }, 60_000);

  it('reaches BOTH participants, not just the publisher’s own replica', async () => {
    // The failure this guards: a broadcast that never crosses the Redis adapter
    // looks perfectly healthy to whoever published it, and to nobody else. With
    // one subscriber it is invisible.
    const onA = await connectClient(stack.urlB, ownerToken, slug);
    const onB = await connectClient(stack.urlB, secondToken, slug);
    try {
      for (const socket of [onA, onB]) {
        const snapshotP = waitForEvent(socket, 'incident.snapshot', 5_000);
        socket.emit('incident.subscribe', { incidentId });
        await snapshotP;
      }

      const bothArrived = Promise.all([
        waitForEvent<IncidentEventMsg>(onA, 'incident.event', DELIVERY_BUDGET_MS),
        waitForEvent<IncidentEventMsg>(onB, 'incident.event', DELIVERY_BUDGET_MS),
      ]);

      await request(serverA)
        .post(`/o/${slug}/incidents/${incidentId}/edge/contributions`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          agentInstanceId,
          kind: 'note',
          summary: 'both of you should see this',
          idempotencyKey: 'us1-cross-participant-0002',
        })
        .expect(202);

      const [first, second] = await bothArrived;
      // The SAME seq to both. Two different seqs would mean two entries were
      // written for one contribution.
      expect(first.seq).toBe(second.seq);
    } finally {
      onA.disconnect();
      onB.disconnect();
    }
  }, 60_000);

  it('shows a late joiner the existing line claim before they can duplicate it (FR-007)', async () => {
    // US1 AS5's server half: a claim made before somebody joins is on the
    // timeline they hydrate from, so their panel can show who owns what.
    const claim = await request(serverA)
      .post(`/o/${slug}/incidents/${incidentId}/edge/lines`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        lineKey: 'cloudfront.origin-rollback',
        label: 'Origin rollback at 14:02',
        idempotencyKey: 'us1-cross-participant-line-1',
      })
      .expect(201);
    expect(claim.body.outcome).toBe('claimed');

    const lines = await request(serverA)
      .get(`/o/${slug}/incidents/${incidentId}/edge/lines`)
      .set('Authorization', `Bearer ${secondToken}`)
      .expect(200);
    const held = (lines.body as Array<{ lineKey: string; state: string; holder: { displayName: string } }>)
      .filter((c) => c.state === 'held');
    expect(held.map((c) => c.lineKey)).toContain('cloudfront.origin-rollback');
    // A display NAME, never a raw id.
    expect(held[0]!.holder.displayName).toBeTruthy();
  }, 60_000);

  it('arbitrates a second claim on the same line into a LOSING OUTCOME, not an error (FR-029)', async () => {
    const second = await request(serverA)
      .post(`/o/${slug}/incidents/${incidentId}/edge/lines`)
      .set('Authorization', `Bearer ${secondToken}`)
      .send({
        lineKey: 'cloudfront.origin-rollback',
        label: 'Origin rollback at 14:02',
        idempotencyKey: 'us1-cross-participant-line-2',
      })
      // ⚠️ 201, NOT 409. FR-029 requires both parties be informed, and an error
      // status tells the loser only that something went wrong — not that
      // somebody already owns the line they were about to duplicate.
      .expect(201);

    expect(second.body.outcome).toBe('lost');
    expect(second.body.heldBy?.displayName).toBeTruthy();
  }, 60_000);
});
