// comms.integration-spec.ts — feature 015 (closes the 009 integration gap). Boots
// the real stack and drives the approval-gated comms egress over HTTP: draft →
// send-without-approval REJECTED → human approve → send (simulated) → inbound
// read-only context. Nothing leaves the system without a human approval.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

describe('comms collaboration (feature 009) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'comms-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'comms-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Comms Org', slug }).expect(201);
    const trig = await request(server).post(`/o/${slug}/triggers`).set('Authorization', `Bearer ${token}`).send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' }).expect(201);
    incidentId = trig.body.incidentId as string;
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  const base = () => `/o/${slug}/incidents/${incidentId}/comms`;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('status-update draft → send-without-approval REJECTED → approve → send (simulated) → inbound', async () => {
    const su = (await request(server).get(`${base()}/status-update`).set(auth()).expect(200)).body as { text: string; severity: string };
    expect(su.text).toBeTruthy();

    const msg = (await request(server).post(`${base()}/messages`).set(auth()).send({ channel: '#incidents', body: 'We are mitigating a CloudFront 5xx spike.' }).expect(201)).body as { messageId: string; version: string; status: string };
    expect(msg.status).toBe('drafted');

    const early = (await request(server).post(`${base()}/messages/${msg.messageId}/send`).set(auth()).expect(202)).body as { status: string; reason?: string };
    expect(early.status).toBe('rejected');
    expect(early.reason).toBe('not-approved');

    await request(server).post(`${base()}/messages/${msg.messageId}/approve`).set(auth()).send({ version: msg.version }).expect(202);
    const sent = (await request(server).post(`${base()}/messages/${msg.messageId}/send`).set(auth()).expect(202)).body as { status: string; simulated?: boolean };
    expect(sent.status).toBe('sent');
    expect(sent.simulated).toBe(true); // no real Slack/Teams send

    await request(server).post(`${base()}/inbound`).set(auth()).send({ author: 'stakeholder', text: 'any ETA?', channel: '#incidents' }).expect(202);

    const events = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as TimelineEvent[];
    const types = events.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['comms.message.drafted', 'comms.message.approved', 'comms.message.sent', 'comms.inbound']));
  }, 120_000);
});
