// context-pull.integration-spec.ts — Main-Context Governance US3 (FR-014 to
// FR-018): an AGENT receiving a changed main context is recorded as a pull, on
// the timeline, through the three shipped read routes — and nothing else is.
//
// Testcontainers: real Postgres + Redis + NATS + OpenFGA. Follows
// `edge-context-frame.integration-spec.ts` for joining an agent through the
// shipped `/j/:code/redeem` + `/edge/join` hop, and `admission.integration-
// spec.ts` for staging and corroborating through the shipped routes rather
// than synthesized events.
//
// What it proves, in order:
//   • `GET …/edge/context/frame?agentInstanceId=` appends ONE `governance.pulled`
//     (`route: 'frame'`, the human as row actor, `kind: 'agent'` in the payload);
//   • `GET …/edge/context/delta` with no intervening change appends NOTHING —
//     the record answers "does this member have the current picture", not
//     "how often did their agent poll";
//   • admit a finding, then a delta appends one more with `throughSeq ≥` the
//     admission seq;
//   • `GET …/events?agentInstanceId=` carrying `x-landfall-client:
//     edge-companion` records `channel: 'edge-companion'`;
//   • `GET …/events` by the SAME edge session WITHOUT the query records nothing
//     (a human guest's session is byte-identical, FR-014 forbids counting it);
//   • the governance view shows the agent's owner `current` and the web-only
//     owner `noAgentBound` (FR-016);
//   • FR-018: the pull rows never reach the agent — absent from the delta, from
//     the edge session's timeline read, and from search — while the members'
//     web read sees them.
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';
import type { GovernanceProjection } from '@landfall/vetting';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

/** The `sub` a session token carries, read from the JWT payload without
 * verifying it — a test reading its own credential, not a trust decision. */
function subjectOf(jwt: string): string {
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
  return String(payload.sub);
}

