// ctf-sub-investigation.integration-spec.ts — feature 022. A member's edge agent
// contributes a `widget` (their sub-investigation dashboard) + a finding; the
// server consolidates both onto the one shared timeline attributed with
// humanActorId + agentInstanceId, the widget payload is the closed data-only
// shape (no smuggled code), and the postmortem counts the widget as a
// contribution. Boots the real stack (pattern-matches edge-consolidation spec).
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

describe('CTF sub-investigation widgets (feature 022) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'ctf-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'ctf-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'CTF Org', slug }).expect(201);
    const trig = await request(server)
      .post(`/o/${slug}/triggers`).set('Authorization', `Bearer ${token}`)
      .send({ title: 'CloudFront 5xx spike', entityHint: 'service:web-edge', severity: 'sev2' }).expect(201);
    incidentId = trig.body.incidentId as string;
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  const base = () => `/o/${slug}/incidents/${incidentId}/edge`;

  it('consolidates a data-only widget contribution onto the shared timeline (no code smuggled)', async () => {
    const agent = (await request(server).post(`${base()}/join`).set('Authorization', `Bearer ${token}`).send({ edgeAgentLabel: 'Claude Code' }).expect(201)).body.agentInstanceId as string;

    await request(server).post(`${base()}/contributions`).set('Authorization', `Bearer ${token}`)
      .send({
        agentInstanceId: agent,
        kind: 'widget',
        widgetType: 'stat',
        title: 'Checkout desiredCount',
        data: { value: 0, unit: 'tasks', trend: 'down' },
        code: 'process.exit(1)',            // must be dropped
        dataDescriptor: { source: 'x' },    // must be dropped
      }).expect(202);
    await request(server).post(`${base()}/contributions`).set('Authorization', `Bearer ${token}`)
      .send({ agentInstanceId: agent, kind: 'finding', text: 'checkout scaled to zero after v2.3.1' }).expect(202);

    const events = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set('Authorization', `Bearer ${token}`).expect(200)).body as TimelineEvent[];
    const widget = events.find((e) => e.type === 'edge.widget');
    expect(widget?.payload).toMatchObject({
      agentInstanceId: agent,
      widgetType: 'stat',
      title: 'Checkout desiredCount',
      data: { value: 0, unit: 'tasks', trend: 'down' },
    });
    expect(typeof widget?.payload.humanActorId).toBe('string');
    expect(widget?.payload).not.toHaveProperty('code');
    expect(widget?.payload).not.toHaveProperty('dataDescriptor');
  }, 120_000);

  it('an unknown widgetType is sanitized to a safe default (closed allowlist)', async () => {
    const agent = (await request(server).post(`${base()}/join`).set('Authorization', `Bearer ${token}`).send({ edgeAgentLabel: 'Codex' }).expect(201)).body.agentInstanceId as string;
    await request(server).post(`${base()}/contributions`).set('Authorization', `Bearer ${token}`)
      .send({ agentInstanceId: agent, kind: 'widget', widgetType: 'iframe', title: 'x', data: { value: 1 } }).expect(202);
    const events = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set('Authorization', `Bearer ${token}`).expect(200)).body as TimelineEvent[];
    const codexWidget = events.filter((e) => e.type === 'edge.widget').find((e) => e.payload.agentInstanceId === agent);
    expect(codexWidget?.payload.widgetType).toBe('stat');
  }, 120_000);
});
