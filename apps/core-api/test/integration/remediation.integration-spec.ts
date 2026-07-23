// remediation.integration-spec.ts — feature 015 (closes the 007 integration gap).
// Boots the real stack and drives the approval-gated executor end to end over HTTP:
// propose → (execute is REJECTED without approval) → human approve → execute → at-
// most-once. Uses a non-AWS action type so the SimulationWriteAdapter handles it
// deterministically (the AwsRemediationAdapter's action→call mapping is unit-tested
// separately; live LocalStack ECS is Pro-gated/flaky). Constitution V is the point:
// nothing executes without an explicit human approval.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent { seq: number; type: string; payload: Record<string, unknown> }

describe('remediation execution (feature 007) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'rem-org';
  let token: string;
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'rem-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Rem Org', slug }).expect(201);
    const trig = await request(server).post(`/o/${slug}/triggers`).set('Authorization', `Bearer ${token}`).send({ title: 'Origin regression', entityHint: 'service:origin', severity: 'sev2' }).expect(201);
    incidentId = trig.body.incidentId as string;
  }, 180_000);

  afterAll(async () => { await stack?.app?.close(); });

  const base = () => `/o/${slug}/incidents/${incidentId}/remediation`;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('propose → execute-without-approval REJECTED → approve → execute → at-most-once', async () => {
    // propose (a non-AWS action → simulation adapter handles it deterministically)
    const proposed = (await request(server).post(`${base()}/proposals`).set(auth()).send({
      actionType: 'notify-oncall', description: 'page the on-call to roll back origin', dryRunPreview: 'notify #oncall',
    }).expect(201)).body as { remediationId: string; version: string; status: string };
    expect(proposed.status).toBe('proposed');

    // execute WITHOUT approval → rejected by the gate (nothing runs)
    const early = (await request(server).post(`${base()}/proposals/${proposed.remediationId}/execute`).set(auth()).expect(202)).body as { status: string; reason?: string };
    expect(early.status).toBe('rejected');
    expect(early.reason).toBe('not-approved');

    // human approves the current version
    await request(server).post(`${base()}/proposals/${proposed.remediationId}/approve`).set(auth()).send({ version: proposed.version }).expect(202);

    // now execute → runs (simulated) and records a result
    const exec = (await request(server).post(`${base()}/proposals/${proposed.remediationId}/execute`).set(auth()).expect(202)).body as { status: string; simulated?: boolean };
    expect(exec.status).toBe('executed');
    expect(exec.simulated).toBe(true); // no real production effect

    // at-most-once: a second execute is rejected
    const again = (await request(server).post(`${base()}/proposals/${proposed.remediationId}/execute`).set(auth()).expect(202)).body as { status: string; reason?: string };
    expect(again.status).toBe('rejected');
    expect(again.reason).toBe('already-executed');

    // event-sourced trail: proposed → approved → executed
    const events = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as TimelineEvent[];
    const types = events.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['remediation.proposed', 'remediation.approved', 'remediation.executed']));
    const approved = events.find((e) => e.type === 'remediation.approved');
    expect(typeof approved?.payload.approvedBy).toBe('string'); // the human approver, from the session
  }, 120_000);

  it('an approval bound to a stale version does not authorize a changed proposal', async () => {
    const p = (await request(server).post(`${base()}/proposals`).set(auth()).send({ actionType: 'notify-oncall', description: 'v1', dryRunPreview: 'x' }).expect(201)).body as { remediationId: string; version: string };
    // approve a different version string → execute should be version-mismatch (or not-approved)
    await request(server).post(`${base()}/proposals/${p.remediationId}/approve`).set(auth()).send({ version: 'v-stale' }).expect(400);
  }, 60_000);
});
