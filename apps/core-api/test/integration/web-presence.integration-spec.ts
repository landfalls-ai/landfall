// web-presence.integration-spec.ts — feature 20260921-101054 (T015, research.md
// R1). Testcontainers (real Postgres + Redis): a browser tab's HTTP heartbeat
// makes the member visible on `GET …/edge/presence` as a `web:` participant,
// and `leave` flips that entry to `away` on the very next read, without either
// call writing a durable timeline row.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

interface PresenceView {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
  displayName: string;
  kind: string;
  status: 'present' | 'away';
}

describe('web viewer presence (feature 20260921-101054)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'web-presence-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'web-presence-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Web Presence Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    // `stop()` closes the app best-effort (the NATS drain can race the outbox
    // relay's own shutdown) and then the containers.
    await stack?.stop();
  }, 60_000);

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  /** Opens an incident as the owner. The owner tuple is written best-effort at
   * org creation and OpenFGA can answer the first check before it has settled
   * (observed locally under load as a 403 on the very first member call), so a
   * 403 is retried for a bounded window; any other non-201 is a real failure. */
  async function openIncident(): Promise<string> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const t = await request(server)
        .post(`/o/${slug}/triggers`)
        .set(auth())
        .send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' });
      if (t.status === 201) return t.body.incidentId as string;
      if (t.status !== 403 || Date.now() > deadline) throw new Error(`manual trigger → ${t.status}: ${JSON.stringify(t.body)}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  async function presence(id: string): Promise<PresenceView[]> {
    const r = await request(server).get(`/o/${slug}/incidents/${id}/edge/presence`).set(auth()).expect(200);
    return r.body.participants as PresenceView[];
  }
  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  it('heartbeat → present as a web: member; leave → away; neither writes a timeline row', async () => {
    const id = await openIncident();
    const before = (await timeline(id)).length;

    await request(server)
      .post(`/o/${slug}/incidents/${id}/edge/presence/heartbeat`)
      .set(auth())
      .send({ tabId: 'tab-A1' })
      .expect(204);

    const present = await presence(id);
    expect(present).toHaveLength(1);
    expect(present[0].agentInstanceId).toMatch(/^web:.+:tab-A1$/);
    expect(present[0].status).toBe('present');
    expect(present[0].kind).toBe('member');
    expect(present[0].edgeAgentLabel).toBeUndefined();
    // Resolved from the profile (email local-part for a fresh native account), never a raw id.
    expect(present[0].displayName).toBe('web-presence-owner');
    expect(present[0].displayName).not.toBe(present[0].humanActorId);

    await request(server)
      .post(`/o/${slug}/incidents/${id}/edge/presence/leave`)
      .set(auth())
      .send({ tabId: 'tab-A1' })
      .expect(204);

    const after = await presence(id);
    expect(after).toHaveLength(1);
    expect(after[0].agentInstanceId).toBe(present[0].agentInstanceId);
    expect(after[0].status).toBe('away');

    expect((await timeline(id)).length).toBe(before);
  }, 60_000);

  it('two tabs of one member are two entries under one human; leaving one leaves the other present', async () => {
    const id = await openIncident();
    for (const tabId of ['tab-B1', 'tab-B2']) {
      await request(server).post(`/o/${slug}/incidents/${id}/edge/presence/heartbeat`).set(auth()).send({ tabId }).expect(204);
    }
    await request(server).post(`/o/${slug}/incidents/${id}/edge/presence/leave`).set(auth()).send({ tabId: 'tab-B1' }).expect(204);

    const rows = await presence(id);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.humanActorId)).size).toBe(1);
    const byTab = Object.fromEntries(rows.map((r) => [r.agentInstanceId.split(':').pop(), r.status]));
    expect(byTab).toEqual({ 'tab-B1': 'away', 'tab-B2': 'present' });
  }, 60_000);

  it('rejects a malformed tabId with 400', async () => {
    const id = await openIncident();
    await request(server).post(`/o/${slug}/incidents/${id}/edge/presence/heartbeat`).set(auth()).send({ tabId: 'has space' }).expect(400);
    await request(server).post(`/o/${slug}/incidents/${id}/edge/presence/heartbeat`).set(auth()).send({}).expect(400);
    await request(server).post(`/o/${slug}/incidents/${id}/edge/presence/heartbeat`).set(auth()).send({ tabId: 'x'.repeat(65) }).expect(400);
    expect(await presence(id)).toEqual([]);
  }, 60_000);
});
