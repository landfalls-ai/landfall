// follow-ups.integration-spec.ts: follow-ups and the Jira ticket trace
// (specs/20261017-120818-jira-follow-ups, T018). Testcontainers: real Postgres,
// NATS, OpenFGA and Redis, the real app, and an IN-PROCESS FAKE JIRA (an HTTP
// server on 127.0.0.1 with mutable state, contracts/jira-mock.md), reached
// through the same SSRF-guarded fetch production uses, opened for loopback by
// the local-dev exemption (INTEGRATIONS_ALLOW_INSECURE_URL, never in
// production).
//
// What this proves against the real stack:
//  - follow-ups are created, updated and a candidate dismissed, each as a
//    timeline event naming the member; another organization gets a 404/403;
//  - `followup.*` cannot be posted through the public append route;
//  - the generic comms route cannot draft `jira:create` to another project, or
//    to the configured one without the follow-up push;
//  - concurrent "Create in Jira" clicks create exactly one issue;
//  - a practice room never pushes;
//  - the sweep reads a status flipped to done in Jira and marks the follow-up done;
//  - a related incident's open follow-ups are read for its own organization only.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';
import { PrismaService } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IncidentsService } from '../../src/incidents/incidents.service';
import { FollowUpJiraSyncJob } from '../../src/follow-ups/follow-up-jira-sync.job';
import { RelatedIncidentsService } from '../../src/org-memory/related-incidents.service';

interface FakeIssue {
  key: string;
  projectKey: string;
  summary: string;
  labels: string[];
  statusName: string;
  statusCategory: 'new' | 'indeterminate' | 'done';
  body: Record<string, unknown>;
}

/** The fake Jira Cloud: the five calls contracts/jira-mock.md names. */
function fakeJira() {
  const issues = new Map<string, FakeIssue>();
  let next = 1;
  const authHeaders: string[] = [];
  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    authHeaders.push(String(req.headers['authorization'] ?? ''));
    const url = new URL(req.url ?? '/', 'http://fake');
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.method === 'GET' && url.pathname === '/rest/api/3/myself') return send(res, 200, { accountId: 'mock-account', displayName: 'Mock User' });
      const project = /^\/rest\/api\/3\/project\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && project) return project[1] === 'OPS' ? send(res, 200, { key: 'OPS', name: 'Operations' }) : send(res, 404, {});
      if (req.method === 'POST' && url.pathname === '/rest/api/3/issue') {
        const body = JSON.parse(raw || '{}') as { fields: { project: { key: string }; summary: string; labels?: string[] } };
        const key = `${body.fields.project.key}-${next++}`;
        issues.set(key, { key, projectKey: body.fields.project.key, summary: body.fields.summary, labels: body.fields.labels ?? [], statusName: 'To Do', statusCategory: 'new', body });
        // Slow enough that concurrent clicks overlap the create.
        setTimeout(() => send(res, 201, { id: String(10000 + next), key, self: `http://fake/rest/api/3/issue/${key}` }), 300);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/rest/api/3/search/jql') {
        const label = /labels="([^"]+)"/.exec(url.searchParams.get('jql') ?? '')?.[1];
        const found = [...issues.values()].filter((i) => label && i.labels.includes(label));
        return send(res, 200, { issues: found.map((i) => ({ key: i.key, fields: { status: { name: i.statusName, statusCategory: { key: i.statusCategory } } } })) });
      }
      const issue = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && issue) {
        const i = issues.get(issue[1]);
        return i ? send(res, 200, { key: i.key, fields: { status: { name: i.statusName, statusCategory: { key: i.statusCategory } } } }) : send(res, 404, {});
      }
      send(res, 404, {});
    });
  });
  return {
    server,
    issues,
    authHeaders,
    setStatus(key: string, statusName: string, statusCategory: FakeIssue['statusCategory']) {
      const i = issues.get(key)!;
      i.statusName = statusName;
      i.statusCategory = statusCategory;
    },
  };
}

