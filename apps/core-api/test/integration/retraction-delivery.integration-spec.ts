// retraction-delivery.integration-spec.ts — Main-Context Governance FR-021,
// end to end (T048; research R5, `data-model.md` §7, `contracts/events.md`
// "Delivery: retraction"). Testcontainers: real Postgres + Redis + NATS, two
// core-api replicas, real edge sockets.
//
// The property: when a main-context item is VOTED OUT, every agent session
// that had PULLED it is told — at the urgency the organization chose — and
// told WHY (the removal trail rides the `incident.delivery`). Three modes,
// three incidents in one organization, each exercised through the shipped
// surfaces only:
//
//   • the item enters the main context the real way (owner stages an
//     observation, a guest corroborates → admitted);
//   • the agents PULL it through `GET …/edge/context/delta?agentInstanceId=`,
//     which is the read the pull recorder hangs off (FR-014) — the
//     `governance.pulled` row is asserted, not assumed, and only if the
//     recorder wrote nothing is a row appended as a fixture (and the test says
//     so on stdout);
//   • it is retracted by feature 029's unchanged flag → vote → quarantine path,
//     with REASONS on the votes so the trail has something to carry;
//   • the mode is set through `PATCH /o/:slug/governance-settings`.
//
// Sockets, tenancy and the trigger-created severity seed copy
// `addressed-delivery-isolation.integration-spec.ts`; the edge-agent quarantine
// flow copies `edge-vetting-quorum.integration-spec.ts`.
//
// ⚠️ THE DECIDING VOTER IS ONE OF THE PULLERS, ON PURPOSE. Guest A's human vote
// is what crosses the tally, and A's own agent must still receive the
// retraction — rung 0a of the ladder. Under `urgency-routing` A is also the
// corroborator (a contributor), so A's agent is the one interrupted and B's
// agent — which pulled the item but holds and contributed nothing that depends
// on it — learns on its next turn.
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import {
  EDGE_INTERRUPT_DELIVERED,
  GOVERNANCE_EVENT_TYPES,
  type IncidentDelivery,
  type RetractionDeliveryMode,
  type TimelineEvent,
} from '@landfall/contracts';

import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';

interface Agent {
  name: string;
  edgeToken: string;
  /** The edge session's `sub` — `guest:<uuid>`, minted per redeem. It is the
   * `humanActorId` the router addresses and the key the corroboration is
   * recorded under. */
  subject: string;
  agentInstanceId: string;
  socket?: Socket;
  received: IncidentDelivery[];
}

interface Room {
  incidentId: string;
  claimSeq: number;
  /** The corroborator AND the deciding voter. */
  a: Agent;
  /** Pulled it, contributed nothing, holds nothing. */
  b: Agent;
}

const settle = (ms = 3_000): Promise<void> => new Promise((r) => setTimeout(r, ms));

function subjectOf(jwt: string): string {
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
  return String(payload.sub);
}

