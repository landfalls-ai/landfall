// edge-vetting-quorum.integration-spec.ts — the #249 GATE (Testcontainers: real
// Postgres + NATS). Story #200's third acceptance criterion is that the quorum's
// structural invariants hold *from the edge path*, "against real controllers,
// not the pure lib" — so every assertion here goes through HTTP, with a real
// redeemed edge session, exactly as the bridge's tools do.
//
// That distinction is the whole point of this file. `libs/vetting`'s own suites
// already prove `quorum.ts` is correct; feature 029's integration suite proves
// the endpoints work — but it fakes the agent's vote by POSTing a raw
// `context.voted` event with `kind: 'agent'` onto the timeline
// (vetting.integration-spec.ts:145), because before this change there was no way
// for an agent to reach the controller AS an agent. Everything in between the
// HTTP body and the pure fold was therefore untested, and that is exactly where
// the defect lived: an edge session passed both guards and was attributed to the
// HUMAN who owns it, so an agent's vote arrived at a correct quorum wearing
// `kind: 'member'` — counting toward the very human requirement that is supposed
// to make "agents alone can never decide" structural.
//
// What it covers:
//   • an edge session is accepted on the vetting + claims write endpoints, and
//     is refused on another incident's (the incident-scope pin)
//   • an agent's write is attributed {human · agentLabel} with kind 'agent'
//   • a flooding agent counts ONCE (distinct-actor tally, from the edge)
//   • agent votes alone never quarantine — a human's vote is what crosses it
//   • an agent corroborating its OWN staged claim counts for nothing
//   • a human override beats the tally
//   • an agent is refused on the human-only decisions (restore/override)
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