describe('follow-ups and the Jira ticket trace (T018)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let jira: ReturnType<typeof fakeJira>;
  let siteUrl: string;
  let token: string;
  let otherToken: string;
  let tenantId: string;
  let otherTenantId: string;
  let ownerUserId: string;
  const slug = 'followups-org';
  const otherSlug = 'followups-other';
  const ownerEmail = 'followups-owner@example.com';

  beforeAll(async () => {
    jira = fakeJira();
    await new Promise<void>((r) => jira.server.listen(0, '127.0.0.1', () => r()));
    siteUrl = `http://127.0.0.1:${(jira.server.address() as AddressInfo).port}`;
    // The local-dev exemption that lets the guarded fetch reach the loopback fake.
    process.env.INTEGRATIONS_ALLOW_INSECURE_URL = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, ownerEmail);
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${token}`).send({ name: 'Followups Org', slug }).expect(201);
    otherToken = await onboardUser(stack.app, 'followups-outsider@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${otherToken}`).send({ name: 'Other Org', slug: otherSlug }).expect(201);
    const prisma = stack.app.get(PrismaService);
    tenantId = (await prisma.organization.findUniqueOrThrow({ where: { slug } })).id;
    otherTenantId = (await prisma.organization.findUniqueOrThrow({ where: { slug: otherSlug } })).id;
    ownerUserId = (await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } })).id;

    await request(server)
      .post(`/o/${slug}/integrations/jira/configure`)
      .set(auth())
      .send({ config: { siteUrl, email: 'ops@followups.test', apiToken: 'jira-token-123', projectKey: 'OPS', writeEnabled: true } })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    await new Promise<void>((r) => jira?.server.close(() => r()));
    delete process.env.INTEGRATIONS_ALLOW_INSECURE_URL;
  }, 60_000);

  const auth = (t = token): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const base = (id: string, s = slug) => `/o/${s}/incidents/${id}/follow-ups`;

  async function openIncident(title = 'Checkout error rate high'): Promise<string> {
    const t = await request(server).post(`/o/${slug}/triggers`).set(auth()).send({ title, entityHint: 'service:checkout', severity: 'sev2' }).expect(201);
    return t.body.incidentId as string;
  }

  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }

  async function createFollowUp(id: string, description = 'Add a pool saturation alarm'): Promise<string> {
    const res = await request(server).post(base(id)).set(auth()).send({ description, ownerUserId }).expect(201);
    return res.body.followUpId as string;
  }

  it('Jira was verified before it was saved: credential and project, with basic auth', () => {
    const expected = `Basic ${Buffer.from('ops@followups.test:jira-token-123').toString('base64')}`;
    expect(jira.authHeaders).toContain(expected);
  });

  it('creates, updates and dismisses, each on the timeline naming the member', async () => {
    const id = await openIncident();
    // a remediation suggestion the room never applied is a candidate
    const tl0 = await timeline(id);
    const incidents = stack.app.get(IncidentsService);
    await incidents.appendSystemEvent(
      slug,
      id,
      { type: 'remediation.proposed', expectedSeq: Math.max(...tl0.map((e) => e.seq ?? 0)) + 1, payload: { remediationId: 'r1', version: 'v1', actionType: 'scale', description: 'Raise the pool size', dryRunPreview: 'pool' } },
      'beacon',
    );
    const before = (await request(server).get(base(id)).set(auth()).expect(200)).body;
    expect(before.candidates.map((c: { text: string }) => c.text)).toEqual(['Raise the pool size']);
    expect(before).toMatchObject({ jira: { connected: true, writeEnabled: true, projectKey: 'OPS' }, pushAllowed: true });

    const followUpId = await createFollowUp(id);
    const patched = await request(server).patch(`${base(id)}/${followUpId}`).set(auth()).send({ status: 'in-progress' }).expect(200);
    expect(patched.body).toMatchObject({ status: 'in-progress', ownerName: expect.any(String), ownerIsMember: true });
    expect(patched.body).not.toHaveProperty('lastSeq');
    await request(server).post(`${base(id)}/candidates/${encodeURIComponent(before.candidates[0].candidateKey)}/dismiss`).set(auth()).expect(204);

    const after = (await request(server).get(base(id)).set(auth()).expect(200)).body;
    expect(after.candidates).toEqual([]);
    expect(after.followUps).toHaveLength(1);
    expect(after.followUps[0].history.map((h: { change: { kind: string } }) => h.change.kind)).toEqual(['created', 'status']);

    const tl = await timeline(id);
    const types = tl.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['followup.created', 'followup.updated', 'followup.candidate.dismissed']));
    const created = tl.find((e) => e.type === 'followup.created')!;
    expect(created).toMatchObject({ actorType: 'human', actorId: ownerUserId });
    expect((created.payload as Record<string, unknown>)['displayName']).toEqual(expect.any(String));

    // validation: an owner outside the organization is a 400
    const outsiderId = (await stack.app.get(PrismaService).user.findUniqueOrThrow({ where: { email: 'followups-outsider@example.com' } })).id;
    await request(server).post(base(id)).set(auth()).send({ description: 'x', ownerUserId: outsiderId }).expect(400);
    await request(server).post(base(id)).set(auth()).send({ description: '' }).expect(400);
  }, 120_000);

  it("another organization's member gets nothing", async () => {
    const id = await openIncident();
    await createFollowUp(id);
    const asOutsider = await request(server).get(base(id)).set(auth(otherToken));
    expect([403, 404]).toContain(asOutsider.status);
    const crossTenant = await request(server).get(base(id, otherSlug)).set(auth(otherToken));
    expect(crossTenant.status).toBe(404);
    const write = await request(server).post(base(id, otherSlug)).set(auth(otherToken)).send({ description: 'x' });
    expect(write.status).toBe(404);
  }, 60_000);

  it('followup.* is refused on the public append route', async () => {
    const id = await openIncident();
    for (const type of ['followup.created', 'followup.linked', 'followup.external_status']) {
      const tl = await timeline(id);
      await request(server)
        .post(`/o/${slug}/incidents/${id}/events`)
        .set(auth())
        .send({ type, expectedSeq: Math.max(...tl.map((e) => e.seq ?? 0)) + 1, payload: { followUpId: '0192a1b2-0000-7000-8000-000000000001', issueKey: 'OPS-99', issueUrl: 'https://evil' } })
        .expect(403);
    }
    expect((await timeline(id)).filter((e) => e.type?.startsWith('followup.'))).toHaveLength(0);
  }, 60_000);

  it('the generic comms route cannot draft jira:create, to another project or to OPS', async () => {
    const id = await openIncident();
    const followUpId = await createFollowUp(id);
    for (const channel of [`jira:create:OTHER:${followUpId}`, `jira:create:OPS:${followUpId}`]) {
      await request(server)
        .post(`/o/${slug}/incidents/${id}/comms/messages`)
        .set(auth())
        .send({ channel, body: 'Add an alarm', kind: 'jira-create' })
        .expect(403);
    }
    expect((await timeline(id)).filter((e) => e.type === 'comms.message.drafted')).toHaveLength(0);
    expect([...jira.issues.values()].filter((i) => i.labels.includes(`landfall-fu-${followUpId}`))).toHaveLength(0);
  }, 60_000);

  it('concurrent Create in Jira clicks create exactly one issue, linked by the member', async () => {
    const id = await openIncident();
    const followUpId = await createFollowUp(id);
    const clicks = await Promise.all([0, 1, 2].map(() => request(server).post(`${base(id)}/${followUpId}/jira`).set(auth())));
    for (const c of clicks) expect([200, 202]).toContain(c.status);
    expect(clicks.some((c) => c.status === 200 && c.body.status === 'linked')).toBe(true);

    const mine = [...jira.issues.values()].filter((i) => i.labels.includes(`landfall-fu-${followUpId}`));
    expect(mine).toHaveLength(1);
    expect(mine[0].projectKey).toBe('OPS');
    expect(mine[0].summary).toBe('Add a pool saturation alarm');
    expect(JSON.stringify(mine[0].body)).toContain(`/o/${slug}/incidents/${id}`);

    const tl = await timeline(id);
    const links = tl.filter((e) => e.type === 'followup.linked');
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ actorType: 'human', actorId: ownerUserId, payload: expect.objectContaining({ issueKey: mine[0].key, issueUrl: `${siteUrl}/browse/${mine[0].key}` }) });
    // the trail: one draft, approved by a person, one send
    const drafts = tl.filter((e) => e.type === 'comms.message.drafted');
    expect(drafts).toHaveLength(1);
    const messageId = (drafts[0].payload as Record<string, unknown>)['messageId'];
    const approvals = tl.filter((e) => e.type === 'comms.message.approved' && (e.payload as Record<string, unknown>)['messageId'] === messageId);
    expect(approvals).toEqual([expect.objectContaining({ actorType: 'human', actorId: ownerUserId })]);

    // and a later click is refused
    const again = await request(server).post(`${base(id)}/${followUpId}/jira`).set(auth()).expect(409);
    expect(again.body).toMatchObject({ reason: 'already-linked' });
    expect([...jira.issues.values()].filter((i) => i.labels.includes(`landfall-fu-${followUpId}`))).toHaveLength(1);
  }, 120_000);

  it('a practice room never pushes', async () => {
    const id = await openIncident('Practice: checkout');
    const incidents = stack.app.get(IncidentsService);
    const tl = await timeline(id);
    await incidents.appendSystemEvent(slug, id, { type: 'demo.marked', expectedSeq: Math.max(...tl.map((e) => e.seq ?? 0)) + 1, payload: { synthetic: true } }, 'practice');
    const followUpId = await createFollowUp(id);
    const list = (await request(server).get(base(id)).set(auth()).expect(200)).body;
    expect(list).toMatchObject({ pushAllowed: false, pushBlockedReason: 'practice-room' });
    const res = await request(server).post(`${base(id)}/${followUpId}/jira`).set(auth()).expect(409);
    expect(res.body).toMatchObject({ reason: 'push-not-allowed' });
    expect([...jira.issues.values()].filter((i) => i.labels.includes(`landfall-fu-${followUpId}`))).toHaveLength(0);
  }, 60_000);

  it('the sweep reads a status flipped to done in Jira and marks the follow-up done', async () => {
    const id = await openIncident();
    const followUpId = await createFollowUp(id);
    const pushed = await request(server).post(`${base(id)}/${followUpId}/jira`).set(auth()).expect(200);
    const key = pushed.body.issueKey as string;
    const job = stack.app.get(FollowUpJiraSyncJob);

    jira.setStatus(key, 'In Progress', 'indeterminate');
    await job.processTenant(tenantId);
    await job.processTenant(tenantId); // unchanged: nothing more is written
    let tl = await timeline(id);
    expect(tl.filter((e) => e.type === 'followup.external_status')).toHaveLength(1);

    jira.setStatus(key, 'Done', 'done');
    await job.processTenant(tenantId);
    tl = await timeline(id);
    const statuses = tl.filter((e) => e.type === 'followup.external_status');
    expect(statuses).toHaveLength(2);
    expect(statuses[1]).toMatchObject({ actorType: 'system', actorId: 'follow-up-sync', payload: expect.objectContaining({ issueKey: key, statusCategory: 'done' }) });
    const [view] = (await request(server).get(base(id)).set(auth()).expect(200)).body.followUps;
    expect(view).toMatchObject({ status: 'done', external: { statusName: 'Done', statusCategory: 'done' } });
    expect(view.history.at(-1)).toMatchObject({ by: 'Jira', change: { kind: 'status', status: 'done' } });

    // a deleted issue reads as unavailable once, keeping what was known
    const id2 = await openIncident();
    const fu2 = await createFollowUp(id2, 'Rotate the pool credentials');
    const key2 = (await request(server).post(`${base(id2)}/${fu2}/jira`).set(auth()).expect(200)).body.issueKey as string;
    jira.issues.delete(key2);
    await job.processTenant(tenantId);
    await job.processTenant(tenantId);
    const tl2 = await timeline(id2);
    expect(tl2.filter((e) => e.type === 'followup.external_unavailable')).toHaveLength(1);
    const [v2] = (await request(server).get(base(id2)).set(auth()).expect(200)).body.followUps;
    expect(v2).toMatchObject({ status: 'open', external: { unavailable: 'not-found' } });
  }, 120_000);

  it("a related incident's open follow-ups are read for its own organization only", async () => {
    const id = await openIncident();
    await createFollowUp(id, 'Add a canary for the pool');
    const related = stack.app.get(RelatedIncidentsService);
    const mine = await related.openFollowUpsFor(tenantId, [id]);
    expect(mine.get(id)).toEqual([expect.objectContaining({ description: 'Add a canary for the pool', status: 'open', ownerName: expect.any(String) })]);
    const theirs = await related.openFollowUpsFor(otherTenantId, [id]);
    expect(theirs.size).toBe(0);
  }, 60_000);
});
