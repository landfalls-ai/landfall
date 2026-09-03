// governance-history.integration-spec.ts — US2 of Main-Context Governance
// Visibility (specs/20260903-101046-shared-context-governance, T034): the
// history every item carries, read back through `GET …/governance` over real
// HTTP against a real Postgres.
//
// Two humans (the owner and a guest through a redeemed share link) and one
// edge agent bound to the guest — `governance-view.integration-spec.ts`'s
// setup, for the reason it records.
//
// What it proves, in order:
//   • a finding admitted through a corroboration and a successful platform
//     verification shows its entry time, the bar it met, the one corroborator
//     (the author excluded), the verification with who performed it, and the
//     proposer (US2 scenario 1);
//   • a proposal rejected by a majority against is listed as `rejected` with
//     every vote and its reason (US2 scenario 2);
//   • a finding its author withdrew is listed as `withdrawn` with `statement ''`
//     and `positions []` — considered, not admitted, content not exposed
//     (US2 scenario 2, FR-012);
//   • FR-013: the history is a pure fold over the incident's own record — a
//     second request returns a deep-equal view.
//
// ⚠️ THE `claim.verified` HERE IS APPENDED RAW, and this is deliberate rather
// than a shortcut. `POST …/claims/:seq/verify` re-resolves the claim's
// `descriptorRef` through `SignalsService` + `buildLiveDataPorts` against a
// real signals tenant, and no integration spec in this suite stubs that port —
// `admission.integration-spec.ts` has no verify case (it injects agent
// corroborations raw for the same reason: no HTTP surface in the stack under
// test produces them). So the event is written through the shipped
// `POST …/events` route with exactly the payload `verifiedEvent()` builds
// (`libs/vetting/src/events.ts`: `base(VERIFICATION_ACTOR, at)` + `claimSeq`,
// `outcome`, `descriptorRef`, `detail`). What is under test is the FOLD of that
// event into the history, which is the same whichever writer appended it.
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

