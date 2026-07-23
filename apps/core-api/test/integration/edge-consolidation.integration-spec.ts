// edge-consolidation.integration-spec.ts — feature 015 (closes the 006 integration
// gap). Boots the real stack and drives the edge/* contract end to end: a member
// joins with TWO edge agents, each contributes, and the room consolidates them —
// presence lists both, the "who's doing what" summary reflects both, and both
// contributions land on the ONE shared timeline attributed with humanActorId +
// agentInstanceId. Also asserts the grant guard (an unknown instance is rejected).
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; actorType: string; actorId: string; payload: Record<string, unknown> }

describe('edge-agent consolidation (feature 006) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'edge-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'edge-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Edge Org', slug }).expect(201);
    const trig = await request(server)
      .post(`/o/${slug}/triggers`).set('Authorization', `Bearer ${token}`)
      .send({ title: 'CloudFront 5xx spike', entityHint: 'service:web-edge', severity: 'sev2' }).expect(201);
    incidentId = trig.body.incidentId as string;
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  const base = () => `/o/${slug}/incidents/${incidentId}/edge`;

  it('consolidates two edge agents onto one shared timeline with presence + summary', async () => {
    const a1 = (await request(server).post(`${base()}/join`).set('Authorization', `Bearer ${token}`).send({ edgeAgentLabel: 'Claude Code' }).expect(201)).body.agentInstanceId as string;
    const a2 = (await request(server).post(`${base()}/join`).set('Authorization', `Bearer ${token}`).send({ edgeAgentLabel: 'Cursor' }).expect(201)).body.agentInstanceId as string;
    expect(a1).toBeDefined();
    expect(a2).toBeDefined();
    expect(a1).not.toBe(a2);

    await request(server).post(`${base()}/contributions`).set('Authorization', `Bearer ${token}`).send({ agentInstanceId: a1, kind: 'finding', text: 'origin pool unhealthy' }).expect(202);
    await request(server).post(`${base()}/contributions`).set('Authorization', `Bearer ${token}`).send({ agentInstanceId: a2, kind: 'query', source: 'cloudwatch', operation: 'getMetricData', resource: 'origin/p99' }).expect(202);
    await request(server).post(`${base()}/heartbeat`).set('Authorization', `Bearer ${token}`).send({ agentInstanceId: a1, doing: 'reviewing the 5xx chart' }).expect(202);

    // presence: both agents present
    const presence = (await request(server).get(`${base()}/presence`).set('Authorization', `Bearer ${token}`).expect(200)).body as { participants: Array<{ agentInstanceId: string; status: string; edgeAgentLabel?: string }> };
    const ids = presence.participants.map((p) => p.agentInstanceId).sort();
    expect(ids).toEqual([a1, a2].sort());
    expect(presence.participants.every((p) => p.status === 'present')).toBe(true);

    // summary: "who's doing what" reflects both
    const summary = (await request(server).get(`${base()}/summary`).set('Authorization', `Bearer ${token}`).expect(200)).body as { items: Array<{ agentInstanceId: string; doing: string }> };
    expect(summary.items.map((i) => i.agentInstanceId).sort()).toEqual([a1, a2].sort());

    // shared timeline: both contributions attributed with humanActorId + agentInstanceId
    const events = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set('Authorization', `Bearer ${token}`).expect(200)).body as TimelineEvent[];
    const finding = events.find((e) => e.type === 'edge.finding');
    const query = events.find((e) => e.type === 'edge.query');
    expect(finding?.payload).toMatchObject({ agentInstanceId: a1, text: 'origin pool unhealthy' });
    expect(query?.payload).toMatchObject({ agentInstanceId: a2, resource: 'origin/p99' });
    // humanActorId is the session subject (attribution), never client-supplied
    expect(typeof finding?.payload.humanActorId).toBe('string');
  }, 120_000);

  it('rejects a contribution from an unknown agent instance (grant guard)', async () => {
    await request(server).post(`${base()}/contributions`).set('Authorization', `Bearer ${token}`)
      .send({ agentInstanceId: 'never-joined', kind: 'finding', text: 'x' }).expect(400);
  }, 60_000);
});
