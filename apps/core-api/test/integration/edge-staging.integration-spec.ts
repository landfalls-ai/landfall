// edge-staging.integration-spec.ts — feature 20260904-095747 (main-context
// integrity), User Story 1 / T016: an edge agent's finding and hypothesis are
// PROPOSED to the main context through the real admission path, other agents
// receive them only once admitted, and a note stages nothing.
//
// Two humans (the owner and a guest through a redeemed share link), each with
// an agent session bound to them — exactly what two Edge daemons hold.
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';
import type { GovernanceProjection } from '@landfall/vetting';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('edge staging — an agent share waits for the room (feature 20260904-095747, US1)', () => {
  jest.setTimeout(300_000);

  const slug = 'edge-staging';
  const FINDING = 'RDS CPU at 91% since the 09:10 deploy of build 4471';
  const HYPOTHESIS = 'build 4471 introduced an unindexed query on checkout-api';

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let ownerToken: string;
  let incidentId: string;
  let guestToken: string;
  let guestAgent: string;
  let ownerAgentToken: string;
  let ownerAgent: string;
  let findingSeq: number;
  let hypothesisSeq: number;

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const base = () => `/o/${slug}/incidents/${incidentId}`;

  async function timeline(): Promise<TimelineEvent[]> {
    return (await request(server).get(`${base()}/events`).set(bearer(ownerToken)).expect(200)).body as TimelineEvent[];
  }
  async function postEventAs(asToken: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = await timeline();
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`${base()}/events`).set(bearer(asToken)).send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }
  async function governance(): Promise<GovernanceProjection> {
    return (await request(server).get(`${base()}/governance`).set(bearer(ownerToken)).expect(200)).body as GovernanceProjection;
  }
  async function redeemedAgent(label: string, guestDisplayName?: string): Promise<{ token: string; agentInstanceId: string }> {
    const link = await request(server).post(`${base()}/edge/share-link`).set(bearer(ownerToken)).send({}).expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send(guestDisplayName ? { guestDisplayName } : {}).expect(201);
    const token = redeemed.body.token as string;
    const joined = await request(server).post(`${base()}/edge/join`).set(bearer(token)).send({ edgeAgentLabel: label }).expect(201);
    return { token, agentInstanceId: joined.body.agentInstanceId as string };
  }
  async function contribute(token: string, agentInstanceId: string, kind: string, body: Record<string, unknown>): Promise<number> {
    const res = await request(server).post(`${base()}/edge/contributions`).set(bearer(token)).send({ kind, agentInstanceId, ...body }).expect(202);
    return res.body.seq as number;
  }
  async function frameFor(token: string, agentInstanceId: string): Promise<string> {
    const res = await request(server).get(`${base()}/edge/context/frame`).query({ agentInstanceId }).set(bearer(token)).expect(200);
    return JSON.stringify(res.body);
  }

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'edge-staging-owner@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(ownerToken)).send({ name: 'Edge Staging', slug }).expect(201);
    await request(server).patch(`/o/${slug}/admission-policy`).set(bearer(ownerToken)).send({ enabled: true }).expect(200);
    await request(server).put(`/o/${slug}/guest-join`).set(bearer(ownerToken)).send({ guestJoinEnabled: true }).expect(200);
    const created = await request(server).post(`/o/${slug}/incidents`).set(bearer(ownerToken)).expect(201);
    incidentId = created.body.id as string;
    await postEventAs(ownerToken, 'incident.opened', { title: 'Checkout p95 up', severity: 'sev2' });
    const guest = await redeemedAgent('Claude Code', 'Dana (guest)');
    guestToken = guest.token;
    guestAgent = guest.agentInstanceId;
    const owner = await redeemedAgent('Cursor');
    ownerAgentToken = owner.token;
    ownerAgent = owner.agentInstanceId;
  }, 300_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  it('a finding and a hypothesis from the guest agent become waiting items, class by kind, confidence as a signal', async () => {
    findingSeq = await contribute(guestToken, guestAgent, 'finding', { text: FINDING, confidence: 0.6 });
    hypothesisSeq = await contribute(guestToken, guestAgent, 'hypothesis', { statement: HYPOTHESIS, confidence: 0.7 });
    const tl = await timeline();
    expect(tl.find((e) => e.seq === findingSeq)?.payload).toMatchObject({ gated: true });
    expect(tl.find((e) => e.seq === hypothesisSeq)?.payload).toMatchObject({ gated: true });
    const view = await governance();
    const items = view.items.filter((i) => i.kind === 'finding');
    const finding = items.find((i) => i.statement === FINDING);
    const hypothesis = items.find((i) => i.statement === HYPOTHESIS);
    expect(finding).toMatchObject({ state: 'waiting', claimClass: 'observation', statedConfidence: 0.6 });
    expect(hypothesis).toMatchObject({ state: 'waiting', claimClass: 'causal', statedConfidence: 0.7 });
    expect(finding!.proposer.kind).toBe('agent');
    expect(finding!.proposer.agentLabel).toBe('Claude Code');
    expect(view.status.waiting).toBe(2);
  });

  it('a repeated identical share reuses the waiting claim (FR-006)', async () => {
    await contribute(guestToken, guestAgent, 'finding', { text: FINDING, confidence: 0.6 });
    const view = await governance();
    expect(view.items.filter((i) => i.statement === FINDING)).toHaveLength(1);
  });

  it("neither reaches the OTHER agent's frame; both appear in the author's own frame as not established", async () => {
    const ownerFrame = await frameFor(ownerAgentToken, ownerAgent);
    expect(ownerFrame).not.toContain(FINDING);
    expect(ownerFrame).not.toContain(HYPOTHESIS);
    const guestFrame = await frameFor(guestToken, guestAgent);
    expect(guestFrame).toContain(FINDING);
    expect(guestFrame).toContain('"notEstablished":true');
  });

  it("a note stages nothing and is ungated", async () => {
    const seq = await contribute(guestToken, guestAgent, 'note', { text: 'just a note for the room' });
    const tl = await timeline();
    expect(tl.find((e) => e.seq === seq)?.payload).not.toMatchObject({ gated: true });
    const view = await governance();
    expect(view.items.some((i) => i.statement === 'just a note for the room')).toBe(false);
  });

  it("the owner (a member, not the author's human) corroborates the observation → it enters, and the other agent receives it", async () => {
    const view = await governance();
    const finding = view.items.find((i) => i.statement === FINDING)!;
    const claimSeq = finding.ref.kind === 'finding' ? finding.ref.seq : -1;
    await request(server).post(`${base()}/claims/${claimSeq}/position`).set(bearer(ownerToken)).send({ position: 'corroborate' }).expect(202);
    const after = await governance();
    expect(after.items.find((i) => i.statement === FINDING)?.state).toBe('in-context');
    const ownerFrame = await frameFor(ownerAgentToken, ownerAgent);
    expect(ownerFrame).toContain(FINDING);
    // the causal hypothesis still waits: its bar needs two corroborators, one a member
    expect(ownerFrame).not.toContain(HYPOTHESIS);
  });

  it("the guest's own corroboration of their agent's hypothesis does not count (owning human excluded)", async () => {
    const view = await governance();
    const hypothesis = view.items.find((i) => i.statement === HYPOTHESIS)!;
    const claimSeq = hypothesis.ref.kind === 'finding' ? hypothesis.ref.seq : -1;
    await request(server).post(`${base()}/claims/${claimSeq}/position`).set(bearer(guestToken)).send({ position: 'corroborate' }).expect(202);
    const after = await governance();
    const item = after.items.find((i) => i.statement === HYPOTHESIS)!;
    expect(item.state).toBe('waiting');
    expect(item.tally.for).toBe(0);
  });

  it('with the gate report-only, a share enters at once with the gate-shadow reason', async () => {
    await request(server).patch(`/o/${slug}/admission-policy`).set(bearer(ownerToken)).send({ mode: 'shadow' }).expect(200);
    const seq = await contribute(guestToken, guestAgent, 'finding', { text: 'shadow-mode finding' });
    expect(seq).toBeGreaterThan(0);
    const view = await governance();
    const item = view.items.find((i) => i.statement === 'shadow-mode finding');
    expect(item?.state).toBe('in-context');
    expect(item?.entry?.reason).toBe('gate-shadow');
    await request(server).patch(`/o/${slug}/admission-policy`).set(bearer(ownerToken)).send({ mode: 'on' }).expect(200);
  });

  it('a share into a resolved incident records the contribution and stages no claim', async () => {
    await postEventAs(ownerToken, 'status.changed', { status: 'resolved' });
    const before = (await governance()).items.length;
    const seq = await contribute(guestToken, guestAgent, 'finding', { text: 'late finding after close' });
    expect(seq).toBeGreaterThan(0);
    const after = await governance();
    expect(after.items.length).toBe(before);
  });
});
