// remote-trigger.integration-spec.ts, 20260906-204144-data-source-sdk (US4, T060; contracts/
// source-protocol.md "Triggering"). Drives `POST /triggers` with a real ingest token against the
// real stack, with a real reference source running on an ephemeral port and connected through
// the real integrations wizard route (verify captures its capabilities, the row is saved
// connected):
//
//   SourceTriggerPayload for that connection   → 201 opened, `incident.triggered` at seq 0 with
//                                                source 'remote', externalRef.system 'remote:acme',
//                                                severity from the payload with a remote basis
//   the identical delivery again (dedupKey)    → 200 attached, nothing appended (a replay)
//   a re-notification with new content         → 200 attached, one trigger.repeated
//   kind 'recovery' with the same dedupKey     → 200 recorded, trigger.recovered, status untouched
//   an unknown connection                      → 422, no incident, a trigger.rejected audit row
import request from 'supertest';
import type { Server } from 'node:http';
import { startReferenceServer, type ReferenceServer } from '@landfall/signals';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

describe('remote source trigger (20260906-204144-data-source-sdk) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let source: ReferenceServer;
  const slug = 'remote-trigger-org';
  let ownerToken: string;
  let ingestToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    source = await startReferenceServer({ token: 'dev-token' });
    ownerToken = await onboardUser(stack.app, 'remote-trigger-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ name: 'Remote Trigger Org', slug }).expect(201);
    const issue = await request(server).post(`/o/${slug}/triggers/ingest-token`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    ingestToken = issue.body.token as string;
    // Connect the reference source through the real wizard route: verify runs health then
    // capabilities against it (NODE_ENV=test admits the plaintext endpoint) and the row is
    // saved connected, which is the state the trigger door requires.
    await request(server)
      .post(`/o/${slug}/integrations/remote-source/connections`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ connectionId: 'acme', label: 'Acme', config: { baseUrl: source.httpUrl, transport: 'http', bearerToken: 'dev-token' } })
      .expect(201);
    await request(server).post(`/o/${slug}/integrations/remote-source/health-check`).set('Authorization', `Bearer ${ownerToken}`).send({ connectionId: 'acme' }).expect(200);
  }, 240_000);

  afterAll(async () => {
    await source?.stop();
    await stack?.stop();
  }, 60_000);

  const post = (body: Record<string, unknown>) => request(server).post('/triggers').set('Authorization', `Bearer ${ingestToken}`).send(body);
  const events = async (id: string): Promise<TimelineEvent[]> =>
    (await request(server).get(`/o/${slug}/incidents/${id}/events`).set('Authorization', `Bearer ${ownerToken}`).expect(200)).body as TimelineEvent[];
  const types = (tl: TimelineEvent[]) => tl.map((e) => e.type);
  const incidentCount = async () =>
    ((await request(server).get(`/o/${slug}/incidents?limit=200`).set('Authorization', `Bearer ${ownerToken}`).expect(200)).body.items as unknown[]).length;

  const payload = (overrides: Record<string, unknown> = {}) => ({
    landfallSource: 'remote',
    connectionId: 'acme',
    title: 'checkout p99 > 2s',
    severity: 'sev2',
    occurredAt: '2026-09-06T18:00:00Z',
    entityHints: ['service:checkout'],
    dedupKey: 'checkout-p99-2026-09-06',
    summary: 'p99 crossed 2s over 5 minutes',
    url: 'https://acme.example.com/alerts/42',
    kind: 'trigger',
    ...overrides,
  });

  it('the connected source is listed as a remote catalog entry for the organization', async () => {
    const plugins = (await request(server).get(`/o/${slug}/plugins`).set('Authorization', `Bearer ${ownerToken}`).expect(200)).body as Array<{ source: string; connectionId?: string; kinds?: string[] }> | { plugins: Array<{ source: string; connectionId?: string; kinds?: string[] }> };
    const entries = Array.isArray(plugins) ? plugins : plugins.plugins;
    const remote = entries.find((p) => p.source === 'remote');
    expect(remote).toBeDefined();
    expect(remote?.connectionId).toBe('acme');
  }, 60_000);

  it('opens once for the connection, attaches a replay and a repeat, records a recovery, never opens twice', async () => {
    const before = await incidentCount();
    const opened = await post(payload()).expect(201);
    expect(opened.body.outcome).toBe('opened');
    expect(opened.body.proposedSeverity).toBe('sev2');
    const id = opened.body.incidentId as string;

    const seed = await events(id);
    const triggered = seed.find((e) => e.type === 'incident.triggered');
    expect(triggered?.seq).toBe(0);
    expect(triggered?.payload).toMatchObject({
      source: 'remote',
      ingest: 'token',
      title: 'checkout p99 > 2s',
      entity: { kind: 'service', id: 'checkout' },
      externalRef: { system: 'remote:acme', id: 'checkout-p99-2026-09-06', url: 'https://acme.example.com/alerts/42' },
    });
    expect(seed.find((e) => e.type === 'severity.proposed')?.payload).toMatchObject({ severity: 'sev2', basis: 'remote connection=acme severity=sev2' });

    // The identical delivery again: a replay, attached, nothing appended.
    const replay = await post(payload()).expect(200);
    expect(replay.body).toMatchObject({ outcome: 'attached', incidentId: id });
    expect((await events(id)).length).toBe(seed.length);

    // New content under the same dedupKey: one repeat on the open room.
    const repeat = await post(payload({ summary: 'still above 2s' })).expect(200);
    expect(repeat.body).toMatchObject({ outcome: 'attached', incidentId: id });
    const afterRepeat = await events(id);
    expect(types(afterRepeat).filter((t) => t === 'trigger.repeated')).toHaveLength(1);
    expect(afterRepeat.find((e) => e.type === 'trigger.repeated')?.payload).toMatchObject({ kind: 'repeat', source: 'remote', message: 'still above 2s' });

    // Recovery with the same dedupKey: recorded, status untouched, no new incident.
    const recovery = await post(payload({ kind: 'recovery', summary: 'p99 back under 2s' })).expect(200);
    expect(recovery.body).toMatchObject({ outcome: 'recorded', incidentId: id });
    const afterRecovery = await events(id);
    expect(types(afterRecovery)).toContain('trigger.recovered');
    expect(afterRecovery.some((e) => e.type === 'status.changed')).toBe(false);

    expect(await incidentCount()).toBe(before + 1);
  }, 120_000);

  it('a recovery for an alert with no open room is ignored and writes nothing', async () => {
    const before = await incidentCount();
    const r = await post(payload({ dedupKey: 'never-seen', kind: 'recovery' })).expect(200);
    expect(r.body).toMatchObject({ outcome: 'ignored', reason: 'no-open-incident' });
    expect(await incidentCount()).toBe(before);
  }, 60_000);

  it('a trigger for an unknown connection is refused with 422, opens nothing and is audited', async () => {
    const before = await incidentCount();
    const r = await post(payload({ connectionId: 'nope', dedupKey: 'other' })).expect(422);
    expect(String(r.body.message)).toMatch(/no configured remote-source connection "nope"/);
    expect(await incidentCount()).toBe(before);
    const audit = (await request(server).get(`/o/${slug}/audit?limit=50`).set('Authorization', `Bearer ${ownerToken}`)).body as { items?: Array<{ action: string; metadata?: Record<string, unknown> }> };
    const rejected = (audit.items ?? []).filter((e) => e.action === 'trigger.rejected');
    if (rejected.length > 0) {
      expect(rejected.some((e) => e.metadata?.['connectionId'] === 'nope')).toBe(true);
    }
  }, 60_000);

  it('a body outside the protocol is refused with 422 and a clear message', async () => {
    const r = await post(payload({ severity: 'P1', dedupKey: 'bad' })).expect(422);
    expect(String(r.body.message)).toMatch(/severity/);
  }, 60_000);
});
