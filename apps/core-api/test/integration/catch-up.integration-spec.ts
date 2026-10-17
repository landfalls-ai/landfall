// catch-up.integration-spec.ts: the handoff brief (specs/20261017-103618-handoff-brief,
// T028), Testcontainers: real Postgres + RLS, real NATS, real OpenFGA. Modelled on
// `oncall-schedule-handoff.integration-spec.ts`, and seeded the same way: the
// schedule resolution and the handoff record go through the incident's generic
// event-append endpoint, so PagerDuty is never called. No organization here has
// real egress, so every send lands on the dry-run simulation adapter and is
// recorded as `simulated`.
//
// What this proves against the real stack:
//  - the late-join route answers a member and refuses another organization's;
//  - `catchup.sent` cannot be posted through the public append route;
//  - a person's resolve, delivered over the real bus to CatchUpResolveListener,
//    yields exactly one room post, and a reopen + re-resolve a second one
//    labelled as a re-resolution;
//  - the handoff backlog briefs the incoming responder once, however many times
//    it runs.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';
import { CatchUpService } from '../../src/oncall/catch-up.service';

const CATCHUP_SENT = 'catchup.sent';

describe('handoff brief: catch-up view, resolve summary and handoff brief (T028)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let catchUp: CatchUpService;
  let token: string;
  let otherToken: string;
  const slug = 'catchup-brief-org';
  const otherSlug = 'catchup-brief-other';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    catchUp = stack.app.get(CatchUpService);
    token = await onboardUser(stack.app, 'catchup-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Catchup Org', slug }).expect(201);
    otherToken = await onboardUser(stack.app, 'catchup-outsider@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ name: 'Other Org', slug: otherSlug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    // `stop()` closes the app best-effort (a NATS drain already in progress
    // must not fail the suite) and then removes this suite's containers.
    await stack?.stop();
  }, 60_000);

  const auth = (t = token): { Authorization: string } => ({ Authorization: `Bearer ${t}` });

  async function openIncident(): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'Checkout error rate high', entityHint: 'service:checkout', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }

  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  async function append(id: string, type: string, payload: Record<string, unknown>): Promise<number> {
    const tl = await timeline(id);
    const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    await request(server).post(`/o/${slug}/incidents/${id}/events`).set(auth()).send({ type, expectedSeq: seq, payload }).expect(201);
    return seq;
  }

  const sentEvents = (tl: TimelineEvent[]) => tl.filter((e) => e.type === CATCHUP_SENT).map((e) => e.payload as Record<string, unknown>);

  /** The resolve summary arrives through the outbox and the bus, so wait for it. */
  async function waitForRoomPosts(id: string, count: number): Promise<Array<Record<string, unknown>>> {
    const deadline = Date.now() + 30_000;
    for (;;) {
      const posts = sentEvents(await timeline(id)).filter((p) => (p['destination'] as Record<string, unknown>)?.['kind'] === 'room');
      if (posts.length >= count || Date.now() > deadline) return posts;
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  it('GET catch-up answers a member with the room view, labelled with the org name and number', async () => {
    const id = await openIncident();
    const res = await request(server).get(`/o/${slug}/incidents/${id}/oncall/catch-up`).set(auth()).expect(200);
    expect(res.body).toMatchObject({ audience: 'room', pagesIncluded: true });
    expect(res.body.incidentLabel).toMatch(/^Catchup Org \d+$/);
    expect(res.body.title).toBe('Checkout error rate high');
    expect(JSON.stringify(res.body)).not.toContain(id);
  }, 60_000);

  it("refuses another organization's member", async () => {
    const id = await openIncident();
    const asOutsider = await request(server).get(`/o/${slug}/incidents/${id}/oncall/catch-up`).set(auth(otherToken));
    expect([403, 404]).toContain(asOutsider.status);
    // and through the outsider's own org, the incident does not exist there
    const crossTenant = await request(server).get(`/o/${otherSlug}/incidents/${id}/oncall/catch-up`).set(auth(otherToken));
    expect([403, 404]).toContain(crossTenant.status);
  }, 60_000);

  it('catchup.sent is refused on the public append route', async () => {
    const id = await openIncident();
    const tl = await timeline(id);
    const seq = Math.max(...tl.map((e) => e.seq ?? 0)) + 1;
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({ type: CATCHUP_SENT, expectedSeq: seq, payload: { moment: 'resolve', triggerKey: 'resolve:1', destination: { kind: 'room' } } })
      .expect(403);
    expect(sentEvents(await timeline(id))).toHaveLength(0);
  }, 60_000);

  it('a human resolve posts exactly one room catch-up; a reopen and re-resolve posts a second, labelled', async () => {
    const id = await openIncident();
    const firstSeq = await append(id, 'status.changed', { status: 'resolved', note: 'Rolled back the deploy' });

    const first = await waitForRoomPosts(id, 1);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ moment: 'resolve', triggerKey: `resolve:${firstSeq}`, channel: 'room', reResolution: false });
    expect(first[0]['view']).toMatchObject({ audience: 'room' });

    // A redelivery of the same resolve is a no-op.
    await catchUp.postResolveSummary(slug, id, firstSeq);
    expect(sentEvents(await timeline(id))).toHaveLength(1);

    await append(id, 'status.changed', { status: 'open' });
    const againSeq = await append(id, 'status.changed', { status: 'resolved' });
    const both = await waitForRoomPosts(id, 2);
    expect(both).toHaveLength(2);
    expect(both[1]).toMatchObject({ triggerKey: `resolve:${againSeq}`, reResolution: true });
  }, 120_000);

  it('the handoff backlog briefs the incoming responder once (simulated), however often it runs', async () => {
    const id = await openIncident();
    const now = Date.now();
    const handoffAt = new Date(now - 5 * 60_000).toISOString();
    await append(id, 'oncall.schedule.resolved', {
      outcome: 'resolved',
      scheduleRef: 'SCHED1',
      current: {
        responders: [{ responderId: 'r2', displayName: 'Ravi', email: 'ravi@example.com', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: '', provenance: {} }],
        startsAt: handoffAt,
        endsAt: new Date(now + 8 * 60 * 60_000).toISOString(),
      },
      next: null,
      query: 'q',
      at: new Date(now).toISOString(),
    });
    const key = `${id}:SCHED1:${handoffAt}`;
    await append(id, 'oncall.handoff.occurred', {
      scheduleRef: 'SCHED1',
      outgoingResponderId: 'r1',
      outgoingDisplayName: 'Dana',
      incomingResponderId: 'r2',
      incomingDisplayName: 'Ravi',
      handoffAt,
      sourceLookupSeq: 0,
      idempotencyKey: key,
    });

    await catchUp.deliverPendingHandoffBriefs(slug, id);
    await catchUp.deliverPendingHandoffBriefs(slug, id);

    const tl = await timeline(id);
    const briefs = sentEvents(tl).filter((p) => (p['destination'] as Record<string, unknown>)?.['kind'] === 'responder');
    expect(briefs).toHaveLength(1);
    expect(briefs[0]).toMatchObject({
      moment: 'handoff',
      triggerKey: `handoff:${key}`,
      destination: { kind: 'responder', displayName: 'Ravi', responderRef: 'r2' },
      channel: 'email',
      outcome: 'simulated',
    });

    // The trail: one draft keyed on the trigger, a SYSTEM approval under the
    // catch-up rule, one send.
    const drafts = tl.filter((e) => e.type === 'comms.message.drafted' && (e.payload as Record<string, unknown>)['idempotencyKey'] === `handoff:${key}:responder`);
    expect(drafts).toHaveLength(1);
    const messageId = (drafts[0].payload as Record<string, unknown>)['messageId'];
    const approvals = tl.filter((e) => e.type === 'comms.message.approved' && (e.payload as Record<string, unknown>)['messageId'] === messageId);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ actorType: 'system', actorId: 'oncall-service', payload: expect.objectContaining({ rule: 'catch-up-brief' }) });
    expect(tl.filter((e) => e.type === 'comms.message.sent' && (e.payload as Record<string, unknown>)['messageId'] === messageId)).toHaveLength(1);
    const body = String((drafts[0].payload as Record<string, unknown>)['body']);
    expect(body).toContain('Handoff brief: Catchup Org');
    expect(body).toContain(`/o/${slug}/incidents/${id}`);
  }, 120_000);
});
