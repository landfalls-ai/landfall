// diagnosis-autostart.integration-spec.ts — feature 015 (folds 014 T018). With
// DIAGNOSIS_AUTOSTART on, opening an incident (via a trigger) auto-starts the
// propose-only Diagnosis Agent run — observable as `agent.run.started` on the
// timeline. (The run itself gives up here since no Ollama/ESM engine loads in
// jest; the point is that auto-start FIRED, gated by config.)
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('diagnosis auto-start on incident-open (feature 014/015) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'autostart-org';
  let token: string;

  beforeAll(async () => {
    process.env.DIAGNOSIS_AUTOSTART = 'true'; // must be set BEFORE the app boots
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'autostart-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Autostart Org', slug }).expect(201);
  }, 180_000);

  afterAll(async () => {
    delete process.env.DIAGNOSIS_AUTOSTART; // don't leak into other specs' boots
    await stack?.app?.close();
  });

  it('a trigger auto-starts the agent → agent.run.started appears on the timeline', async () => {
    const trig = await request(server).post(`/o/${slug}/triggers`).set('Authorization', `Bearer ${token}`).send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' }).expect(201);
    const incidentId = trig.body.incidentId as string;

    // auto-start is fire-and-forget → poll the timeline for the run marker
    let started = false;
    for (let i = 0; i < 24 && !started; i++) {
      const events = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set('Authorization', `Bearer ${token}`).expect(200)).body as TimelineEvent[];
      started = events.some((e) => e.type === 'agent.run.started');
      if (!started) await sleep(250);
    }
    expect(started).toBe(true);
  }, 60_000);
});
