// comms-egress-mock.integration-spec.ts — feature 016. Boots the real stack with a
// LOCAL in-process mock webhook; an APPROVED comms message must actually POST to it
// (proving the egress path end-to-end), still behind the human approval gate. No
// real provider, no container.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('comms egress to a local mock (feature 016) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let mock: http.Server;
  const received: Array<Record<string, unknown>> = [];
  const slug = 'egress-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    // in-process mock webhook receiver
    mock = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => { try { received.push(JSON.parse(body)); } catch { /* ignore */ } res.writeHead(200); res.end('{}'); });
    });
    await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
    const port = (mock.address() as AddressInfo).port;
    process.env.COMMS_WEBHOOK_URL = `http://127.0.0.1:${port}/hook`; // BEFORE the app boots

    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'egress-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Egress Org', slug }).expect(201);
    const trig = await request(server).post(`/o/${slug}/triggers`).set('Authorization', `Bearer ${token}`).send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' }).expect(201);
    incidentId = trig.body.incidentId as string;
  }, 180_000);

  afterAll(async () => {
    delete process.env.COMMS_WEBHOOK_URL;
    await stack?.app?.close();
    await new Promise<void>((r) => mock.close(() => r()));
  });

  const base = () => `/o/${slug}/incidents/${incidentId}/comms`;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('an APPROVED message actually reaches the local mock; unapproved does not', async () => {
    const msg = (await request(server).post(`${base()}/messages`).set(auth()).send({ channel: '#incidents', body: 'mitigating a 5xx spike' }).expect(201)).body as { messageId: string; version: string };

    // send without approval → rejected; the mock must NOT receive anything
    await request(server).post(`${base()}/messages/${msg.messageId}/send`).set(auth()).expect(202);
    expect(received).toHaveLength(0);

    // approve + send → the mock receives the real POST
    await request(server).post(`${base()}/messages/${msg.messageId}/approve`).set(auth()).send({ version: msg.version }).expect(202);
    const sent = (await request(server).post(`${base()}/messages/${msg.messageId}/send`).set(auth()).expect(202)).body as { status: string; simulated?: boolean };
    expect(sent.status).toBe('sent');
    expect(sent.simulated).toBe(false); // it hit the local mock over HTTP, not the dry-run adapter

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ channel: '#incidents', text: 'mitigating a 5xx spike', incidentId });
  }, 120_000);
});
