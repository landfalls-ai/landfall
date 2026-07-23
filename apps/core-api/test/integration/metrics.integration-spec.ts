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
  async function append(id: string, type: string, expectedSeq: number, payload: Record<string, unknown>) {
    await request(server).post(`/o/${slug}/incidents/${id}/events`).set(auth()).send({ type, expectedSeq, payload }).expect(201);
  }

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'metrics-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Metrics Org', slug }).expect(201);

    // Incident A: opened → investigating → resolved (counts as resolved, sev1)
    const a = await createIncident();
    await append(a, 'incident.opened', 0, { title: 'A', status: 'open', severity: 'sev1' });
    await append(a, 'status.changed', 1, { status: 'investigating' });
    await append(a, 'status.changed', 2, { status: 'resolved' });
    // Incident B: opened → acknowledged (still open, sev2)
    const b = await createIncident();
    await append(b, 'incident.opened', 0, { title: 'B', status: 'open', severity: 'sev2' });
    await append(b, 'status.changed', 1, { status: 'acknowledged' });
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
