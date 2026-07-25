// oncall-paging-slack.integration-spec.ts — feature 028 GATE (Testcontainers: real
// Postgres + NATS). Boots the full app and drives the on-call flow END TO END using
// the DRY-RUN simulation comms adapter and a MOCKED PagerDuty on-call read (seeded
// as an `oncall.resolved` timeline event — the real PagerDuty HTTP mapping is
// covered separately by the fixture-based contract spec). Asserts the guardrails:
//   • a targeted, idempotent page is drafted per responder with a dashboard link +
//     an agent-onboarding snippet, and the send is SIMULATED until approved (US1)
//   • the dedicated channel auto-mirrors the live status in place, de-dupes, and
//     FREEZES on close (US2)
//   • join-state flips not-joined → joined-present → joined-left with presence (US3)
// NO real Slack or PagerDuty API call is made anywhere in this spec.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('on-call paging + Slack mirror + presence (feature 028)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'oncall-org';

  beforeAll(async () => {
    process.env.ONCALL_MIRROR_ENABLED = 'true'; // must be set before the app boots
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'oncall-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'On-Call Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });
  const oncallBase = (id: string): string => `/o/${slug}/incidents/${id}/oncall`;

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
  async function nextSeq(id: string): Promise<number> {
    const tl = await timeline(id);
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
  }
  async function append(id: string, type: string, payload: Record<string, unknown>): Promise<number> {
    const seq = await nextSeq(id);
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({ type, expectedSeq: seq, payload })
      .expect(201);
    return seq;
  }
  async function waitFor(id: string, pred: (tl: TimelineEvent[]) => boolean, ms = 15_000): Promise<TimelineEvent[]> {
    const t0 = Date.now();
    let tl = await timeline(id);
    while (Date.now() - t0 < ms && !pred(tl)) {
      await sleep(300);
      tl = await timeline(id);
    }
    return tl;
  }
  const count = (tl: TimelineEvent[], type: string): number => tl.filter((e) => e.type === type).length;

  // A "mocked PagerDuty on-call read": seed the resolution the PagerDuty adapter
  // WOULD have produced, as an `oncall.resolved` timeline event. (The real GET
  // /oncalls mapping is contract-tested with a fixture — no network here.)
  async function seedRoster(id: string): Promise<number> {
    const seq = await nextSeq(id);
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({
        type: 'oncall.resolved',
        expectedSeq: seq,
        payload: {
          lookupSeq: seq,
          outcome: 'resolved',
          serviceRef: 'svc_web_edge',
          query: 'GET /oncalls?escalation_policy_ids[]=PABC123',
          responders: [
            { responderId: 'PUSER1', displayName: 'Dana Ops', email: 'dana@acme.example', slackHandle: 'dana@acme.example', slackReachable: 'reachable', role: 'primary', escalationPolicyRef: 'PABC123' },
            { responderId: 'PUSER2', displayName: 'Ravi On', email: 'ravi@acme.example', slackHandle: 'ravi@acme.example', slackReachable: 'reachable', role: 'secondary', escalationPolicyRef: 'PABC123' },
          ],
          at: new Date().toISOString(),
        },
      })
      .expect(201);
    return seq;
  }

  it('US1: roster resolves → idempotent page per responder with link + onboarding snippet → send simulated', async () => {
    const id = await openIncident();
    await seedRoster(id);

    const roster = (await request(server).get(oncallBase(id)).set(auth()).expect(200)).body as { outcome: string; responders: Array<{ responderId: string }> };
    expect(roster.outcome).toBe('resolved');
    expect(roster.responders.map((r) => r.responderId).sort()).toEqual(['PUSER1', 'PUSER2']);

    const first = (await request(server).post(`${oncallBase(id)}/page`).set(auth()).send({}).expect(200)).body as { drafted: Array<{ messageId: string; responderId: string; idempotencyKey: string }> };
    expect(first.drafted).toHaveLength(2);

    // idempotent: a second page round for the same resolution drafts nothing more (FR-013/SC-007).
    const second = (await request(server).post(`${oncallBase(id)}/page`).set(auth()).send({}).expect(200)).body as { drafted: unknown[] };
    expect(second.drafted).toHaveLength(0);

    // each page carries all three elements: notice + dashboard link + onboarding snippet (SC-003).
    const msgs = (await request(server).get(`/o/${slug}/incidents/${id}/comms/messages`).set(auth()).expect(200)).body as { items: Array<{ messageId: string; kind: string; body: string; version: string }> };
    const pages = msgs.items.filter((m) => m.kind === 'page');
    expect(pages).toHaveLength(2);
    for (const pg of pages) {
      expect(pg.body).toContain('Dashboard:');
      expect(pg.body).toContain('http'); // a working dashboard link
      expect(pg.body).toContain('join_war_room'); // the fixed edge-agent onboarding snippet
    }

    // send WITHOUT approval is rejected; after human approval the send is SIMULATED (no real Slack).
    const pg = pages[0];
    const early = (await request(server).post(`/o/${slug}/incidents/${id}/comms/messages/${pg.messageId}/send`).set(auth()).expect(202)).body as { status: string; reason?: string };
    expect(early.status).toBe('rejected');
    expect(early.reason).toBe('not-approved');
    await request(server).post(`/o/${slug}/incidents/${id}/comms/messages/${pg.messageId}/approve`).set(auth()).send({ version: pg.version }).expect(202);
    const sent = (await request(server).post(`/o/${slug}/incidents/${id}/comms/messages/${pg.messageId}/send`).set(auth()).expect(202)).body as { status: string; simulated?: boolean; egressMode?: string };
    expect(sent.status).toBe('sent');
    expect(sent.simulated).toBe(true);
    expect(sent.egressMode).toBe('simulated');
  }, 120_000);

  it('US1 honesty: no PagerDuty config + no mapping → lookup-failed, never fabricated', async () => {
    const id = await openIncident();
    const res = (await request(server).post(`${oncallBase(id)}/resolve`).set(auth()).send({}).expect(200)).body as { outcome: string; responders: unknown[] };
    expect(res.outcome).toBe('lookup-failed');
    expect(res.responders).toEqual([]);
  }, 60_000);

  it('US2: dedicated channel binds + auto-mirrors status in place, de-dupes, freezes on close', async () => {
    const id = await openIncident();
    await seedRoster(id);

    const ch = (await request(server).post(`${oncallBase(id)}/channel/ensure`).set(auth()).expect(200)).body as { channelRef: string; created: boolean };
    expect(ch.channelRef).toContain('sim-inc-'); // simulated channel ref (no real Slack)
    expect(ch.created).toBe(true);
    // binding is idempotent
    const ch2 = (await request(server).post(`${oncallBase(id)}/channel/ensure`).set(auth()).expect(200)).body as { channelRef: string };
    expect(ch2.channelRef).toBe(ch.channelRef);

    // a material status change → the channel mirror refreshes (simulated, in place).
    await append(id, 'agent.finding', { text: 'origin 5xx rising', resource: 'cloudwatch:5xx' });
    let tl = await waitFor(id, (t) => t.some((e) => e.type === 'oncall.channel.mirrored'));
    const mirrors1 = tl.filter((e) => e.type === 'oncall.channel.mirrored');
    expect(mirrors1.length).toBeGreaterThanOrEqual(1);
    const last = mirrors1[mirrors1.length - 1].payload as Record<string, unknown>;
    expect(last.egressMode).toBe('simulated'); // dry-run, no external post
    expect(last.channelRef).toBe(ch.channelRef);

    // de-dupe (FR-010): a material event that does NOT change the status text (a
    // NON-roster participant joining) must not add a redundant mirror.
    const before = count(await timeline(id), 'oncall.channel.mirrored');
    await append(id, 'edge.participant.joined', { humanActorId: 'bystander@acme.example', agentInstanceId: 'a-by', displayName: 'By Stander' });
    await sleep(3_000);
    expect(count(await timeline(id), 'oncall.channel.mirrored')).toBe(before);

    // freeze-on-close: resolving the incident yields exactly one FINAL mirror, then
    // no more even as further events arrive.
    await append(id, 'status.changed', { status: 'resolved' });
    tl = await waitFor(id, (t) => t.some((e) => e.type === 'oncall.channel.mirrored' && (e.payload as Record<string, unknown>).final === true));
    const finalCount = count(tl, 'oncall.channel.mirrored');
    await append(id, 'agent.finding', { text: 'post-close note', resource: 'cloudwatch:5xx' });
    await sleep(3_000);
    expect(count(await timeline(id), 'oncall.channel.mirrored')).toBe(finalCount); // frozen
  }, 120_000);

  it('US3: join-state flips not-joined → joined-present → joined-left with presence', async () => {
    const id = await openIncident();
    await seedRoster(id);

    const initial = (await request(server).get(`${oncallBase(id)}/join-states`).set(auth()).expect(200)).body as { items: Array<{ responderId: string; join: string; displayName: string; initials: string }> };
    expect(initial.items).toHaveLength(2);
    for (const it of initial.items) {
      expect(it.join).toBe('not-joined');
      expect(it.displayName).toBeTruthy(); // human name, never a raw id
      expect(it.initials).toBeTruthy();
    }

    // Dana enters the war room (matched to the roster by her email identity).
    await append(id, 'edge.participant.joined', { humanActorId: 'dana@acme.example', agentInstanceId: 'a-dana', displayName: 'Dana Ops' });
    const joined = (await request(server).get(`${oncallBase(id)}/join-states`).set(auth()).expect(200)).body as { items: Array<{ responderId: string; join: string }> };
    expect(joined.items.find((r) => r.responderId === 'PUSER1')!.join).toBe('joined-present');
    expect(joined.items.find((r) => r.responderId === 'PUSER2')!.join).toBe('not-joined'); // distinct

    // Dana leaves → joined-left (distinct from never-joined).
    await append(id, 'edge.participant.left', { humanActorId: 'dana@acme.example', agentInstanceId: 'a-dana', displayName: 'Dana Ops' });
    const left = (await request(server).get(`${oncallBase(id)}/join-states`).set(auth()).expect(200)).body as { items: Array<{ responderId: string; join: string }> };
    expect(left.items.find((r) => r.responderId === 'PUSER1')!.join).toBe('joined-left');
  }, 120_000);
});
