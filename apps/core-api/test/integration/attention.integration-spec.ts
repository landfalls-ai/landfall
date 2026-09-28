// attention.integration-spec.ts — the per-participant attention endpoint
// (story #203 / task #250) over the REAL controller, guards and RLS.
//
// The projection itself is exhaustively unit-tested against an injected clock in
// `libs/vetting/test/attention.spec.ts`. What can only be proven here is the
// wiring: that the route exists behind the same member gate as the rest of the
// vetting surface, that it reads the TENANT's real admission gate rather than
// the pure lib's permissive default, and that it answers for the CALLER —
// there is deliberately no way to ask for someone else's queue.
//
// Not covered here, and deliberately: the freshness/decay half. The shipped
// `incident` policy's window is 30 minutes, so exercising it against a live
// clock would mean either sleeping through it or mocking time inside a booted
// app. It is covered in the unit suite, where the clock is a parameter.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

interface AttentionBody {
  participant: { displayName: string; kind?: string };
  votesAwaited: Array<{ claimSeq: number; statement: string; authoredBy: string; authorIsAgent: boolean; positionsSoFar: number }>;
  flaggedOwnContext: Array<{ targetSeq: number; state: string; relation: string; reason: string }>;
  expiringClaims: Array<{ claimSeq: number }>;
  counts: { votesAwaited: number; flaggedOwnContext: number; expiringClaims: number; total: number };
  incidentOpen: boolean;
}

