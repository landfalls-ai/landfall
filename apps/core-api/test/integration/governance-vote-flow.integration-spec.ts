// governance-vote-flow.integration-spec.ts — US1 of Main-Context Governance
// Visibility (specs/20260903-101046-shared-context-governance, T031): the
// vote flow as the war room's main window drives it, end to end over real
// HTTP against a real Postgres, read back through `GET …/governance`.
//
// Two humans in the room — the org owner (web session) and a GUEST who came in
// through a redeemed share link — and one edge agent bound to the guest. The
// setup is `governance-view.integration-spec.ts`'s, for the reason it records:
// a bare redeem mints a session for the link's creator, and "the owner's agent
// corroborated by the owner" is one participant wearing two hats.
//
// What it proves, in order:
//   • an agent-staged finding carrying `confidence` is corroborated by a second
//     member with a reason and enters the main context with `reason 'bar-met'`,
//     the corroborator (and their reason) in `entry.contributions`, the agent's
//     stated confidence and a derived evidence level (US1 scenarios 2–3);
//   • the waiting list is ordered by closeness to decision: a proposal at 1 of
//     2 votes precedes a finding at 0 corroborations (FR-009);
//   • a repeat vote by the same human REPLACES their earlier one — one entry in
//     `positions`, now the new position (US1 scenario 4, FR-008);
//   • a proposal opened by an agent, with the agent's own signal, reaches
//     `accepted` on two human votes; the signal is listed under `signals`,
//     never under `positions`, and never counts toward the bar (US1 scenario 3).
//
// The proposal denominator is the CURRENTLY-JOINED humans with a live
// heartbeat lease (`joined-humans.service.ts`: any event a human authored as
// themselves within `HEARTBEAT_LEASE_MS` keeps them in it; an event their agent
// authored does not). Both humans therefore post a chat line right before each
// vote that must count both of them — a durable, human-authored event.
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';
import type { GovernanceProjection } from '@landfall/vetting';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

type ContextItem = GovernanceProjection['items'][number];

/** The `sub` a session token carries, read from the JWT payload without
 * verifying it — a test reading its own credential, not a trust decision. */
function subjectOf(jwt: string): string {
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
  return String(payload.sub);
}

