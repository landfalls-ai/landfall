// scribe.integration-spec.ts — feature 015 (closes the 008 integration gap). Boots
// the real stack, seeds an edge finding (a participant contribution), then asserts
// the postmortem draft projection consolidates it (summary + a participant section),
// and that saving a draft appends a read-only snapshot event.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }
interface Postmortem { summary: string; participants: Array<{ humanActorId: string; contributions: number }>; remediations: unknown[]; widgets: unknown[] }

describe('scribe postmortem (feature 008) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'scribe-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'scribe-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Scribe Org', slug }).expect(201);
    const trig = await request(server).post(`/o/${slug}/triggers`).set('Authorization', `Bearer ${token}`).send({ title: 'Origin regression', entityHint: 'service:origin', severity: 'sev2' }).expect(201);
    incidentId = trig.body.incidentId as string;
    // seed a participant contribution so the postmortem has something to narrate
    const a1 = (await request(server).post(`/o/${slug}/incidents/${incidentId}/edge/join`).set({ Authorization: `Bearer ${token}` }).send({ edgeAgentLabel: 'Claude Code' }).expect(201)).body.agentInstanceId as string;
    await request(server).post(`/o/${slug}/incidents/${incidentId}/edge/contributions`).set({ Authorization: `Bearer ${token}` }).send({ agentInstanceId: a1, kind: 'finding', text: 'origin pool unhealthy' }).expect(202);
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('projects a postmortem draft that consolidates the participant, and saves a snapshot', async () => {
    const draft = (await request(server).get(`/o/${slug}/incidents/${incidentId}/postmortem`).set(auth()).expect(200)).body as Postmortem;
    expect(draft.summary).toBeTruthy();
    expect(draft.participants.length).toBeGreaterThanOrEqual(1);
    expect(draft.participants[0].contributions).toBeGreaterThanOrEqual(1);

    await request(server).post(`/o/${slug}/incidents/${incidentId}/postmortem`).set(auth()).expect(202);
    const events = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as TimelineEvent[];
    expect(events.map((e) => e.type)).toContain('scribe.postmortem.drafted');
  }, 120_000);
});
