// remediation.integration-spec.ts — feature 015 (closes the 007 integration gap),
// rewritten for suggest-only remediation (20260903-223324, constitution v2.0.0
// Principle V). Boots the real stack and drives the suggestion path end to end over
// HTTP: propose → approve/execute answer 410 Gone and append NOTHING → a human's
// applied-externally record flips exactly that suggestion. Landfall never approves
// or runs a remediation; the two retired routes exist only so an installed CLI
// gets a reason instead of a bare 404.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

describe('remediation suggestions (feature 007, suggest-only) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'rem-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'rem-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Rem Org', slug }).expect(201);
    const trig = await request(server).post(`/o/${slug}/triggers`).set('Authorization', `Bearer ${token}`).send({ title: 'Origin regression', entityHint: 'service:origin', severity: 'sev2' }).expect(201);
    incidentId = trig.body.incidentId as string;
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  const base = () => `/o/${slug}/incidents/${incidentId}/remediation`;
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const events = async (): Promise<TimelineEvent[]> =>
    (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as TimelineEvent[];

  it('propose → approve and execute answer 410 and write nothing → applied-externally flips the suggestion', async () => {
    const proposed = (await request(server).post(`${base()}/proposals`).set(auth()).send({
      actionType: 'notify-oncall', description: 'page the on-call to roll back origin', dryRunPreview: 'notify #oncall',
    }).expect(201)).body as { remediationId: string; version: string; status: string };
    expect(proposed.status).toBe('proposed');
    const before = await events();

    // The retired lane: a clear refusal, no timeline write.
    const approve = await request(server).post(`${base()}/proposals/${proposed.remediationId}/approve`).set(auth()).send({ version: proposed.version }).expect(410);
    expect((approve.body as { error?: string }).error).toBe('remediation_not_executable');
    expect(String((approve.body as { message?: string }).message)).toMatch(/does not approve or run/);
    const execute = await request(server).post(`${base()}/proposals/${proposed.remediationId}/execute`).set(auth()).expect(410);
    expect((execute.body as { error?: string }).error).toBe('remediation_not_executable');
    const afterRefusals = await events();
    expect(afterRefusals.map((e) => e.type)).toEqual(before.map((e) => e.type));
    expect(afterRefusals.some((e) => e.type === 'remediation.approved' || e.type.startsWith('remediation.execut'))).toBe(false);

    // The one live transition: a human records that they applied it outside Landfall.
    const proposalSeq = before.find((e) => e.type === 'remediation.proposed' && e.payload.remediationId === proposed.remediationId)!.seq;
    const expectedSeq = Math.max(...afterRefusals.map((e) => e.seq)) + 1;
    await request(server).post(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).send({
      type: 'remediation.applied-externally', expectedSeq,
      payload: { sourceSeq: proposalSeq, remediationId: proposed.remediationId, note: 'paged from the PagerDuty console' },
    }).expect(201);

    const list = (await request(server).get(`${base()}/proposals`).set(auth()).expect(200)).body as { items: Array<{ remediationId: string; status: string; appliedExternally?: { note?: string } }> };
    const mine = list.items.find((i) => i.remediationId === proposed.remediationId);
    expect(mine?.status).toBe('applied-externally');
    expect(mine?.appliedExternally?.note).toBe('paged from the PagerDuty console');

    const recorded = (await events()).find((e) => e.type === 'remediation.applied-externally');
    expect(typeof recorded?.payload.displayName).toBe('string'); // server-stamped, never client-supplied
  }, 120_000);

  it('a second suggestion is untouched by the first one being applied', async () => {
    const p = (await request(server).post(`${base()}/proposals`).set(auth()).send({ actionType: 'notify-oncall', description: 'v1', dryRunPreview: 'x' }).expect(201)).body as { remediationId: string };
    const list = (await request(server).get(`${base()}/proposals`).set(auth()).expect(200)).body as { items: Array<{ remediationId: string; status: string }> };
    expect(list.items.find((i) => i.remediationId === p.remediationId)?.status).toBe('proposed');
  }, 60_000);
});
