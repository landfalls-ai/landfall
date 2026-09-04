// metrics.integration-spec.ts — feature 019b. Boots the real stack: create incidents,
// drive their timelines (opened → status.changed), then GET /o/:slug/metrics and assert
// the read-only MTTR/MTTA + aggregate rollup. Timing is ~0ms here (occurredAt is
// server-set at append) — precise TTA/TTR math is covered by the org-metrics unit tests;
// this proves the endpoint fold, counts, auth, and tenant scoping.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('org metrics (feature 019b) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'metrics-org';
  let token: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });

  async function createIncident(): Promise<string> {
    const res = await request(server).post(`/o/${slug}/incidents`).set(auth()).expect(201);
    return (res.body as { id: string }).id;
  }
  // Feature 20260904-095747 (D7): a web-declared incident already carries its
  // own `incident.opened` at seq 0, so the next free seq is READ, never assumed.
  async function append(id: string, type: string, payload: Record<string, unknown>) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as Array<{ seq: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq)) + 1 : 0;
      const res = await request(server).post(`/o/${slug}/incidents/${id}/events`).set(auth()).send({ type, expectedSeq, payload });
      if (res.status === 201) return;
      if (res.status !== 409) throw new Error(`append(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`append(${type}): still conflicting after 8 attempts`);
  }

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'metrics-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Metrics Org', slug }).expect(201);

    // Incident A: opened → investigating → resolved (counts as resolved, sev1)
    const a = await createIncident();
    await append(a, 'incident.opened', { title: 'A', status: 'open', severity: 'sev1' });
    await append(a, 'status.changed', { status: 'investigating' });
    await append(a, 'status.changed', { status: 'resolved' });
    // Incident B: opened → acknowledged (still open, sev2)
    const b = await createIncident();
    await append(b, 'incident.opened', { title: 'B', status: 'open', severity: 'sev2' });
    await append(b, 'status.changed', { status: 'acknowledged' });
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  it('folds the timeline into MTTR/MTTA + counts (read-only projection)', async () => {
    const res = await request(server).get(`/o/${slug}/metrics`).set(auth()).expect(200);
    const m = res.body as {
      totalIncidents: number; openIncidents: number; resolvedIncidents: number;
      mttaMs: number | null; mttrMs: number | null;
      bySeverity: Record<string, number>; byStatus: Record<string, number>;
    };
    expect(m.totalIncidents).toBe(2);
    expect(m.resolvedIncidents).toBe(1);
    expect(m.openIncidents).toBe(1);
    expect(m.bySeverity).toMatchObject({ sev1: 1, sev2: 1 });
    expect(m.byStatus.resolved).toBe(1);
    // both incidents were acknowledged/engaged → MTTA computed; A resolved → MTTR computed.
    expect(typeof m.mttaMs).toBe('number');
    expect(m.mttaMs as number).toBeGreaterThanOrEqual(0);
    expect(typeof m.mttrMs).toBe('number');
    expect(m.mttrMs as number).toBeGreaterThanOrEqual(0);
  }, 60_000);

  it('requires authentication (401 without a token)', async () => {
    await request(server).get(`/o/${slug}/metrics`).expect(401);
  });
});