describe('edge agents in the room quorum (#249, story #200)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  /** The owning member's ordinary web session — and the one HUMAN voter here. */
  let token: string;
  const slug = 'edge-quorum-org';

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false'; // keep the timeline deterministic
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'edge-quorum-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth())
      .send({ name: 'Edge Quorum Org', slug })
      .expect(201);
    await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });
  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });

  async function openIncident(): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }

  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  /**
   * Bring a real edge agent into an incident exactly as the CLI does: mint the
   * agent share link with a member session, redeem the single-use ticket for an
   * incident-scoped edge token, then join with a label and keep the
   * SERVER-ISSUED instance id. Nothing here is fabricated — that is the point.
   */
  async function joinEdgeAgent(incidentId: string, label: string): Promise<{ edgeToken: string; agentInstanceId: string }> {
    const memberToken = token;
    const base = `/o/${slug}/incidents/${incidentId}/edge`;
    const link = await request(server).post(`${base}/share-link`).set(bearer(memberToken)).send({}).expect(201);
    // ⚠️ THE CODE, NOT A `?ticket=` QUERY PARAM (repaired 2026-09-01, T216).
    // `893d76c9` (on `dev`) moved `shareUrl` from
    // `.../agent?ticket=<jwt>` to a short opaque `<base>/j/<code>`, and
    // redemption moved with it to `POST /j/<code>/redeem`. This helper kept
    // parsing `?ticket=`, got `null`, and every case in this file died on
    // `400 ticket required` at the FIRST line of setup — nothing here was
    // ever reached. It went unnoticed because integration is
    // workflow_dispatch-only and never on the PR gate.
    //
    // Read through the SHIPPED short-link route rather than reaching into
    // `EdgeShortLinkStore`: the code→ticket hop is part of what an edge
    // client actually does, and a test that synthesized a ticket would stop
    // covering it.
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({}).expect(201);
    const edgeToken = redeemed.body.token as string;
    const joined = await request(server)
      .post(`${base}/join`)
      .set(bearer(edgeToken))
      .send({ edgeAgentLabel: label })
      .expect(201);
    return { edgeToken, agentInstanceId: joined.body.agentInstanceId as string };
  }

  /** Append a flaggable finding to the timeline (retrying the optimistic-concurrency seq). */
  async function postFinding(id: string, text: string): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const tl = await timeline(id);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${id}/events`)
        .set(auth())
        .send({ type: 'agent.finding', expectedSeq, payload: { text, humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' } });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postFinding → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error('postFinding: could not append after retries');
  }

  const vetting = (id: string) => `/o/${slug}/incidents/${id}/vetting`;
  const claimsPath = (id: string) => `/o/${slug}/incidents/${id}/claims`;

  async function vettingState(id: string, targetSeq: number) {
    const res = await request(server).get(vetting(id)).set(auth()).expect(200);
    return (res.body.items as Array<Record<string, unknown>>).find((i) => i.targetSeq === targetSeq);
  }
  async function claimOf(id: string, seq: number) {
    const res = await request(server).get(claimsPath(id)).set(auth()).expect(200);
    return (res.body.claims as Array<Record<string, unknown>>).find((c) => c.seq === seq);
  }

  // ---- acceptance + the incident-scope pin ---------------------------------

  it('accepts an edge session on the vetting and claims write endpoints, and refuses it on another incident', async () => {
    const incidentA = await openIncident();
    const incidentB = await openIncident();
    const { edgeToken, agentInstanceId } = await joinEdgeAgent(incidentA, 'Claude Code');
    const findingSeq = await postFinding(incidentA, 'origin is perfectly healthy');

    // accepted on its own incident...
    await request(server)
      .post(`${vetting(incidentA)}/flag`)
      .set(bearer(edgeToken))
      .send({ targetSeq: findingSeq, reason: 'origin returned 502 at that timestamp', agentInstanceId })
      .expect(202);
    await request(server)
      .post(claimsPath(incidentA))
      .set(bearer(edgeToken))
      .send({ claimClass: 'observation', statement: 'origin 502 rate rose at 14:02', agentInstanceId })
      .expect(202);

    // ...and refused on ANOTHER incident, before anything is written. The pin is
    // asserted in the application layer (SessionAuthGuard), which is what holds
    // on `dev` where RLS is inert.
    await request(server)
      .post(`${vetting(incidentB)}/flag`)
      .set(bearer(edgeToken))
      .send({ targetSeq: 0, reason: 'x', agentInstanceId })
      .expect(401);
    await request(server)
      .post(claimsPath(incidentB))
      .set(bearer(edgeToken))
      .send({ claimClass: 'observation', statement: 'y', agentInstanceId })
      .expect(401);

    const tlB = await timeline(incidentB);
    expect(tlB.filter((e) => e.type === 'context.flagged' || e.type === 'claim.staged')).toHaveLength(0);
  });

  it('attributes an agent write as {human · agentLabel} with kind "agent" — never as its owning human', async () => {
    const id = await openIncident();
    const { edgeToken, agentInstanceId } = await joinEdgeAgent(id, 'Claude Code');
    const findingSeq = await postFinding(id, 'the rollback is unrelated');

    await request(server)
      .post(`${vetting(id)}/flag`)
      .set(bearer(edgeToken))
      .send({ targetSeq: findingSeq, reason: 'the rollback landed 40s before the spike', agentInstanceId })
      .expect(202);

    const flagged = (await timeline(id)).find((e) => e.type === 'context.flagged');
    const payload = (flagged?.payload ?? {}) as Record<string, unknown>;
    expect(payload.kind).toBe('agent');
    expect(payload.agentInstanceId).toBe(agentInstanceId);
    expect(payload.edgeAgentLabel).toBe('Claude Code');
    // the human is still recorded — accountability — but is NOT what the vote is keyed on
    expect(typeof payload.humanActorId).toBe('string');
    expect(payload.humanActorId).not.toBe('');
    // and a display name, never a raw id (feature 024)
    expect(String(payload.displayName ?? '')).not.toBe('');
    expect(String(payload.displayName ?? '')).not.toBe(payload.humanActorId);
  });

  it('refuses an agentInstanceId that was never issued for this (human, incident)', async () => {
    const id = await openIncident();
    const { edgeToken } = await joinEdgeAgent(id, 'Claude Code');
    const findingSeq = await postFinding(id, 'a finding');
    await request(server)
      .post(`${vetting(id)}/flag`)
      .set(bearer(edgeToken))
      .send({ targetSeq: findingSeq, reason: 'x', agentInstanceId: '00000000-0000-4000-8000-000000000000' })
      .expect(400);
    expect((await timeline(id)).filter((e) => e.type === 'context.flagged')).toHaveLength(0);
  });

  // ---- the invariants, from the edge path ---------------------------------

  it('an agent flooding votes counts ONCE, and agent votes alone never quarantine', async () => {
    const id = await openIncident();
    const a = await joinEdgeAgent(id, 'Claude Code');
    const findingSeq = await postFinding(id, 'WRONG: origin is perfectly healthy');

    await request(server)
      .post(`${vetting(id)}/flag`)
      .set(bearer(a.edgeToken))
      .send({ targetSeq: findingSeq, reason: 'origin 502s are in the access log', agentInstanceId: a.agentInstanceId })
      .expect(202);

    // THE FLOOD: the same agent votes five times through the real endpoint.
    for (let i = 0; i < 5; i++) {
      await request(server)
        .post(`${vetting(id)}/vote`)
        .set(bearer(a.edgeToken))
        .send({ targetSeq: findingSeq, stance: 'concur', agentInstanceId: a.agentInstanceId })
        .expect(202);
    }

    // A SECOND agent instance also concurs — so the raw vote count is well past
    // the threshold and the DISTINCT-actor count is 2. Still no human among the
    // supporters, so it must not cross. (Two instances owned by the same member
    // is the sharper case: it is only the per-INSTANCE key that separates them,
    // and if both collapsed onto their owner the tally would read 1.)
    const b = await joinEdgeAgent(id, 'Codex');
    await request(server)
      .post(`${vetting(id)}/vote`)
      .set(bearer(b.edgeToken))
      .send({ targetSeq: findingSeq, stance: 'concur', agentInstanceId: b.agentInstanceId })
      .expect(202);

    let item = await vettingState(id, findingSeq);
    const tally = (item?.tally ?? {}) as Record<string, number> & { concurByKind: { human: number; agent: number } };
    expect(tally.concur).toBe(2); // six votes from two agents → two voters
    expect(tally.concurByKind.human).toBe(0);
    expect(tally.concurByKind.agent).toBe(2);
    expect(item?.state).not.toBe('quarantined');

    // A HUMAN concurring is what crosses it.
    await request(server)
      .post(`${vetting(id)}/vote`)
      .set(auth())
      .send({ targetSeq: findingSeq, stance: 'concur' })
      .expect(202);
    item = await vettingState(id, findingSeq);
    expect(item?.state).toBe('quarantined');
    expect((await timeline(id)).some((e) => e.type === 'context.quarantined')).toBe(true);
  });

  it("an agent's corroboration of its OWN staged claim counts for nothing", async () => {
    const id = await openIncident();
    const a = await joinEdgeAgent(id, 'Claude Code');

    const staged = await request(server)
      .post(claimsPath(id))
      .set(bearer(a.edgeToken))
      .send({ claimClass: 'causal', statement: 'the origin rollback caused the 5xx spike', agentInstanceId: a.agentInstanceId })
      .expect(202);
    const claimSeq = staged.body.claimSeq as number;
    expect(staged.body.state).toBe('staged');

    // the author corroborates itself, repeatedly
    for (let i = 0; i < 3; i++) {
      await request(server)
        .post(`${claimsPath(id)}/${claimSeq}/position`)
        .set(bearer(a.edgeToken))
        .send({ position: 'corroborate', reason: 'I am confident', agentInstanceId: a.agentInstanceId })
        .expect(202);
    }

    const claim = await claimOf(id, claimSeq);
    expect(claim?.state).toBe('staged');
    const outcome = (claim?.outcome ?? {}) as Record<string, unknown>;
    expect(outcome.admit).toBe(false);
    // and the shortfall still asks for what self-corroboration did not supply
    const missing = ((outcome.shortfall ?? {}) as Record<string, unknown>).missing as Record<string, unknown>;
    expect(missing.humanInChain === true || (missing.corroborators as number) > 0).toBe(true);
  });

  it('a human override beats the tally, and an agent cannot override or restore', async () => {
    const id = await openIncident();
    const a = await joinEdgeAgent(id, 'Claude Code');
    const findingSeq = await postFinding(id, 'a contested finding');

    await request(server)
      .post(`${vetting(id)}/flag`)
      .set(bearer(a.edgeToken))
      .send({ targetSeq: findingSeq, reason: 'contradicts the access log', agentInstanceId: a.agentInstanceId })
      .expect(202);
    await request(server)
      .post(`${vetting(id)}/vote`)
      .set(bearer(a.edgeToken))
      .send({ targetSeq: findingSeq, stance: 'concur', agentInstanceId: a.agentInstanceId })
      .expect(202);

    // The agent may take a position; it may NOT decide. Both human-only routes
    // refuse it — the guard is on the RESOLVED ACTOR, not on who can reach the
    // handler, which is what the controller headers used to (wrongly) assume.
    await request(server)
      .post(`${vetting(id)}/override`)
      .set(bearer(a.edgeToken))
      .send({ targetSeq: findingSeq, decision: 'quarantine', reason: 'mine', agentInstanceId: a.agentInstanceId })
      .expect(403);
    await request(server)
      .post(`${vetting(id)}/restore`)
      .set(bearer(a.edgeToken))
      .send({ targetSeq: findingSeq, reason: 'mine', agentInstanceId: a.agentInstanceId })
      .expect(403);
    expect((await timeline(id)).filter((e) => e.type === 'context.override' || e.type === 'context.restored')).toHaveLength(0);

    // A human overrides in the opposite direction of the tally and wins.
    await request(server)
      .post(`${vetting(id)}/override`)
      .set(auth())
      .send({ targetSeq: findingSeq, decision: 'quarantine', reason: 'confirmed wrong' })
      .expect(202);
    expect((await vettingState(id, findingSeq))?.state).toBe('quarantined');

    await request(server)
      .post(`${vetting(id)}/override`)
      .set(auth())
      .send({ targetSeq: findingSeq, decision: 'restore', reason: 'the log was misread' })
      .expect(202);
    expect((await vettingState(id, findingSeq))?.state).toBe('restored');
  });

  it('an agent may still withdraw its OWN claim — retracting is not deciding', async () => {
    const id = await openIncident();
    const a = await joinEdgeAgent(id, 'Claude Code');
    const staged = await request(server)
      .post(claimsPath(id))
      .set(bearer(a.edgeToken))
      .send({ claimClass: 'observation', statement: 'p99 rose at 14:02', agentInstanceId: a.agentInstanceId })
      .expect(202);
    const claimSeq = staged.body.claimSeq as number;

    await request(server)
      .post(`${claimsPath(id)}/${claimSeq}/withdraw`)
      .set(bearer(a.edgeToken))
      .send({ agentInstanceId: a.agentInstanceId })
      .expect(202);
    expect((await claimOf(id, claimSeq))?.state).toBe('withdrawn');
  });

  it('an edge session with NO agentInstanceId is still its human — a guest in a browser is not an agent', async () => {
    const id = await openIncident();
    const { edgeToken } = await joinEdgeAgent(id, 'Claude Code');
    const findingSeq = await postFinding(id, 'another finding');

    // The 021 agent link and the 037 human share link redeem to byte-identical
    // token shapes, so "edge-scoped ⇒ agent" would reclassify every human guest
    // as an agent and silently stop their vote counting as a human one. The
    // GRANT is the discriminator, and without one this is the human.
    await request(server)
      .post(`${vetting(id)}/flag`)
      .set(bearer(edgeToken))
      .send({ targetSeq: findingSeq, reason: 'no instance id supplied' })
      .expect(202);

    const flagged = (await timeline(id)).find((e) => e.type === 'context.flagged');
    expect((flagged?.payload as Record<string, unknown>).kind).toBe('member');
  });
});