describe('per-participant attention (task #250)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  let outsiderToken: string;
  const slug = 'attention-org';

  beforeAll(async () => {
    // The PRODUCT switch; the tenant flag is turned on through the admin
    // endpoint below, so this suite exercises the conjunction of the two — and
    // with the gate genuinely ON, `votesAwaited` is a real answer.
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false'; // keep the timeline deterministic
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'attention-owner@example.com');
    outsiderToken = await onboardUser(stack.app, 'attention-outsider@example.com');
    await request(server).post('/onboarding/organizations').set(auth()).send({ name: 'Attention Org', slug }).expect(201);
    await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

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
  /** Append a raw event — used to inject an AGENT-authored claim and a
   * THIRD-PARTY flag, neither of which the owner's own HTTP surface can produce
   * (an agent acts through the edge bridge). Mirrors the retry the sibling
   * vetting/admission suites use against optimistic-concurrency conflicts. */
  async function postEvent(id: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const tl = await timeline(id);
      const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`/o/${slug}/incidents/${id}/events`).set(auth()).send({ type, expectedSeq: seq, payload });
      if (res.status === 201) return seq;
      if (res.status !== 409) throw new Error(`postEvent(${type}): got ${res.status} — ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting`);
  }
  async function attention(id: string, as = token): Promise<AttentionBody> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/vetting/attention`).set({ Authorization: `Bearer ${as}` }).expect(200))
      .body as AttentionBody;
  }

  it('is member-gated exactly like the rest of the vetting surface', async () => {
    const id = await openIncident();
    await request(server).get(`/o/${slug}/incidents/${id}/vetting/attention`).expect(401);
    const res = await request(server)
      .get(`/o/${slug}/incidents/${id}/vetting/attention`)
      .set({ Authorization: `Bearer ${outsiderToken}` });
    expect(res.status).toBeGreaterThanOrEqual(400); // never 200 for a non-member
  }, 60_000);

  it('is empty for a quiet room, and names the caller without exposing a raw id', async () => {
    const id = await openIncident();
    const a = await attention(id);

    expect(a.incidentOpen).toBe(true);
    expect(a.counts).toEqual({ votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 });
    expect(a.participant.displayName).toBeTruthy();
    // Feature 031's identity guardrail: a display name, never a raw id. The
    // owner's actor id is a uuid; nothing uuid-shaped may appear anywhere.
    expect(JSON.stringify(a)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  }, 60_000);

  it("(a) surfaces someone else's staged claim, and clears it once answered", async () => {
    const id = await openIncident();

    // An AGENT stages a claim. With the gate ON it sits in staging, awaiting a
    // position from a distinct participant — which is what should reach the owner.
    const claimSeq = await postEvent(id, 'claim.staged', {
      claimClass: 'causal',
      statement: 'the origin rollback at 14:02 caused the 5xx spike',
      humanActorId: '',
      agentInstanceId: 'edge-a1',
      displayName: 'Claude Code',
      kind: 'agent',
      at: new Date().toISOString(),
    });

    const before = await attention(id);
    const waiting = before.votesAwaited.find((v) => v.claimSeq === claimSeq);
    expect(waiting).toBeDefined();
    expect(waiting!).toMatchObject({ authoredBy: 'Claude Code', authorIsAgent: true, positionsSoFar: 0 });
    expect(before.counts.votesAwaited).toBe(1);

    // Taking a position discharges it — and nothing else appears in its place.
    await request(server)
      .post(`/o/${slug}/incidents/${id}/claims/${claimSeq}/position`)
      .set(auth())
      .send({ position: 'corroborate', reason: 'matches the deploy log' })
      .expect(202);

    const after = await attention(id);
    expect(after.votesAwaited.find((v) => v.claimSeq === claimSeq)).toBeUndefined();
    expect(after.counts.votesAwaited).toBe(0);
  }, 90_000);

  it("(a) never asks the caller to vote on a claim they staged themselves", async () => {
    const id = await openIncident();
    const r = await request(server)
      .post(`/o/${slug}/incidents/${id}/claims`)
      .set(auth())
      .send({ claimClass: 'causal', statement: 'my own theory' })
      .expect(202);
    const mine = r.body.claimSeq as number;

    const a = await attention(id);
    expect(a.votesAwaited.find((v) => v.claimSeq === mine)).toBeUndefined();
  }, 60_000);

  it('(b) surfaces the caller’s own finding once someone else flags it — without echoing its content', async () => {
    const id = await openIncident();
    const secret = 'ORIGIN_TOKEN=hunter2-do-not-echo';
    // Authored by the OWNER (the append attributes it to the session subject).
    const findingSeq = await postEvent(id, 'edge.finding', { text: `origin looked healthy ${secret}`, resource: 'origin/p99' });

    // Flagged by SOMEONE ELSE — a self-flag is a retraction, a different path.
    await postEvent(id, 'context.flagged', {
      targetSeq: findingSeq,
      targetKind: 'finding',
      reason: 'that panel is the staging cluster',
      humanActorId: 'u-someone-else',
      displayName: 'Dana',
      kind: 'member',
      at: new Date().toISOString(),
    });

    const a = await attention(id);
    expect(a.flaggedOwnContext).toHaveLength(1);
    expect(a.flaggedOwnContext[0]).toMatchObject({
      targetSeq: findingSeq,
      state: 'flagged',
      relation: 'authored',
      reason: 'that panel is the staging cluster',
    });

    // 029/034 hide flagged material from agent context and #198/#247 closed the
    // edge read that leaked it. This endpoint must not re-open that hole for the
    // one reader most likely to act on it.
    expect(JSON.stringify(a)).not.toContain(secret);
  }, 90_000);

  it('answers for the CALLER — a second member sees their own queue, not the owner’s', async () => {
    const id = await openIncident();
    const findingSeq = await postEvent(id, 'edge.finding', { text: 'owner-authored', resource: 'origin/p99' });
    await postEvent(id, 'context.flagged', {
      targetSeq: findingSeq,
      targetKind: 'finding',
      reason: 'wrong region',
      humanActorId: 'u-someone-else',
      displayName: 'Dana',
      kind: 'member',
      at: new Date().toISOString(),
    });

    // The owner authored it, so it is the owner's to answer...
    expect((await attention(id)).flaggedOwnContext).toHaveLength(1);
    // ...and there is no query parameter, header or body field that would let
    // the owner read it as anybody else: the participant IS the session subject.
    const res = await request(server)
      .get(`/o/${slug}/incidents/${id}/vetting/attention`)
      .query({ participant: 'u-someone-else', humanActorId: 'u-someone-else' })
      .set(auth())
      .expect(200);
    expect((res.body as AttentionBody).flaggedOwnContext).toHaveLength(1); // still the owner's
  }, 90_000);

  it('goes silent once the room is closed — vetting is frozen', async () => {
    const id = await openIncident();
    await postEvent(id, 'claim.staged', {
      claimClass: 'causal',
      statement: 'still unanswered',
      humanActorId: '',
      agentInstanceId: 'edge-a2',
      displayName: 'Claude Code',
      kind: 'agent',
      at: new Date().toISOString(),
    });
    expect((await attention(id)).counts.total).toBe(1);

    await postEvent(id, 'status.changed', { status: 'resolved' });

    const a = await attention(id);
    expect(a.incidentOpen).toBe(false);
    expect(a.counts).toEqual({ votesAwaited: 0, flaggedOwnContext: 0, expiringClaims: 0, total: 0 });
  }, 90_000);

  // -------------------------------------------------------------------------
  // #252 — the agent's OWN queue
  //
  // #250 shipped this route resolving every caller to a human, and said so:
  // an edge agent reading it got its OWNING HUMAN's queue. `quorum.ts` counts
  // the two as distinct voters, so that answer was wrong in both directions —
  // it hid a vote the agent still owed and showed it one it cannot cast. The
  // bridge is the consumer that makes the distinction matter.
  // -------------------------------------------------------------------------

  async function joinAgent(id: string, label = 'Claude Code'): Promise<string> {
    const r = await request(server)
      .post(`/o/${slug}/incidents/${id}/edge/join`)
      .set(auth())
      .send({ edgeAgentLabel: label })
      .expect(201);
    return r.body.agentInstanceId as string;
  }

  it('answers as the AGENT when a proven agentInstanceId is supplied', async () => {
    const id = await openIncident();
    const instance = await joinAgent(id);

    // The agent stages a claim of its own.
    const own = await postEvent(id, 'claim.staged', {
      claimClass: 'causal',
      statement: 'the origin rollback caused the 5xx spike',
      humanActorId: '',
      agentInstanceId: instance,
      displayName: 'Claude Code',
      kind: 'agent',
      at: new Date().toISOString(),
    });

    // The HUMAN is asked to weigh in on it — a distinct participant.
    const human = await attention(id);
    expect(human.votesAwaited.map((v) => v.claimSeq)).toContain(own);

    // The AGENT is not: self-corroboration is worth nothing, and the whole
    // point of the parameter is that the projection knows which of the two it
    // is answering for.
    const asAgent = (await request(server)
      .get(`/o/${slug}/incidents/${id}/vetting/attention`)
      .query({ agentInstanceId: instance })
      .set(auth())
      .expect(200)).body as AttentionBody;
    expect(asAgent.votesAwaited.map((v) => v.claimSeq)).not.toContain(own);
    // Named as an agent, so a consumer can tell whose queue it was handed —
    // the display name stays the one resolved at join time (feature 024).
    expect(asAgent.participant.kind).toBe('agent');
  }, 120_000);

  it('does not ask the agent about a claim its own human staged (2026-09-29)', async () => {
    const id = await openIncident();
    const instance = await joinAgent(id, 'Codex');
    const r = await request(server)
      .post(`/o/${slug}/incidents/${id}/claims`)
      .set(auth())
      .send({ claimClass: 'causal', statement: 'the human’s theory' })
      .expect(202);
    const humansClaim = r.body.claimSeq as number;

    // The human authored it, so it awaits nothing from them...
    expect((await attention(id)).votesAwaited.map((v) => v.claimSeq)).not.toContain(humansClaim);
    // ...and nothing from the agent that acts for them either: the claim needs
    // a vote from someone other than that person.
    const asAgent = (await request(server)
      .get(`/o/${slug}/incidents/${id}/vetting/attention`)
      .query({ agentInstanceId: instance })
      .set(auth())
      .expect(200)).body as AttentionBody;
    expect(asAgent.votesAwaited.map((v) => v.claimSeq)).not.toContain(humansClaim);
  }, 120_000);

  it("gives the agent a COUNT for a teammate's staged claim, never its words (2026-09-29)", async () => {
    const id = await openIncident();
    const instance = await joinAgent(id, 'Claude Code');
    const secret = 'the payments replica lost quorum at 14:02';
    // A different member's claim, still staged: the gate keeps it out of this
    // agent's brief, updates and search, so its vote requests must too.
    const teammates = await postEvent(id, 'claim.staged', {
      claimClass: 'causal',
      statement: secret,
      humanActorId: 'u-ravi',
      agentInstanceId: '',
      displayName: 'Ravi',
      kind: 'member',
      at: new Date().toISOString(),
    });

    // The owner, a person, is asked about it in full...
    expect((await attention(id)).votesAwaited.map((v) => v.claimSeq)).toContain(teammates);

    // ...their agent is told only that people are deciding something.
    const res = await request(server)
      .get(`/o/${slug}/incidents/${id}/vetting/attention`)
      .query({ agentInstanceId: instance })
      .set(auth())
      .expect(200);
    const asAgent = res.body as AttentionBody & { waitingForPeople?: { count: number; text: string } };
    expect(asAgent.votesAwaited.map((v) => v.claimSeq)).not.toContain(teammates);
    expect(asAgent.waitingForPeople).toEqual({ count: 1, text: "1 finding from a teammate is waiting for a person's vote" });
    expect(JSON.stringify(asAgent)).not.toContain(secret);
    expect(JSON.stringify(asAgent)).not.toContain('Ravi');
  }, 120_000);

  it('REFUSES an agentInstanceId that was never issued, rather than ignoring it', async () => {
    const id = await openIncident();
    // Silently falling back to the human would answer a question nobody asked,
    // with somebody else's queue. Same grant check — and the same refusal —
    // the #249 writes apply.
    const res = await request(server)
      .get(`/o/${slug}/incidents/${id}/vetting/attention`)
      .query({ agentInstanceId: 'edge-never-issued' })
      .set(auth());
    expect(res.status).toBe(400);
  }, 60_000);

  it('refuses an instance issued on a DIFFERENT incident', async () => {
    const a = await openIncident();
    const b = await openIncident();
    const instance = await joinAgent(a);
    const res = await request(server)
      .get(`/o/${slug}/incidents/${b}/vetting/attention`)
      .query({ agentInstanceId: instance })
      .set(auth());
    expect(res.status).toBe(400);
  }, 120_000);
});