describe('governance history — entry trails, rejected and withdrawn items, pure fold (T034, US2)', () => {
  jest.setTimeout(300_000);

  const slug = 'gov-history';
  const ADMITTED = 'origin pool unhealthy on 3 hosts';
  const WITHDRAWN = 'SENSITIVE: retracted before anyone saw it';
  const PROPOSAL = 'fail the eu-west-1 origin out of the pool';
  const DESCRIPTOR_REF = 'metrics:cloudfront/5xx-rate';
  const CORROBORATION_REASON = 'confirmed from the LB health panel';
  const OWNER_OPPOSE_REASON = 'eu-west-1 is the only healthy region left';
  const GUEST_OPPOSE_REASON = 'agree with the owner, that would take us fully down';

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  let incidentId: string;
  let edgeToken: string;
  let guestSubject: string;
  let agentInstanceId: string;
  let ownerActorId: string;
  let admittedSeq: number;
  let verifiedSeq: number;
  let withdrawnSeq: number;
  let proposalId: string;

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const auth = () => bearer(token);
  const base = () => `/o/${slug}/incidents/${incidentId}`;

  async function timeline(): Promise<TimelineEvent[]> {
    return (await request(server).get(`${base()}/events`).set(auth()).expect(200)).body as TimelineEvent[];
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

  /** Both humans hold a live lease at the next vote (FR-030's denominator). */
  async function touchBothHumans(label: string): Promise<void> {
    await postEventAs(token, 'chat.message', { text: `owner here (${label})` });
    await postEventAs(edgeToken, 'chat.message', { text: `guest here (${label})` });
  }

  async function governance(asToken = token): Promise<GovernanceProjection> {
    return (await request(server).get(`${base()}/governance`).set(bearer(asToken)).expect(200)).body as GovernanceProjection;
  }

  const findingItem = (view: GovernanceProjection, seq: number): ContextItem | undefined =>
    view.items.find((i) => i.kind === 'finding' && i.anchorSeq === seq);
  const proposalItem = (view: GovernanceProjection, id: string): ContextItem | undefined =>
    view.items.find((i) => i.kind === 'proposal' && i.ref.kind === 'proposal' && i.ref.proposalId === id);

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'gov-history-owner@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Governance History', slug }).expect(201);
    await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
    await request(server).put(`/o/${slug}/guest-join`).set(auth()).send({ guestJoinEnabled: true }).expect(200);

    const created = await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201);
    incidentId = created.body.id as string;
    await postEventAs(token, 'incident.opened', { title: 'CloudFront 5xx spike', severity: 'sev2' });
    ownerActorId = String((await timeline()).find((e) => e.type === 'incident.opened')?.actorId ?? '');
    expect(ownerActorId).not.toBe('');

    const link = await request(server).post(`${base()}/edge/share-link`).set(auth()).send({}).expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({ guestDisplayName: 'Dana (guest)' }).expect(201);
    edgeToken = redeemed.body.token as string;
    guestSubject = subjectOf(edgeToken);
    const joined = await request(server).post(`${base()}/edge/join`).set(bearer(edgeToken)).send({ edgeAgentLabel: 'Claude Code' }).expect(201);
    agentInstanceId = joined.body.agentInstanceId as string;

    // ── the admitted finding: agent stages, owner corroborates, platform verifies
    const staged = await request(server)
      .post(`${base()}/claims`)
      .set(bearer(edgeToken))
      .send({ claimClass: 'observation', statement: ADMITTED, descriptorRef: DESCRIPTOR_REF, confidence: 0.6, agentInstanceId })
      .expect(202);
    admittedSeq = staged.body.claimSeq as number;
    await request(server)
      .post(`${base()}/claims/${admittedSeq}/position`)
      .set(auth())
      .send({ position: 'corroborate', reason: CORROBORATION_REASON })
      .expect(202);
    // `verifiedEvent({claimSeq, outcome, descriptorRef, detail}, at)`'s exact
    // payload — see the file header for why it is appended raw.
    verifiedSeq = await postEventAs(token, 'claim.verified', {
      humanActorId: '',
      agentInstanceId: 'verification-service',
      displayName: 'Verification Service',
      kind: 'agent',
      at: new Date().toISOString(),
      claimSeq: admittedSeq,
      outcome: 'succeeded',
      descriptorRef: DESCRIPTOR_REF,
      detail: 'descriptor resolved: 1 series, 12 points',
    });

    // ── the rejected proposal: opened by the agent, voted down by both humans
    const opened = await request(server)
      .post(`${base()}/edge/proposals?agentInstanceId=${agentInstanceId}`)
      .set(bearer(edgeToken))
      .send({ statement: PROPOSAL, subject: 'cloudfront/origin-eu-west-1', idempotencyKey: 'gov-history-proposal-1' })
      .expect(201);
    proposalId = opened.body.proposalId as string;
    await touchBothHumans('before the votes');
    const v1 = await request(server)
      .post(`${base()}/edge/proposals/${proposalId}/vote`)
      .set(auth())
      .send({ position: 'oppose', reason: OWNER_OPPOSE_REASON, idempotencyKey: 'gov-history-vote-owner-1' })
      .expect(201);
    expect(v1.body.proposalState).toBe('open');
    const v2 = await request(server)
      .post(`${base()}/edge/proposals/${proposalId}/vote`)
      .set(bearer(edgeToken))
      .send({ position: 'oppose', reason: GUEST_OPPOSE_REASON, idempotencyKey: 'gov-history-vote-guest-1' })
      .expect(201);
    expect(v2.body.proposalState).toBe('rejected');

    // ── the withdrawn finding: staged and retracted by its author
    const stagedW = await request(server)
      .post(`${base()}/claims`)
      .set(auth())
      .send({ claimClass: 'directive', statement: WITHDRAWN })
      .expect(202);
    withdrawnSeq = stagedW.body.claimSeq as number;
    await request(server).post(`${base()}/claims/${withdrawnSeq}/withdraw`).set(auth()).send({}).expect(202);
  }, 300_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  it('an admitted finding carries its entry time, bar, corroborator, verification and proposer', async () => {
    const view = await governance();
    const item = findingItem(view, admittedSeq);
    expect(item).toBeDefined();
    expect(item!.state).toBe('in-context');
    expect(item!.statement).toBe(ADMITTED);
    expect(item!.statedConfidence).toBe(0.6);

    // the proposer: the agent, on behalf of its investigator
    expect(item!.proposer.kind).toBe('agent');
    expect(item!.proposer.agentLabel).toBe('Claude Code');
    expect(item!.proposer.humanActorId).toBe(guestSubject);
    expect(item!.proposer.displayName.length).toBeGreaterThan(0);
    expect(item!.proposedAt).toBeTruthy();

    // the entry trail
    const entry = item!.entry;
    expect(entry).toBeDefined();
    expect(entry!.reason).toBe('bar-met');
    expect(entry!.at).toBeTruthy();
    expect(entry!.atSeq).toBeGreaterThan(admittedSeq);
    expect(entry!.requiredBar).toMatchObject({ kind: 'corroboration', corroborators: 1, requireHuman: true });
    // ONE contribution — the corroborator; the author is excluded
    expect(entry!.contributions).toHaveLength(1);
    expect(entry!.contributions[0]).toMatchObject({ position: 'support', reason: CORROBORATION_REASON });
    expect(entry!.contributions[0]!.by.humanActorId).toBe(ownerActorId);
    expect(entry!.contributions[0]!.by.kind).toBe('member');
    expect(entry!.contributions[0]!.at).toBeTruthy();
    expect(entry!.overriddenBy).toBeUndefined();

    // the verification: who performed it, how it went, when
    expect(item!.verifications).toHaveLength(1);
    expect(item!.verifications[0]).toMatchObject({
      outcome: 'succeeded',
      descriptorRef: DESCRIPTOR_REF,
      detail: 'descriptor resolved: 1 series, 12 points',
      by: 'verification-service',
    });
    expect(item!.verifications[0]!.at).toBeTruthy();
    expect(entry!.verifiedBy).toEqual(item!.verifications);
    // the raw event landed where the fold read it from
    const tl = await timeline();
    expect(tl.find((e) => e.seq === verifiedSeq)?.type).toBe('claim.verified');

    expect(view.transitions.some((t) => t.kind === 'entered' && t.item?.kind === 'finding' && t.item.seq === admittedSeq)).toBe(true);
  });

  it('a proposal rejected by a majority against is listed as rejected with every vote and reason', async () => {
    const view = await governance();
    const p = proposalItem(view, proposalId);
    expect(p).toBeDefined();
    expect(p!.state).toBe('rejected');
    expect(p!.statement).toBe(PROPOSAL);
    expect(p!.entry).toBeUndefined();
    expect(p!.ref.kind === 'proposal' && typeof p!.ref.decidedAtSeq === 'number').toBe(true);

    expect(p!.positions).toHaveLength(2);
    for (const pos of p!.positions) {
      expect(pos.position).toBe('oppose');
      expect(pos.by.kind).not.toBe('agent');
      expect(pos.at).toBeTruthy();
    }
    expect(p!.positions.map((pos) => pos.by.humanActorId).sort()).toEqual([ownerActorId, guestSubject].sort());
    expect(p!.positions.map((pos) => pos.reason).sort()).toEqual([OWNER_OPPOSE_REASON, GUEST_OPPOSE_REASON].sort());
    expect(p!.tally).toMatchObject({ for: 0, against: 2, required: 2, humanFor: 0, humanAgainst: 2 });
    expect(p!.bar).toEqual({ kind: 'majority', joinedHumans: 2, required: 2 });
    expect(p!.signals).toEqual([]);
    expect(p!.proposer.kind).toBe('agent');

    const rejected = view.transitions.find((t) => t.kind === 'rejected');
    expect(rejected).toBeDefined();
    expect(rejected!.item).toMatchObject({ kind: 'proposal', proposalId });
    expect(rejected!.seq).toBe((p!.ref as { decidedAtSeq?: number }).decidedAtSeq);
    // a rejection is not a main-context change
    expect(view.status.inContext).toBe(1);
    expect(view.status.removed).toBe(0);
  });

  it('a withdrawn finding is listed as withdrawn, by its author, with no statement and no positions', async () => {
    const view = await governance();
    const w = findingItem(view, withdrawnSeq);
    expect(w).toBeDefined();
    expect(w!.state).toBe('withdrawn');
    expect(w!.statement).toBe('');
    expect(w!.positions).toEqual([]);
    expect(w!.entry).toBeUndefined();
    expect(w!.proposer.humanActorId).toBe(ownerActorId);
    expect(w!.proposer.kind).toBe('member');
    expect(JSON.stringify(view)).not.toContain('SENSITIVE');

    const withdrawn = view.transitions.find((t) => t.kind === 'withdrawn');
    expect(withdrawn).toBeDefined();
    expect(withdrawn!.item).toMatchObject({ kind: 'finding', seq: withdrawnSeq });
    expect(view.status.waiting).toBe(0);
    // ordering: in-context, then rejected, then withdrawn (contracts/governance-view.md)
    expect(view.items.map((i) => i.state)).toEqual(['in-context', 'rejected', 'withdrawn']);
  });

  it('FR-013: the history is a pure fold — a second request returns a deep-equal view', async () => {
    const first = await governance();
    const second = await governance();
    expect(second).toEqual(first);
    // and the same fold serves the guest's edge session
    const asGuest = await governance(edgeToken);
    expect(asGuest.items).toEqual(first.items);
    expect(asGuest.transitions).toEqual(first.transitions);
    expect(asGuest.headSeq).toBe(first.headSeq);
    // the head is the timeline's head, exactly
    const tl = await timeline();
    expect(first.headSeq).toBe(Math.max(...tl.map((e) => e.seq ?? 0)));
  });
});