describe('Main-Context Governance — pulls are recorded on agent reads only (US3, T042)', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  const slug = 'context-pull-org';
  let token: string;
  let incidentId: string;
  let edgeToken: string;
  let edgeSubject: string;
  let agentInstanceId: string;
  let ownerActorId: string;

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const base = (): string => `/o/${slug}/incidents/${incidentId}`;

  /** The members' web read — RAW, pulls included. */
  async function timeline(): Promise<TimelineEvent[]> {
    return (await request(server).get(`${base()}/events`).set(bearer(token)).expect(200)).body as TimelineEvent[];
  }
  async function pulls(): Promise<TimelineEvent[]> {
    return (await timeline()).filter((e) => e.type === 'governance.pulled');
  }
  async function headSeq(): Promise<number> {
    const tl = await timeline();
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) : -1;
  }

  /** Append a raw event, retrying the optimistic-concurrency 409 — the same
   * helper every sibling spec carries. */
  async function postEvent(type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const expectedSeq = (await headSeq()) + 1;
      const res = await request(server).post(`${base()}/events`).set(bearer(token)).send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  /** The agent stages a finding; the OWNER (a different human) corroborates it
   * — with the gate on, that admits it: a main-context transition. Returns the
   * admission's own seq, read back off the timeline. */
  async function admitFinding(statement: string): Promise<{ claimSeq: number; admittedSeq: number }> {
    const staged = await request(server)
      .post(`${base()}/claims`)
      .set(bearer(edgeToken))
      .send({ claimClass: 'observation', statement, agentInstanceId })
      .expect(202);
    const claimSeq = staged.body.claimSeq as number;
    await request(server)
      .post(`${base()}/claims/${claimSeq}/position`)
      .set(bearer(token))
      .send({ position: 'corroborate', reason: 'confirmed from the LB health panel' })
      .expect(202);
    const admitted = (await timeline()).find((e) => e.type === 'claim.admitted' && (e.payload as { claimSeq?: number }).claimSeq === claimSeq);
    if (typeof admitted?.seq !== 'number') throw new Error(`claim ${claimSeq} was not admitted`);
    return { claimSeq, admittedSeq: admitted.seq };
  }

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false'; // keep the timeline deterministic
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'context-pull-owner@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(token)).send({ name: 'Context Pull Org', slug }).expect(201);
    // The tenant half of the gate, through the shipped admin route.
    await request(server).patch(`/o/${slug}/admission-policy`).set(bearer(token)).send({ enabled: true }).expect(200);
    // Guest join ON so the edge session below is a SECOND human on the roster
    // (the agent's owner), distinct from the web-only owner who declared.
    await request(server).put(`/o/${slug}/guest-join`).set(bearer(token)).send({ guestJoinEnabled: true }).expect(200);

    // DECLARED through the web's own flow — create, then `incident.opened` —
    // so the owner is on the roster as a web-only human (foldRoster counts a
    // human-authored event as proof of presence).
    const created = await request(server).post(`/o/${slug}/incidents`).set(bearer(token)).expect(201);
    incidentId = created.body.id as string;
    await postEvent('incident.opened', { title: '[context-pull] CloudFront 5xx spike', severity: 'sev2' });
    ownerActorId = String((await timeline()).find((e) => e.type === 'incident.opened')?.actorId ?? '');

    // The credential an Edge daemon / CLI actually holds: a short share link,
    // redeemed through the shipped `/j/<code>/redeem` route, then joined.
    const link = await request(server).post(`${base()}/edge/share-link`).set(bearer(token)).send({}).expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({ guestDisplayName: 'Edge investigator' }).expect(201);
    edgeToken = redeemed.body.token as string;
    edgeSubject = subjectOf(edgeToken);
    const joined = await request(server).post(`${base()}/edge/join`).set(bearer(edgeToken)).send({ edgeAgentLabel: 'Claude Code' }).expect(201);
    agentInstanceId = joined.body.agentInstanceId as string;
  }, 300_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  it('a frame read WITHOUT agentInstanceId is a human read and records nothing', async () => {
    await request(server).get(`${base()}/edge/context/frame`).set(bearer(edgeToken)).expect(200);
    await request(server).get(`${base()}/edge/context/frame`).set(bearer(token)).expect(200);
    expect(await pulls()).toHaveLength(0);
  });

  it('GET context/frame?agentInstanceId appends ONE governance.pulled with route "frame"', async () => {
    const before = await headSeq();
    const frame = await request(server).get(`${base()}/edge/context/frame?agentInstanceId=${agentInstanceId}`).set(bearer(edgeToken)).expect(200);
    // The frame itself is unchanged by the bookkeeping: it reports the head it
    // served, and the pull lands AFTER it.
    expect(frame.body.asOfSeq).toBe(before);

    const rows = await pulls();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.actorType).toBe('human');
    expect(row.actorId).toBe(edgeSubject);
    expect(row.payload).toMatchObject({
      humanActorId: edgeSubject,
      agentInstanceId,
      kind: 'agent',
      edgeAgentLabel: 'Claude Code',
      channel: 'agent-session',
      route: 'frame',
      throughSeq: before,
    });
    expect(typeof (row.payload as { at?: unknown }).at).toBe('string');
  });

  it('GET context/delta after NO main-context change appends nothing, however often it polls', async () => {
    for (let i = 0; i < 3; i += 1) {
      await request(server)
        .get(`${base()}/edge/context/delta?sinceVersion=0&agentInstanceId=${agentInstanceId}`)
        .set(bearer(edgeToken))
        .expect(200);
    }
    // Chatter is not a main-context change either.
    await postEvent('chat.message', { text: 'looking at the origin now', humanActorId: ownerActorId, displayName: 'owner' });
    await request(server).get(`${base()}/edge/context/delta?sinceVersion=0&agentInstanceId=${agentInstanceId}`).set(bearer(edgeToken)).expect(200);
    expect(await pulls()).toHaveLength(1);
  });

  it('admit a finding, then GET context/delta appends one pull with throughSeq ≥ the admission seq', async () => {
    const { admittedSeq } = await admitFinding('origin pool unhealthy on 3 hosts');
    await request(server).get(`${base()}/edge/context/delta?sinceVersion=0&agentInstanceId=${agentInstanceId}`).set(bearer(edgeToken)).expect(200);

    const rows = await pulls();
    expect(rows).toHaveLength(2);
    const latest = rows[rows.length - 1]!;
    expect((latest.payload as { route?: string }).route).toBe('delta');
    expect((latest.payload as { throughSeq?: number }).throughSeq).toBeGreaterThanOrEqual(admittedSeq);
    // …and a second delta after it is deduped.
    await request(server).get(`${base()}/edge/context/delta?sinceVersion=0&agentInstanceId=${agentInstanceId}`).set(bearer(edgeToken)).expect(200);
    expect(await pulls()).toHaveLength(2);
  });

  it('GET events by the SAME edge session WITHOUT agentInstanceId records nothing, even after a change', async () => {
    await admitFinding('p99 latency on origin-3 doubled at 14:02');
    await request(server).get(`${base()}/events`).set(bearer(edgeToken)).expect(200);
    await request(server).get(`${base()}/events`).set(bearer(edgeToken)).set('x-landfall-client', 'edge-companion').expect(200);
    // And a WEB session never records, whatever it sends (FR-014).
    await request(server).get(`${base()}/events?agentInstanceId=${agentInstanceId}`).set(bearer(token)).expect(200);
    expect(await pulls()).toHaveLength(2);
  });

  it('GET events?agentInstanceId as the companion (header) records channel "edge-companion", route "events"', async () => {
    const before = await headSeq();
    await request(server)
      .get(`${base()}/events?agentInstanceId=${agentInstanceId}`)
      .set(bearer(edgeToken))
      .set('x-landfall-client', 'edge-companion')
      .expect(200);

    const rows = await pulls();
    expect(rows).toHaveLength(3);
    expect(rows[2]!.payload).toMatchObject({
      humanActorId: edgeSubject,
      agentInstanceId,
      kind: 'agent',
      channel: 'edge-companion',
      route: 'events',
      throughSeq: before,
    });
    // An unknown instance id is refused as a grant and records nothing — and
    // never fails the read.
    await request(server)
      .get(`${base()}/events?agentInstanceId=00000000-0000-7000-8000-000000000000`)
      .set(bearer(edgeToken))
      .set('x-landfall-client', 'edge-companion')
      .expect(200);
    expect(await pulls()).toHaveLength(3);
  });

  it('the governance view shows the agent’s owner current and the web-only owner noAgentBound (FR-016)', async () => {
    const view = (await request(server).get(`${base()}/governance`).set(bearer(token)).expect(200)).body as GovernanceProjection;

    const agentOwner = view.roster.find((r) => r.member.humanActorId === edgeSubject);
    expect(agentOwner).toBeDefined();
    expect(agentOwner!.noAgentBound).toBe(false);
    expect(agentOwner!.current).toBe(true);
    expect(agentOwner!.agents.map((a) => a.agentInstanceId)).toEqual([agentInstanceId]);
    expect(agentOwner!.agents[0]).toMatchObject({ channel: 'edge-companion', label: 'Claude Code' });
    expect(typeof agentOwner!.agents[0]!.lastPullAt).toBe('string');

    const owner = view.roster.find((r) => r.member.humanActorId === ownerActorId);
    expect(owner).toBeDefined();
    expect(owner!.noAgentBound).toBe(true);
    expect(owner!.current).toBe(false);

    // FR-015: every in-context item lists who pulled it since it entered.
    const inContext = view.items.filter((i) => i.state === 'in-context');
    expect(inContext.length).toBeGreaterThanOrEqual(1);
    for (const item of inContext) {
      expect(item.pulls.map((p) => p.agentInstanceId)).toEqual([agentInstanceId]);
    }
    // Display names only on the wire — no raw human id where a name belongs.
    expect(agentOwner!.member.displayName).toBeTruthy();
    expect(agentOwner!.member.displayName).not.toBe(edgeSubject);
  });

  it('FR-018: the pull rows never reach the agent — not via delta, timeline or search — while the web read sees them', async () => {
    const delta = (
      await request(server).get(`${base()}/edge/context/delta?sinceVersion=0&agentInstanceId=${agentInstanceId}`).set(bearer(edgeToken)).expect(200)
    ).body as { items: Array<{ type: string }> };
    expect(delta.items.some((it) => it.type === 'governance.pulled')).toBe(false);

    const edgeView = (await request(server).get(`${base()}/events?agentInstanceId=${agentInstanceId}`).set(bearer(edgeToken)).expect(200))
      .body as TimelineEvent[];
    expect(edgeView.some((e) => e.type === 'governance.pulled')).toBe(false);
    const edgeViewUnqualified = (await request(server).get(`${base()}/events`).set(bearer(edgeToken)).expect(200)).body as TimelineEvent[];
    expect(edgeViewUnqualified.some((e) => e.type === 'governance.pulled')).toBe(false);

    const hits = (await request(server).get(`${base()}/edge/context/search?q=pulled&agentInstanceId=${agentInstanceId}`).set(bearer(edgeToken)).expect(200))
      .body as { hits: Array<{ type: string }> };
    expect(hits.hits.some((h) => h.type === 'governance.pulled')).toBe(false);

    // The frame's brief never carries them either (there is no events list on
    // a frame — the brief is the only content, and a pull is not a claim).
    const frame = (await request(server).get(`${base()}/edge/context/frame?agentInstanceId=${agentInstanceId}`).set(bearer(edgeToken)).expect(200)).body as {
      brief: Record<string, Array<{ statement?: string; type?: string }>>;
    };
    expect(JSON.stringify(frame.brief)).not.toContain('governance.pulled');

    // …and the members' web read DOES carry them: visible to every joined
    // member is the other half of FR-018.
    expect((await pulls()).length).toBeGreaterThanOrEqual(3);
  });
});
