// governance-removal.integration-spec.ts — US4 of Main-Context Governance
// Visibility (specs/20260903-101046-shared-context-governance, T044): an item
// that was IN the main context is flagged and voted out, the removal is visible
// with who flagged it, who voted it down and why, the agent that had it loses
// it, and a restore brings it back with the removal kept in its history.
//
// Two humans (the owner and a guest through a redeemed share link) and one
// edge agent bound to the guest — `governance-view.integration-spec.ts`'s
// setup. The finding is staged by the OWNER and corroborated by the GUEST, so
// that (a) the guest's agent sees the `claim.staged` row in its delta as
// somebody else's substantive event — `classifyDelta` files the viewer's own
// events under `routineCount`, never `items`, so an agent-staged claim could
// never show the row going away — and (b) the flag comes from a participant
// who is NOT the author, since a self-flag is feature 029's self-retraction
// and quarantines without a vote.
//
// What it proves, in order:
//   • `POST …/vetting/flag` on a `claim.staged` seq is allowed (FLAGGABLE_TYPES
//     widened, research R2);
//   • a concur vote on it WITHOUT a reason is refused with 400 and a message
//     saying a reason is required;
//   • two concur votes with reasons from two humans quarantine it (feature
//     029's default quorum: threshold 2, min voters 2, at least one human);
//   • the governance view shows it `removed`, `status.removed 1`, with
//     `removals[0]` naming the flagger, both voters' reasons and the seq it
//     left at (US4 scenarios 1–2) — its entry trail retained;
//   • the joined agent's `GET …/edge/context/delta` no longer carries the row;
//   • `POST …/vetting/restore` returns it to `in-context` and `removals[0]`
//     gains `restored` (US4 scenario 3);
//   • the identical flow on an ACCEPTED proposal's `proposal.decided` seq.
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';
import type { FrameDelta } from '@landfall/context-frame';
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