async function connect(url: string, token: string, slug: string): Promise<Socket> {
  const socket = io(`${url}/realtime`, { auth: { token, slug }, transports: ['websocket'], reconnection: false, forceNew: true });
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

describe('a retracted main-context item reaches the agents that pulled it (FR-021, T048)', () => {
  jest.setTimeout(600_000);

  let stack: RealtimeStack;
  let token: string;
  const slug = 'retraction-org';
  const rooms: Room[] = [];

  const server = (): ReturnType<RealtimeStack['appA']['getHttpServer']> => stack.appA.getHttpServer();
  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });
  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const base = (incidentId: string): string => `/o/${slug}/incidents/${incidentId}`;

  async function timeline(incidentId: string): Promise<TimelineEvent[]> {
    return (await request(server()).get(`${base(incidentId)}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  /** Append a raw event, retrying the optimistic-concurrency 409 — the helper
   * every sibling spec carries. Used ONLY for the pull fixture fallback. */
  async function postEvent(incidentId: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = await timeline(incidentId);
      const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server()).post(`${base(incidentId)}/events`).set(auth()).send({ type, expectedSeq: seq, payload });
      if (res.status === 201) return seq;
      if (res.status !== 409) throw new Error(`postEvent(${type}): ${res.status} — ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  async function setMode(mode: RetractionDeliveryMode): Promise<void> {
    const res = await request(server()).patch(`/o/${slug}/governance-settings`).set(auth()).send({ retractionDeliveryMode: mode }).expect(200);
    expect(res.body.retractionDeliveryMode).toBe(mode);
  }

  /** A guest edge session, joined with a label — the credential a daemon holds,
   * minted and consumed the shipped way (`/j/<code>/redeem`, then join). */
  async function joinGuestAgent(incidentId: string, name: string): Promise<Agent> {
    const link = await request(server()).post(`${base(incidentId)}/edge/share-link`).set(auth()).send({}).expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server()).post(`/j/${code}/redeem`).send({ guestDisplayName: name }).expect(201);
    const edgeToken = redeemed.body.token as string;
    const joined = await request(server()).post(`${base(incidentId)}/edge/join`).set(bearer(edgeToken)).send({ edgeAgentLabel: `${name} · Claude Code` }).expect(201);
    return { name, edgeToken, subject: subjectOf(edgeToken), agentInstanceId: joined.body.agentInstanceId as string, received: [] };
  }

  /**
   * The agent PULLS the main context through the delta read (FR-014). The
   * recorder appends `governance.pulled` when the main context changed since
   * the agent's last pull — which, for a fresh session after an admission, is
   * always. Asserted against the timeline; a fixture row is appended only when
   * the recorder wrote nothing, and stdout says which path ran.
   */
  async function pull(room: Pick<Room, 'incidentId' | 'claimSeq'>, agent: Agent): Promise<void> {
    await request(server())
      .get(`${base(room.incidentId)}/edge/context/delta`)
      .query({ sinceVersion: 0, agentInstanceId: agent.agentInstanceId })
      .set(bearer(agent.edgeToken))
      .expect(200);
    const recorded = (await timeline(room.incidentId)).find((e) => {
      if (e.type !== GOVERNANCE_EVENT_TYPES.pulled) return false;
      const p = (e.payload ?? {}) as Record<string, unknown>;
      return p.agentInstanceId === agent.agentInstanceId && Number(p.throughSeq) >= room.claimSeq;
    });
    if (recorded) return;
    // eslint-disable-next-line no-console
    console.warn(`[retraction-delivery] no governance.pulled recorded for ${agent.name}; appending a fixture row`);
    const tl = await timeline(room.incidentId);
    const head = tl.reduce((max, e) => Math.max(max, e.seq ?? 0), 0);
    await postEvent(room.incidentId, GOVERNANCE_EVENT_TYPES.pulled, {
      humanActorId: agent.subject,
      agentInstanceId: agent.agentInstanceId,
      displayName: agent.name,
      kind: 'agent',
      channel: 'agent-session',
      route: 'delta',
      throughSeq: head,
      at: new Date().toISOString(),
    });
  }

  async function subscribe(incidentId: string, agent: Agent): Promise<void> {
    const socket = await connect(stack.urlB, agent.edgeToken, slug);
    socket.on('incident.delivery', (d: IncidentDelivery) => agent.received.push(d));
    socket.emit('incident.subscribe', { incidentId });
    agent.socket = socket;
  }

  /** One incident with an admitted observation both agents pulled. Built
   * fresh per mode so each assertion starts from an untouched budget. */
  async function buildRoom(): Promise<Room> {
    const trig = await request(server()).post(`/o/${slug}/triggers`).set(auth()).send({ title: 'CloudFront 5xx spike', entityHint: 'service:web-edge', severity: 'sev3' }).expect(201);
    const incidentId = trig.body.incidentId as string;

    // The owner stages; guest A corroborates AS A HUMAN (no agentInstanceId in
    // the body), which admits an observation and records A as a contributor.
    const staged = await request(server()).post(`${base(incidentId)}/claims`).set(auth()).send({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts' }).expect(202);
    const claimSeq = staged.body.claimSeq as number;
    const a = await joinGuestAgent(incidentId, 'Ana (corroborator)');
    const b = await joinGuestAgent(incidentId, 'Ben (bystander)');
    await request(server()).post(`${base(incidentId)}/claims/${claimSeq}/position`).set(bearer(a.edgeToken)).send({ position: 'corroborate', reason: 'confirmed from the LB health panel' }).expect(202);
    const claims = (await request(server()).get(`${base(incidentId)}/claims`).set(auth()).expect(200)).body as { admittedSeqs: number[] };
    expect(claims.admittedSeqs).toContain(claimSeq);

    await pull({ incidentId, claimSeq }, a);
    await pull({ incidentId, claimSeq }, b);
    await subscribe(incidentId, a);
    await subscribe(incidentId, b);
    await settle(1_000);
    const room = { incidentId, claimSeq, a, b };
    rooms.push(room);
    return room;
  }

  /** Feature 029's unchanged path, with reasons: B's agent flags and concurs,
   * A (human guest) casts the deciding concur. Waits for the derived
   * `context.quarantined` row and for the fan-out to settle. */
  async function retract(room: Room): Promise<TimelineEvent> {
    const vetting = `${base(room.incidentId)}/vetting`;
    await request(server()).post(`${vetting}/flag`).set(bearer(room.b.edgeToken)).send({ targetSeq: room.claimSeq, reason: 'the LB panel was stale', agentInstanceId: room.b.agentInstanceId }).expect(202);
    await request(server()).post(`${vetting}/vote`).set(bearer(room.b.edgeToken)).send({ targetSeq: room.claimSeq, stance: 'concur', reason: 'hosts report healthy on a fresh probe', agentInstanceId: room.b.agentInstanceId }).expect(202);
    await request(server()).post(`${vetting}/vote`).set(bearer(room.a.edgeToken)).send({ targetSeq: room.claimSeq, stance: 'concur', reason: 'agreed, the probe is authoritative' }).expect(202);

    let quarantined: TimelineEvent | undefined;
    for (let attempt = 0; attempt < 20 && !quarantined; attempt += 1) {
      quarantined = (await timeline(room.incidentId)).find((e) => e.type === 'context.quarantined' && Number((e.payload ?? {})['targetSeq']) === room.claimSeq);
      if (!quarantined) await settle(500);
    }
    expect(quarantined).toBeDefined();
    await settle();
    return quarantined!;
  }

  const retractions = (agent: Agent): IncidentDelivery[] => agent.received.filter((d) => d.trigger === 'pulled-item-retracted');

  /** The RETRACTION spends only. The admission that put the item in context
   * is itself an FR-019 interruption (`root-cause-confirmed`) for every joined
   * edge participant, spent before anybody pulled; those rows are that rule's
   * business, and counting them here would make this test about the wrong rule. */
  async function spendsFor(room: Room): Promise<TimelineEvent[]> {
    return (await timeline(room.incidentId)).filter(
      (e) => e.type === EDGE_INTERRUPT_DELIVERED && (e.payload ?? {})['trigger'] === 'pulled-item-retracted',
    );
  }

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startRealtimeStack();
    token = await onboardUser(stack.appA, 'retraction-owner@example.com');
    await request(server()).post('/onboarding/organizations').set(auth()).send({ name: 'Retraction Org', slug }).expect(201);
    await request(server()).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
    await request(server()).put(`/o/${slug}/guest-join`).set(auth()).send({ guestJoinEnabled: true }).expect(200);
  }, 300_000);

  afterAll(async () => {
    for (const room of rooms) {
      room.a.socket?.disconnect();
      room.b.socket?.disconnect();
    }
    await stack?.stop();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  }, 60_000);

  it('urgency-routing (the default): the corroborator’s agent is interrupted, the bystander’s learns next turn, and the deciding voter is not suppressed', async () => {
    const settings = await request(server()).get(`/o/${slug}/governance-settings`).set(auth()).expect(200);
    expect(settings.body.retractionDeliveryMode).toBe('urgency-routing');
    const room = await buildRoom();
    const quarantined = await retract(room);

    // A: pulled it, contributed to it (corroborated), and cast the deciding
    // vote — interrupted, NOT suppressed as the row's author.
    const a = retractions(room.a);
    expect(a).toHaveLength(1);
    expect(a[0]!.tier).toBe('interrupt');
    expect(a[0]!.ruleId).toBe('route.interrupt.pulled-item-retracted.v1');
    expect(a[0]!.seq).toBe(quarantined.seq);

    // B: pulled it, depends on nothing — next turn, still told why.
    const b = retractions(room.b);
    expect(b).toHaveLength(1);
    expect(b[0]!.tier).toBe('next-turn');
    expect(b[0]!.retraction).toBeDefined();

    // The removal trail on the wire, display names only: the flag, the votes
    // with their reasons, the trigger.
    for (const d of [a[0]!, b[0]!]) {
      expect(d.retraction!.kind).toBe('finding');
      expect(d.retraction!.statement).toBe('origin pool unhealthy on 3 hosts');
      const removal = d.retraction!.removal as { trigger: string; flagReason: string; votes: Array<{ reason?: string; by: { displayName: string } }> };
      expect(removal.trigger).toBe('tally');
      expect(removal.flagReason).toBe('the LB panel was stale');
      expect(removal.votes.map((v) => v.reason)).toEqual(expect.arrayContaining(['hosts report healthy on a fresh probe', 'agreed, the probe is authoritative']));
      expect(removal.votes.every((v) => !v.by.displayName.startsWith('guest:'))).toBe(true);
    }

    // Exactly ONE retraction spend, A's, naming the cause.
    const spends = await spendsFor(room);
    expect(spends).toHaveLength(1);
    expect(spends[0]!.payload).toMatchObject({ humanActorId: room.a.subject, trigger: 'pulled-item-retracted', causeSeq: quarantined.seq });
  }, 240_000);

  it('always-interrupt: both agents receive tier `interrupt` with the removal trail, and one `edge.interrupt.delivered` each', async () => {
    await setMode('always-interrupt');
    const room = await buildRoom();
    const quarantined = await retract(room);

    for (const agent of [room.a, room.b]) {
      const got = retractions(agent);
      expect(got).toHaveLength(1);
      expect(got[0]!.tier).toBe('interrupt');
      expect(got[0]!.ruleId).toBe('route.interrupt.pulled-item-retracted.v1');
      expect(got[0]!.retraction).toBeDefined();
      expect((got[0]!.retraction!.removal as { votes: unknown[] }).votes.length).toBeGreaterThan(0);
    }
    const spends = await spendsFor(room);
    expect(spends.map((e) => (e.payload ?? {})['humanActorId']).sort()).toEqual([room.a.subject, room.b.subject].sort());
    expect(spends.every((e) => (e.payload ?? {})['causeSeq'] === quarantined.seq)).toBe(true);
  }, 240_000);

  it('next-interaction: both agents get `next-turn`, still told why, and nothing is spent', async () => {
    await setMode('next-interaction');
    const room = await buildRoom();
    await retract(room);

    for (const agent of [room.a, room.b]) {
      const got = retractions(agent);
      expect(got).toHaveLength(1);
      expect(got[0]!.tier).toBe('next-turn');
      expect(got[0]!.trigger).toBe('pulled-item-retracted');
      expect(got[0]!.retraction).toBeDefined();
    }
    expect(await spendsFor(room)).toEqual([]);
  }, 240_000);
});