describe('governance vote flow — findings, proposals, repeat votes (T031, US1)', () => {
  jest.setTimeout(300_000);

  const slug = 'gov-vote-flow';
  const FINDING_A = 'origin pool unhealthy on 3 hosts';
  const FINDING_B = 'the 14:02 rollback caused the spike';
  const PROPOSAL = 'roll the origin back to the 13:50 build';
  const CORROBORATION_REASON = 'confirmed from the LB health panel';

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  let incidentId: string;
  let edgeToken: string;
  let guestSubject: string;
  let agentInstanceId: string;
  let ownerActorId: string;
  let findingASeq: number;
  let findingBSeq: number;
  let proposalId: string;

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const auth = () => bearer(token);
  const base = () => `/o/${slug}/incidents/${incidentId}`;

  async function timeline(): Promise<TimelineEvent[]> {
    return (await request(server).get(`${base()}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  /** Append a raw event AS `asToken`, retrying the optimistic-concurrency 409.
   * The head is always read with the owner's raw view — an edge principal's
   * `GET …/events` is the filtered projection and can under-report it. */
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

  /** A durable, human-authored line from BOTH humans, so both hold a live lease
   * at the next read/vote (the proposal denominator, FR-030). */
  async function touchBothHumans(label: string): Promise<void> {
    await postEventAs(token, 'chat.message', { text: `owner here (${label})` });
    await postEventAs(edgeToken, 'chat.message', { text: `guest here (${label})` });
  }

  async function governance(): Promise<GovernanceProjection> {
    return (await request(server).get(`${base()}/governance`).set(auth()).expect(200)).body as GovernanceProjection;
  }

  const findingItem = (view: GovernanceProjection, seq: number): ContextItem | undefined =>
    view.items.find((i) => i.kind === 'finding' && i.anchorSeq === seq);
  const proposalItem = (view: GovernanceProjection, id: string): ContextItem | undefined =>
    view.items.find((i) => i.kind === 'proposal' && i.ref.kind === 'proposal' && i.ref.proposalId === id);

  async function voteProposal(asToken: string, position: 'support' | 'oppose', key: string, reason?: string) {
    return request(server)
      .post(`${base()}/edge/proposals/${proposalId}/vote`)
      .set(bearer(asToken))
      .send({ position, idempotencyKey: key, ...(reason ? { reason } : {}) })
      .expect(201);
  }

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false'; // keep the timeline deterministic
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'gov-vote-flow-owner@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Governance Vote Flow', slug }).expect(201);
    await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
    await request(server).put(`/o/${slug}/guest-join`).set(auth()).send({ guestJoinEnabled: true }).expect(200);

    // DECLARED, the web's own flow (see governance-view.integration-spec.ts).
    const created = await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201);
    incidentId = created.body.id as string;
    await postEventAs(token, 'incident.opened', { title: 'CloudFront 5xx spike', severity: 'sev2' });
    ownerActorId = String((await timeline()).find((e) => e.type === 'incident.opened')?.actorId ?? '');
    expect(ownerActorId).not.toBe('');

    // The second human: a guest through a redeemed share link, and the agent
    // session bound to them — exactly what an Edge daemon holds.
    const link = await request(server).post(`${base()}/edge/share-link`).set(auth()).send({}).expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({ guestDisplayName: 'Dana (guest)' }).expect(201);
    edgeToken = redeemed.body.token as string;
    guestSubject = subjectOf(edgeToken);
    const joined = await request(server).post(`${base()}/edge/join`).set(bearer(edgeToken)).send({ edgeAgentLabel: 'Claude Code' }).expect(201);
    agentInstanceId = joined.body.agentInstanceId as string;

    // The agent session stages finding A with its stated confidence.
    const staged = await request(server)
      .post(`${base()}/claims`)
      .set(bearer(edgeToken))
      .send({ claimClass: 'observation', statement: FINDING_A, confidence: 0.7, agentInstanceId });
    if (staged.status !== 202) throw new Error(`stage → ${staged.status}: ${JSON.stringify(staged.body)} ${staged.text.slice(0, 500)}`);
    findingASeq = staged.body.claimSeq as number;
  }, 300_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  it('an agent-staged finding is waiting with its stated confidence and no positions', async () => {
    const view = await governance();
    const item = findingItem(view, findingASeq);
    expect(item).toBeDefined();
    expect(item!.state).toBe('waiting');
    expect(item!.statedConfidence).toBe(0.7);
    expect(item!.positions).toEqual([]);
    expect(item!.entry).toBeUndefined();
    // proposed by the agent, on behalf of its investigator — labeled as such
    expect(item!.proposer.kind).toBe('agent');
    expect(item!.proposer.agentLabel).toBe('Claude Code');
    expect(item!.proposer.humanActorId).toBe(guestSubject);
    expect(view.status.waiting).toBe(1);
    expect(view.status.inContext).toBe(0);
  });

  it("a second member's corroboration with a reason moves it into the main context with its trail", async () => {
    await request(server)
      .post(`${base()}/claims/${findingASeq}/position`)
      .set(auth())
      .send({ position: 'corroborate', reason: CORROBORATION_REASON })
      .expect(202);

    const view = await governance();
    const item = findingItem(view, findingASeq)!;
    expect(item.state).toBe('in-context');
    expect(item.statedConfidence).toBe(0.7);
    expect(item.derivedLevel).toBeDefined();
    expect(typeof item.derivedLevel).toBe('string');

    expect(item.entry).toBeDefined();
    expect(item.entry!.reason).toBe('bar-met');
    expect(item.entry!.at).toBeTruthy();
    expect(item.entry!.atSeq).toBeGreaterThan(findingASeq);
    expect(item.entry!.requiredBar.kind).toBe('corroboration');
    // the corroborator, with their reason — and the author is not among them
    expect(item.entry!.contributions).toHaveLength(1);
    const c = item.entry!.contributions[0]!;
    expect(c.by.humanActorId).toBe(ownerActorId);
    expect(c.position).toBe('support');
    expect(c.reason).toBe(CORROBORATION_REASON);
    expect(c.by.displayName.length).toBeGreaterThan(0);
    expect(c.by.displayName).not.toBe(ownerActorId);
    expect(item.positions).toEqual(item.entry!.contributions);
    expect(item.tally).toMatchObject({ for: 1, against: 0, required: 1, humanFor: 1 });

    expect(view.status.inContext).toBe(1);
    expect(view.status.waiting).toBe(0);
    expect(view.status.lastChangeSeq).toBe(item.entry!.atSeq);
    expect(view.transitions.some((t) => t.kind === 'entered' && t.item?.kind === 'finding' && t.item.seq === findingASeq)).toBe(true);
  });

  it('the waiting list is ordered by closeness to decision: a proposal at 1 of 2 precedes a finding at 0', async () => {
    // A finding nobody has touched (0 corroborations)…
    const stagedB = await request(server)
      .post(`${base()}/claims`)
      .set(auth())
      .send({ claimClass: 'causal', statement: FINDING_B })
      .expect(202);
    findingBSeq = stagedB.body.claimSeq as number;

    // …and a proposal the agent opens, with its own evidence attached.
    const opened = await request(server)
      .post(`${base()}/edge/proposals?agentInstanceId=${agentInstanceId}`)
      .set(bearer(edgeToken))
      .send({ statement: PROPOSAL, subject: 'cloudfront/origin', idempotencyKey: 'gov-flow-proposal-1' })
      .expect(201);
    proposalId = opened.body.proposalId as string;
    await request(server)
      .post(`${base()}/edge/proposals/${proposalId}/signal?agentInstanceId=${agentInstanceId}`)
      .set(bearer(edgeToken))
      .send({ position: 'support', confidence: 0.8, examinedArtifacts: ['cloudfront/access-log'], reason: '502s stop at the rollback boundary', idempotencyKey: 'gov-flow-signal-1' })
      .expect(201);

    // One human vote of the two the room needs.
    await touchBothHumans('before first vote');
    const first = await voteProposal(token, 'support', 'gov-flow-vote-owner-1', 'matches the access log');
    expect(first.body.proposalState).toBe('open');
    expect(first.body.replacedPosition).toBeUndefined();

    const view = await governance();
    const waiting = view.items.filter((i) => i.state === 'waiting');
    expect(waiting.map((i) => i.kind)).toEqual(['proposal', 'finding']);
    expect(waiting[0]!.ref).toMatchObject({ kind: 'proposal', proposalId });
    expect(waiting[1]!.anchorSeq).toBe(findingBSeq);
    expect(waiting[0]!.closenessToDecision).toBeGreaterThan(waiting[1]!.closenessToDecision);
    expect(waiting[1]!.closenessToDecision).toBe(0);

    const p = waiting[0]!;
    expect(p.bar).toEqual({ kind: 'majority', joinedHumans: 2, required: 2 });
    expect(p.tally).toMatchObject({ for: 1, against: 0, required: 2, humanFor: 1, humanAgainst: 0 });
    expect(p.closenessToDecision).toBe(0.5);
    // the agent's evidence, shown separately from human votes
    expect(p.signals).toHaveLength(1);
    expect(p.signals[0]).toMatchObject({ position: 'support', confidence: 0.8, examinedArtifacts: ['cloudfront/access-log'] });
    expect(p.signals[0]!.by.kind).toBe('agent');
    expect(p.statedConfidence).toBe(0.8);
    expect(p.positions).toHaveLength(1);
    expect(p.positions[0]!.by.humanActorId).toBe(ownerActorId);
    expect(p.positions[0]!.position).toBe('support');
    expect(p.positions[0]!.reason).toBe('matches the access log');
    // proposed by the agent on behalf of its investigator
    expect(p.proposer.kind).toBe('agent');
    expect(p.proposer.agentLabel).toBe('Claude Code');
    expect(p.statement).toBe(PROPOSAL);
    // the whole view carries display names, never raw ids, for every actor
    for (const item of view.items) {
      expect(item.proposer.displayName).not.toMatch(/^guest:|^[0-9a-f]{8}-[0-9a-f]{4}-/);
      for (const pos of item.positions) expect(pos.by.displayName).not.toMatch(/^guest:|^[0-9a-f]{8}-[0-9a-f]{4}-/);
    }
    expect(view.status.waiting).toBe(2);
    expect(view.status.inContext).toBe(1);
  });

  it('FR-008: a repeat vote by the same human with the opposite position REPLACES the earlier one', async () => {
    // Every write first, then the assertions — so the deciding-vote case below
    // stands on its own even if a read-side assertion here fails.
    await touchBothHumans('before re-vote');
    const flipped = await voteProposal(token, 'oppose', 'gov-flow-vote-owner-2', 'second look: the rollback predates the spike');
    const afterFlip = proposalItem(await governance(), proposalId)!;
    // …and back again, so the owner's LIVE position is `support` for the next case.
    const back = await voteProposal(token, 'support', 'gov-flow-vote-owner-3', 'ok, the timestamps line up after all');
    const afterBack = proposalItem(await governance(), proposalId)!;

    // the write path knows it replaced a position…
    expect(flipped.body.replacedPosition).toBe('support');
    expect(flipped.body.proposalState).toBe('open');
    expect(back.body.replacedPosition).toBe('oppose');
    expect(back.body.proposalState).toBe('open');

    // …and the tally reads one vote from this human, the latest
    expect(afterFlip.state).toBe('waiting');
    expect(afterFlip.tally).toMatchObject({ for: 0, against: 1, humanFor: 0, humanAgainst: 1 });
    expect(afterBack.tally).toMatchObject({ for: 1, against: 0, humanFor: 1, humanAgainst: 0 });
    // the agent's signal is untouched by the human's change of mind
    expect(afterFlip.signals).toHaveLength(1);

    // FR-008 / US1 scenario 4: "their earlier vote is replaced, not added" —
    // ONE entry in `positions` for this human, carrying the new position.
    const ownerAfterFlip = afterFlip.positions.filter((pos) => pos.by.humanActorId === ownerActorId);
    expect(ownerAfterFlip).toHaveLength(1);
    expect(ownerAfterFlip[0]!.position).toBe('oppose');
    expect(ownerAfterFlip[0]!.reason).toBe('second look: the rollback predates the spike');
    expect(afterFlip.positions).toHaveLength(1);
    const ownerAfterBack = afterBack.positions.filter((pos) => pos.by.humanActorId === ownerActorId);
    expect(ownerAfterBack).toHaveLength(1);
    expect(ownerAfterBack[0]!.position).toBe('support');
    expect(afterBack.positions).toHaveLength(1);
  });

  it('two human votes accept the proposal; the signal stays under signals and never counts toward the bar', async () => {
    await touchBothHumans('before deciding vote');
    const second = await voteProposal(edgeToken, 'support', 'gov-flow-vote-guest-1', 'agree, roll back');
    expect(second.body.proposalState).toBe('accepted');

    const view = await governance();
    const p = proposalItem(view, proposalId)!;
    expect(p.state).toBe('in-context');
    expect(p.ref.kind === 'proposal' && p.ref.decidedAtSeq !== undefined).toBe(true);
    expect(p.anchorSeq).toBe((p.ref as { decidedAtSeq?: number }).decidedAtSeq);

    // one signal, two human positions, and never the one in the other
    expect(p.signals).toHaveLength(1);
    expect(p.signals[0]!.by.kind).toBe('agent');
    expect(p.positions).toHaveLength(2);
    for (const pos of p.positions) {
      expect(pos.position).toBe('support');
      expect(pos.by.kind).not.toBe('agent');
    }
    expect(p.positions.map((pos) => pos.by.humanActorId).sort()).toEqual([ownerActorId, guestSubject].sort());
    expect(p.positions.some((pos) => pos.by.agentLabel !== undefined)).toBe(false);
    expect(p.tally).toMatchObject({ for: 2, against: 0, required: 2, humanFor: 2, humanAgainst: 0 });

    // the entry trail names the bar it met and the two who voted it in
    expect(p.entry).toBeDefined();
    expect(p.entry!.reason).toBe('majority');
    expect(p.entry!.atSeq).toBe(p.anchorSeq);
    expect(p.entry!.requiredBar).toEqual({ kind: 'majority', joinedHumans: 2, required: 2 });
    expect(p.entry!.snapshot).toMatchObject({ joinedHumanCount: 2, required: 2, humanFor: 2, humanAgainst: 0 });
    expect(p.entry!.contributions).toHaveLength(2);
    expect(p.entry!.verifiedBy).toEqual([]);

    // status + ordering: two in context (newest entry first), one still waiting
    expect(view.status.inContext).toBe(2);
    expect(view.status.waiting).toBe(1);
    expect(view.status.removed).toBe(0);
    expect(view.items.map((i) => i.state)).toEqual(['waiting', 'in-context', 'in-context']);
    expect(view.items[1]!.ref).toMatchObject({ kind: 'proposal', proposalId });
    expect(view.items[2]!.anchorSeq).toBe(findingASeq);
    expect(view.status.lastChangeSeq).toBe(p.entry!.atSeq);
    expect(view.transitions.some((t) => t.kind === 'entered' && t.item?.kind === 'proposal' && t.item.proposalId === proposalId)).toBe(true);
  });
});