describe('governance removal — flag, vote out with reasons, agent delta, restore (T044, US4)', () => {
  jest.setTimeout(300_000);

  const slug = 'gov-removal';
  const FINDING = 'origin pool unhealthy on 3 hosts';
  const PROPOSAL = 'roll the origin back to the 13:50 build';
  const CORROBORATION_REASON = 'confirmed from the LB health panel';
  const FLAG_REASON = 'that panel was the wrong region';
  const OWNER_VOTE_REASON = 'confirmed wrong region on the LB';
  const GUEST_VOTE_REASON = 'agree, eu-west-1 not us-east-1';
  const RESTORE_REASON = 'the region filter was reset; the hosts really are unhealthy';
  const PROPOSAL_FLAG_REASON = 'the 13:50 build has the same regression';
  const PROPOSAL_OWNER_VOTE_REASON = 'bisected: regression landed at 13:40';
  const PROPOSAL_GUEST_VOTE_REASON = 'confirmed from the deploy log';

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  let incidentId: string;
  let edgeToken: string;
  let guestSubject: string;
  let agentInstanceId: string;
  let ownerActorId: string;
  let findingSeq: number;
  let quarantinedAtSeq = 0;
  let proposalId: string;
  let proposalAnchorSeq: number;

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

  async function governance(): Promise<GovernanceProjection> {
    return (await request(server).get(`${base()}/governance`).set(auth()).expect(200)).body as GovernanceProjection;
  }

  /** The joined agent's own delta, from the beginning of time. */
  async function agentDelta(): Promise<FrameDelta> {
    return (
      await request(server)
        .get(`${base()}/edge/context/delta`)
        .query({ sinceVersion: 0, agentInstanceId })
        .set(bearer(edgeToken))
        .expect(200)
    ).body as FrameDelta;
  }

  const findingItem = (view: GovernanceProjection, seq: number): ContextItem | undefined =>
    view.items.find((i) => i.kind === 'finding' && i.anchorSeq === seq);
  const proposalItem = (view: GovernanceProjection, id: string): ContextItem | undefined =>
    view.items.find((i) => i.kind === 'proposal' && i.ref.kind === 'proposal' && i.ref.proposalId === id);

  const vetting = () => `${base()}/vetting`;

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'gov-removal-owner@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Governance Removal', slug }).expect(201);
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

    // Admit a finding: the OWNER stages, the GUEST (a human, no agent instance
    // named) corroborates — an observation needs one human corroborator.
    const staged = await request(server)
      .post(`${base()}/claims`)
      .set(auth())
      .send({ claimClass: 'observation', statement: FINDING, confidence: 0.75 });
    if (staged.status !== 202) throw new Error(`stage → ${staged.status}: ${JSON.stringify(staged.body)}`);
    findingSeq = staged.body.claimSeq as number;
    await request(server)
      .post(`${base()}/claims/${findingSeq}/position`)
      .set(bearer(edgeToken))
      .send({ position: 'corroborate', reason: CORROBORATION_REASON })
      .expect(202);
  }, 300_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  it('the finding is in the main context, and the joined agent has its row', async () => {
    const view = await governance();
    const item = findingItem(view, findingSeq);
    expect(item).toBeDefined();
    expect(item!.state).toBe('in-context');
    expect(item!.entry?.reason).toBe('bar-met');
    expect(item!.entry?.contributions).toHaveLength(1);
    expect(item!.entry?.contributions[0]?.by.humanActorId).toBe(guestSubject);
    expect(item!.removals).toEqual([]);
    expect(view.status).toMatchObject({ inContext: 1, waiting: 0, removed: 0 });

    const delta = await agentDelta();
    expect(delta.items.some((d) => d.type === 'claim.staged' && d.seq === findingSeq)).toBe(true);
  });

  it("flagging an admitted finding's claim.staged seq is allowed; a concur vote without a reason is refused", async () => {
    await request(server)
      .post(`${vetting()}/flag`)
      .set(bearer(edgeToken))
      .send({ targetSeq: findingSeq, targetKind: 'finding', reason: FLAG_REASON })
      .expect(202);

    const refused = await request(server).post(`${vetting()}/vote`).set(auth()).send({ targetSeq: findingSeq, stance: 'concur' });
    expect(refused.status).toBe(400);
    expect(String(refused.body.message)).toContain('reason is required');
    // nothing was recorded for the refused vote
    expect((await timeline()).filter((e) => e.type === 'context.voted')).toHaveLength(0);

    // still in context — a flag alone removes nothing
    const view = await governance();
    expect(findingItem(view, findingSeq)!.state).toBe('in-context');
    expect(view.status.removed).toBe(0);
  });

  it('two concur votes with reasons from two humans remove it, with the trail the main window shows', async () => {
    await request(server)
      .post(`${vetting()}/vote`)
      .set(auth())
      .send({ targetSeq: findingSeq, stance: 'concur', reason: OWNER_VOTE_REASON })
      .expect(202);
    const deciding = await request(server)
      .post(`${vetting()}/vote`)
      .set(bearer(edgeToken))
      .send({ targetSeq: findingSeq, stance: 'concur', reason: GUEST_VOTE_REASON })
      .expect(202);
    expect(deciding.body.state).toBe('quarantined');

    const view = await governance();
    const item = findingItem(view, findingSeq)!;
    expect(item.state).toBe('removed');
    expect(view.status.removed).toBe(1);
    expect(view.status.inContext).toBe(0);

    // how it left
    expect(item.removals).toHaveLength(1);
    const r = item.removals[0]!;
    expect(r.flaggedBy.humanActorId).toBe(guestSubject);
    expect(r.flaggedBy.kind).toBe('guest');
    expect(r.flaggedBy.displayName.length).toBeGreaterThan(0);
    expect(r.flaggedBy.displayName).not.toMatch(/^guest:/);
    expect(r.flagReason).toBe(FLAG_REASON);
    expect(r.flaggedAt).toBeTruthy();
    const concurs = r.votes.filter((v) => v.stance === 'concur');
    expect(concurs).toHaveLength(2);
    expect(concurs.map((v) => v.by.humanActorId).sort()).toEqual([ownerActorId, guestSubject].sort());
    expect(concurs.map((v) => v.reason).sort()).toEqual([OWNER_VOTE_REASON, GUEST_VOTE_REASON].sort());
    expect(r.quarantinedAt).toBeTruthy();
    expect(r.quarantinedAtSeq).toBeGreaterThan(0);
    expect(r.trigger).toBe('tally');
    expect(r.restored).toBeUndefined();
    quarantinedAtSeq = r.quarantinedAtSeq;
    // the materialized quarantine is what the seq points at
    const tl = await timeline();
    expect(tl.find((e) => e.seq === r.quarantinedAtSeq)?.type).toBe('context.quarantined');

    // …and how it entered is still there, in order (US4 scenario 2)
    expect(item.entry).toBeDefined();
    expect(item.entry!.reason).toBe('bar-met');
    expect(item.entry!.atSeq).toBeLessThan(r.quarantinedAtSeq);
    expect(item.entry!.contributions[0]?.reason).toBe(CORROBORATION_REASON);

    const kinds = view.transitions.filter((t) => t.item?.kind === 'finding' && t.item.seq === findingSeq).map((t) => t.kind);
    expect(kinds).toEqual(['entered', 'removed']);
    expect(view.status.lastChangeSeq).toBe(r.quarantinedAtSeq);
  });

  it("the joined agent's delta no longer carries the removed row", async () => {
    const delta = await agentDelta();
    expect(delta.items.some((d) => d.type === 'claim.staged' && d.seq === findingSeq)).toBe(false);
    expect(JSON.stringify(delta)).not.toContain(FINDING);
  });

  it('a restore returns it to the main context and records the restoration on the same removal', async () => {
    await request(server)
      .post(`${vetting()}/restore`)
      .set(auth())
      .send({ targetSeq: findingSeq, reason: RESTORE_REASON })
      .expect(202);

    const view = await governance();
    const item = findingItem(view, findingSeq)!;
    expect(item.state).toBe('in-context');
    expect(view.status.removed).toBe(0);
    expect(view.status.inContext).toBe(1);
    expect(item.removals).toHaveLength(1);
    const r = item.removals[0]!;
    expect(r.quarantinedAtSeq).toBe(quarantinedAtSeq);
    expect(r.restored).toBeDefined();
    expect(r.restored!.by.humanActorId).toBe(ownerActorId);
    expect(r.restored!.at).toBeTruthy();
    expect(r.restored!.atSeq).toBeGreaterThan(quarantinedAtSeq);
    const kinds = view.transitions.filter((t) => t.item?.kind === 'finding' && t.item.seq === findingSeq).map((t) => t.kind);
    expect(kinds).toEqual(['entered', 'removed', 'restored']);
    expect(view.status.lastChangeSeq).toBe(r.restored!.atSeq);

    // and the agent has it again
    const delta = await agentDelta();
    expect(delta.items.some((d) => d.type === 'claim.staged' && d.seq === findingSeq)).toBe(true);
  });

  it("the same flow on an accepted proposal's proposal.decided seq", async () => {
    // Accept a proposal: the agent opens it, both humans support it.
    const opened = await request(server)
      .post(`${base()}/edge/proposals?agentInstanceId=${agentInstanceId}`)
      .set(bearer(edgeToken))
      .send({ statement: PROPOSAL, subject: 'cloudfront/origin', idempotencyKey: 'gov-removal-proposal-1' })
      .expect(201);
    proposalId = opened.body.proposalId as string;
    await touchBothHumans('before the votes');
    await request(server)
      .post(`${base()}/edge/proposals/${proposalId}/vote`)
      .set(auth())
      .send({ position: 'support', reason: 'matches the access log', idempotencyKey: 'gov-removal-vote-owner-1' })
      .expect(201);
    const accepted = await request(server)
      .post(`${base()}/edge/proposals/${proposalId}/vote`)
      .set(bearer(edgeToken))
      .send({ position: 'support', reason: 'agree, roll back', idempotencyKey: 'gov-removal-vote-guest-1' })
      .expect(201);
    expect(accepted.body.proposalState).toBe('accepted');

    let view = await governance();
    let p = proposalItem(view, proposalId)!;
    expect(p.state).toBe('in-context');
    expect(p.ref.kind === 'proposal' && typeof p.ref.decidedAtSeq === 'number').toBe(true);
    proposalAnchorSeq = p.anchorSeq;
    expect(proposalAnchorSeq).toBe((p.ref as { decidedAtSeq?: number }).decidedAtSeq);
    expect((await timeline()).find((e) => e.seq === proposalAnchorSeq)?.type).toBe('proposal.decided');
    expect(view.status.inContext).toBe(2);

    // Flag the verdict, refuse the reasonless concur, vote it out with reasons.
    await request(server)
      .post(`${vetting()}/flag`)
      .set(auth())
      .send({ targetSeq: proposalAnchorSeq, reason: PROPOSAL_FLAG_REASON })
      .expect(202);
    const refused = await request(server).post(`${vetting()}/vote`).set(bearer(edgeToken)).send({ targetSeq: proposalAnchorSeq, stance: 'concur' });
    expect(refused.status).toBe(400);
    expect(String(refused.body.message)).toContain('reason is required');
    await request(server)
      .post(`${vetting()}/vote`)
      .set(auth())
      .send({ targetSeq: proposalAnchorSeq, stance: 'concur', reason: PROPOSAL_OWNER_VOTE_REASON })
      .expect(202);
    const deciding = await request(server)
      .post(`${vetting()}/vote`)
      .set(bearer(edgeToken))
      .send({ targetSeq: proposalAnchorSeq, stance: 'concur', reason: PROPOSAL_GUEST_VOTE_REASON })
      .expect(202);
    expect(deciding.body.state).toBe('quarantined');

    view = await governance();
    p = proposalItem(view, proposalId)!;
    expect(p.state).toBe('removed');
    expect(view.status.removed).toBe(1);
    expect(view.status.inContext).toBe(1); // the restored finding
    expect(p.removals).toHaveLength(1);
    const r = p.removals[0]!;
    expect(r.flaggedBy.humanActorId).toBe(ownerActorId);
    expect(r.flagReason).toBe(PROPOSAL_FLAG_REASON);
    const concurs = r.votes.filter((v) => v.stance === 'concur');
    expect(concurs).toHaveLength(2);
    expect(concurs.map((v) => v.by.humanActorId).sort()).toEqual([ownerActorId, guestSubject].sort());
    expect(concurs.map((v) => v.reason).sort()).toEqual([PROPOSAL_OWNER_VOTE_REASON, PROPOSAL_GUEST_VOTE_REASON].sort());
    expect(r.quarantinedAtSeq).toBeGreaterThan(proposalAnchorSeq);
    expect(r.trigger).toBe('tally');
    expect(r.restored).toBeUndefined();
    // the entry trail is retained alongside the removal
    expect(p.entry).toBeDefined();
    expect(p.entry!.reason).toBe('majority');
    expect(p.entry!.atSeq).toBe(proposalAnchorSeq);
    expect(p.positions).toHaveLength(2);
    const kinds = view.transitions.filter((t) => t.item?.kind === 'proposal' && t.item.proposalId === proposalId).map((t) => t.kind);
    expect(kinds).toEqual(['entered', 'removed']);
    expect(view.status.lastChangeSeq).toBe(r.quarantinedAtSeq);

    // the agent no longer sees the verdict either
    const delta = await agentDelta();
    expect(delta.items.some((d) => d.seq === proposalAnchorSeq)).toBe(false);
  });
});
