// follow-ups.service.spec.ts: specs/20261017-120818-jira-follow-ups (T008, T009, T013).
// FollowUpsService over an in-memory timeline and a REAL CommsService, so the
// push goes through the actual draft, approve and send gate; only Jira, the
// database and the incident store are stand-ins.
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CommsService } from '../comms/comms.service';
import { IN_FLIGHT_GRACE_MS } from '../comms/draft-once';
import { FollowUpPushConflict, FollowUpPushFailed, FollowUpsService, jiraAttempts, linkableKey } from './follow-ups.service';

const SLUG = 'acme';
const INCIDENT = '0192a1b2-0000-7000-8000-000000000001';
const TENANT = '0192a1b2-0000-7000-8000-0000000000aa';
const DANA = '0192a1b2-0000-7000-8000-00000000d001';
const RAVI = '0192a1b2-0000-7000-8000-00000000d002';
const STRANGER = '0192a1b2-0000-7000-8000-00000000d009';
const IMP = '0192a1b2-0000-7000-8000-0000000000f1';

interface Ev { seq: number; type: string; actorType?: string; actorId?: string; occurredAt?: string; payload: Record<string, unknown> }

interface Opts {
  events?: Ev[];
  access?: unknown;
  createIssue?: jest.Mock;
  searchByLabel?: jest.Mock;
  improvements?: Array<{ id: string; title: string; status: string }>;
  jiraStatus?: { connected: boolean; writeEnabled: boolean; projectKey?: string };
}

function harness(opts: Opts = {}) {
  const timeline: Ev[] = [...(opts.events ?? [])];
  const push = (dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorType: string, actorId: string) => {
    if (timeline.some((e) => e.seq === dto.expectedSeq)) return Promise.reject(new ConflictException('seq taken'));
    timeline.push({ seq: dto.expectedSeq, type: dto.type, actorType, actorId, occurredAt: new Date().toISOString(), payload: dto.payload });
    return Promise.resolve({});
  };
  const incidents = {
    resolveTenantId: jest.fn(async () => TENANT),
    getTimeline: jest.fn(async () => {
      await new Promise((r) => setImmediate(r)); // lets concurrent callers interleave
      return [...timeline];
    }),
    getDisplayId: jest.fn(async () => 'Acme 4'),
    appendEvent: jest.fn((_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) => push(dto, 'human', actor)),
    appendSystemEvent: jest.fn((_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) => push(dto, 'system', actor)),
  };
  const createIssue = opts.createIssue ?? jest.fn().mockResolvedValue({ ok: true, key: 'OPS-7' });
  const searchByLabel = opts.searchByLabel ?? jest.fn().mockResolvedValue({ ok: true, issues: [] });
  const access = opts.access ?? { ok: true, projectKey: 'OPS', siteUrl: 'https://acme.atlassian.net', client: { createIssue } };
  const integrations = {
    isRealEgress: jest.fn().mockResolvedValue(false),
    pagerDutyWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    opsgenieWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    jiraWriteAccessFor: jest.fn().mockResolvedValue(access),
    jiraConnectionFor: jest.fn().mockResolvedValue({ ok: true, projectKey: 'OPS', siteUrl: 'https://acme.atlassian.net', writeEnabled: true, client: { createIssue, searchByLabel } }),
    jiraStatus: jest.fn().mockResolvedValue(opts.jiraStatus ?? { connected: true, writeEnabled: true, projectKey: 'OPS' }),
    commsProviderReady: jest.fn().mockResolvedValue(true),
  };
  const users: Record<string, { displayName: string; email: string }> = {
    [DANA]: { displayName: 'Dana', email: 'dana@acme.test' },
    [RAVI]: { displayName: 'Ravi', email: 'ravi@acme.test' },
  };
  const memberships: Record<string, string> = { [DANA]: 'active', [RAVI]: 'active', [STRANGER]: 'deprovisioned' };
  const tx = {
    $executeRaw: jest.fn(async () => 1),
    incident: {
      findFirst: jest.fn(async ({ where }: { where: { id: string; tenantId: string } }) => (where.id === INCIDENT && where.tenantId === TENANT ? { id: INCIDENT } : null)),
    },
    membership: {
      findUnique: jest.fn(async ({ where }: { where: { tenantId_userId: { userId: string } } }) =>
        memberships[where.tenantId_userId.userId] ? { status: memberships[where.tenantId_userId.userId] } : null,
      ),
      findMany: jest.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => memberships[id] === 'active').map((userId) => ({ userId })),
      ),
    },
    improvement: { findMany: jest.fn(async () => opts.improvements ?? []) },
    incidentFollowUp: { findMany: jest.fn(async () => []), updateMany: jest.fn(async () => ({ count: 1 })), deleteMany: jest.fn(async () => ({ count: 0 })) },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    $queryRaw: jest.fn().mockResolvedValue([{ id: TENANT }]),
    user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null) },
  };
  const config = { webBaseUrl: 'https://app.landfalls.ai/', commsWebhookUrl: undefined };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const comms = new CommsService(incidents as any, prisma as any, config as any, integrations as any, { name: 'memory' } as any);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new FollowUpsService(incidents as any, comms, integrations as any, prisma as any, config as any);
  const upserts = () =>
    (tx.$executeRaw.mock.calls as unknown as Array<[{ sql?: string; values?: unknown[] }]>).filter((c) => typeof c[0]?.sql === 'string' && c[0].sql.includes('incident_follow_ups'));
  return { service, timeline, incidents, integrations, createIssue, searchByLabel, tx, upserts };
}

const of = (timeline: Ev[], type: string) => timeline.filter((e) => e.type === type);

async function withFollowUp(opts: Opts = {}) {
  const h = harness(opts);
  const view = await h.service.create(SLUG, INCIDENT, DANA, { description: 'Add a pool saturation alarm', ownerUserId: RAVI });
  return { ...h, followUpId: view.followUpId };
}

describe('FollowUpsService: create, update, dismiss (US1)', () => {
  it('creates an open follow-up as the member, with both names resolved by the service (review finding 7)', async () => {
    const h = harness();
    const v = await h.service.create(SLUG, INCIDENT, DANA, { description: '  Add a pool\u0007 alarm  ', ownerUserId: RAVI });
    expect(v).toMatchObject({ description: 'Add a pool alarm', ownerName: 'Ravi', ownerIsMember: true, status: 'open', createdBy: 'Dana', source: { kind: 'manual' } });
    const [created] = of(h.timeline, 'followup.created');
    expect(created).toMatchObject({ actorType: 'human', actorId: DANA, payload: { displayName: 'Dana', ownerName: 'Ravi', ownerUserId: RAVI } });
    expect(h.incidents.appendEvent).toHaveBeenCalled();
    expect(h.incidents.appendSystemEvent).not.toHaveBeenCalled();
    expect(h.upserts().length).toBeGreaterThan(0);
  });

  it('refuses an owner who is not an active member (400)', async () => {
    const h = harness();
    await expect(h.service.create(SLUG, INCIDENT, DANA, { description: 'x', ownerUserId: STRANGER })).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.create(SLUG, INCIDENT, DANA, { description: 'x', ownerUserId: '0192a1b2-0000-7000-8000-00000000eeee' })).rejects.toBeInstanceOf(BadRequestException);
    expect(of(h.timeline, 'followup.created')).toHaveLength(0);
  });

  it('refuses a description that is empty after cleaning', async () => {
    const h = harness();
    await expect(h.service.create(SLUG, INCIDENT, DANA, { description: '\u0000 ' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a candidate only while this incident offers it, and not twice', async () => {
    const h = harness({
      events: [{ seq: 0, type: 'remediation.proposed', payload: { remediationId: 'r1', description: 'Raise the pool size', version: 'v' } }],
      improvements: [{ id: IMP, title: 'Alert on saturation', status: 'open' }],
    });
    const v = await h.service.create(SLUG, INCIDENT, DANA, { description: 'Raise the pool to 80', source: { kind: 'suggestion', ref: 'suggestion:0' } });
    expect(v.source).toEqual({ kind: 'suggestion', ref: 'suggestion:0' });
    await expect(h.service.create(SLUG, INCIDENT, DANA, { description: 'again', source: { kind: 'suggestion', ref: 'suggestion:0' } })).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.create(SLUG, INCIDENT, DANA, { description: 'x', source: { kind: 'improvement', ref: 'suggestion:0' } })).rejects.toBeInstanceOf(BadRequestException);
    const list = await h.service.list(SLUG, INCIDENT);
    expect(list.candidates.map((c) => c.candidateKey)).toEqual([`improvement:${IMP}`]);
  });

  it('updates status, owner and description with history, and clears the owner on null', async () => {
    const h = await withFollowUp();
    await h.service.update(SLUG, INCIDENT, RAVI, h.followUpId, { status: 'in-progress' });
    const v = await h.service.update(SLUG, INCIDENT, DANA, h.followUpId, { ownerUserId: null, description: 'Alarm at 80%' });
    expect(v).toMatchObject({ status: 'in-progress', description: 'Alarm at 80%' });
    expect(v.ownerName).toBeUndefined();
    expect(v.history.map((x) => [x.by, x.change.kind])).toEqual([
      ['Dana', 'created'],
      ['Ravi', 'status'],
      ['Dana', 'description'],
      ['Dana', 'owner'],
    ]);
  });

  it('404s an unknown follow-up on update', async () => {
    const h = harness();
    await expect(h.service.update(SLUG, INCIDENT, DANA, '0192a1b2-0000-7000-8000-000000000bad', { status: 'done' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('dismisses an offered candidate once; an unknown key is a 404', async () => {
    const h = harness({ improvements: [{ id: IMP, title: 'Alert on saturation', status: 'open' }] });
    await h.service.dismissCandidate(SLUG, INCIDENT, DANA, `improvement:${IMP}`);
    expect(of(h.timeline, 'followup.candidate.dismissed')[0]).toMatchObject({ payload: { candidateKey: `improvement:${IMP}`, displayName: 'Dana' } });
    expect((await h.service.list(SLUG, INCIDENT)).candidates).toEqual([]);
    await expect(h.service.dismissCandidate(SLUG, INCIDENT, DANA, `improvement:${IMP}`)).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.dismissCandidate(SLUG, INCIDENT, DANA, 'drop table')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('FollowUpsService.list', () => {
  it('reports the Jira block and why a push is blocked, and writes nothing (review finding 11)', async () => {
    const h = await withFollowUp({ jiraStatus: { connected: true, writeEnabled: false, projectKey: 'OPS' } });
    const appendsBefore = h.incidents.appendEvent.mock.calls.length + h.incidents.appendSystemEvent.mock.calls.length;
    const upsertsBefore = h.upserts().length;
    const list = await h.service.list(SLUG, INCIDENT);
    expect(list).toMatchObject({ jira: { connected: true, writeEnabled: false, projectKey: 'OPS' }, pushAllowed: false, pushBlockedReason: 'write-disabled' });
    expect(list.followUps).toHaveLength(1);
    expect(h.incidents.appendEvent.mock.calls.length + h.incidents.appendSystemEvent.mock.calls.length).toBe(appendsBefore);
    expect(h.upserts().length).toBe(upsertsBefore);
  });

  it('not connected, and a practice room', async () => {
    const off = harness({ jiraStatus: { connected: false, writeEnabled: false } });
    expect(await off.service.list(SLUG, INCIDENT)).toMatchObject({ pushAllowed: false, pushBlockedReason: 'not-connected' });
    const demo = harness({ events: [{ seq: 0, type: 'demo.marked', actorType: 'system', payload: { synthetic: true } }] });
    expect(await demo.service.list(SLUG, INCIDENT)).toMatchObject({ pushAllowed: false, pushBlockedReason: 'practice-room' });
  });

  it('reports an unsettled push as in-progress without resolving it', async () => {
    const h = await withFollowUp();
    h.timeline.push({
      seq: 99,
      type: 'comms.message.drafted',
      occurredAt: '2020-01-01T00:00:00Z',
      payload: { messageId: 'm-old', version: 'v', channel: `jira:create:OPS:${h.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${h.followUpId}:jira:1` },
    });
    const list = await h.service.list(SLUG, INCIDENT);
    expect(list.followUps[0].push).toEqual({ state: 'in-progress' });
    expect(of(h.timeline, 'comms.message.failed')).toHaveLength(0);
  });
});

describe('FollowUpsService.pushToJira (US2)', () => {
  it("creates one issue through the gate, approved by the clicking member, and links it with the site's URL", async () => {
    const h = await withFollowUp();
    const r = await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA);
    expect(r).toEqual({ status: 'linked', issueKey: 'OPS-7', issueUrl: 'https://acme.atlassian.net/browse/OPS-7' });
    expect(h.createIssue).toHaveBeenCalledTimes(1);
    const req = h.createIssue.mock.calls[0][0];
    expect(req).toMatchObject({ projectKey: 'OPS', summary: 'Add a pool saturation alarm', labels: [`landfall-fu-${h.followUpId}`] });
    expect(req.paragraphs).toContain('Owner: Ravi');
    expect(req.link).toEqual({ text: 'Incident: Acme 4', href: `https://app.landfalls.ai/o/${SLUG}/incidents/${INCIDENT}` });
    // The trail: draft and approval by the member (human), one send, one link by the member.
    const [draft] = of(h.timeline, 'comms.message.drafted');
    expect(draft).toMatchObject({ actorType: 'human', actorId: DANA, payload: { idempotencyKey: `followup:${h.followUpId}:jira:1`, kind: 'jira-create', followUpId: h.followUpId } });
    expect(of(h.timeline, 'comms.message.approved')[0]).toMatchObject({ actorType: 'human', actorId: DANA });
    expect(of(h.timeline, 'followup.linked')).toEqual([
      expect.objectContaining({ actorType: 'human', actorId: DANA, payload: expect.objectContaining({ issueKey: 'OPS-7', displayName: 'Dana' }) }),
    ]);
  });

  it('refuses a second push once linked (409 already-linked), creating nothing', async () => {
    const h = await withFollowUp();
    await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA);
    await expect(h.service.pushToJira(SLUG, INCIDENT, h.followUpId, RAVI)).rejects.toMatchObject({ response: { reason: 'already-linked' } });
    expect(h.createIssue).toHaveBeenCalledTimes(1);
  });

  it('concurrent clicks give one issue (SC-002)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const createIssue = jest.fn(async () => {
      await gate;
      return { ok: true, key: 'OPS-7' };
    });
    const h = await withFollowUp({ createIssue });
    const clicks = [DANA, RAVI, DANA].map((u) => h.service.pushToJira(SLUG, INCIDENT, h.followUpId, u));
    await new Promise((r) => setTimeout(r, 50));
    release();
    const results = await Promise.allSettled(clicks);
    expect(createIssue).toHaveBeenCalledTimes(1);
    expect(of(h.timeline, 'followup.linked')).toHaveLength(1);
    expect(of(h.timeline, 'comms.message.drafted')).toHaveLength(1);
    const statuses = results.map((r) => (r.status === 'fulfilled' ? r.value.status : 'rejected'));
    expect(statuses.filter((s) => s === 'linked').length).toBeGreaterThanOrEqual(1);
    expect(statuses.every((s) => s === 'linked' || s === 'in-progress')).toBe(true);
  });

  it('never links a simulated send (review finding 2)', async () => {
    const h = await withFollowUp();
    // A simulated send recorded on the timeline is not an issue.
    expect(linkableKey({ state: 'sent', simulated: true, output: JSON.stringify({ key: 'OPS-1' }) })).toBeUndefined();
    expect(linkableKey({ state: 'sent', simulated: false, output: JSON.stringify({ key: 'javascript:alert(1)' }) })).toBeUndefined();
    expect(linkableKey({ state: 'sent', simulated: false, output: 'not json' })).toBeUndefined();
    h.timeline.push(
      { seq: 50, type: 'comms.message.drafted', occurredAt: new Date().toISOString(), payload: { messageId: 'm-sim', version: 'v', channel: `jira:create:OPS:${h.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${h.followUpId}:jira:1` } },
      { seq: 51, type: 'comms.message.sent', payload: { messageId: 'm-sim', version: 'v', simulated: true, output: JSON.stringify({ key: 'OPS-1' }) } },
    );
    const r = await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA);
    expect(r).toMatchObject({ status: 'linked', issueKey: 'OPS-7' }); // a new, real attempt; OPS-1 never linked
    expect(of(h.timeline, 'followup.linked').map((e) => e.payload['issueKey'])).toEqual(['OPS-7']);
  });

  it('a stale draft is recorded as interrupted and the push moves to the next attempt, after a label search', async () => {
    const h = await withFollowUp();
    h.timeline.push({
      seq: 60,
      type: 'comms.message.drafted',
      occurredAt: new Date(Date.now() - IN_FLIGHT_GRACE_MS - 60_000).toISOString(),
      payload: { messageId: 'm-stale', version: 'v', channel: `jira:create:OPS:${h.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${h.followUpId}:jira:1` },
    });
    const r = await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA);
    expect(r).toMatchObject({ status: 'linked', issueKey: 'OPS-7' });
    expect(of(h.timeline, 'comms.message.failed')).toEqual([expect.objectContaining({ payload: expect.objectContaining({ messageId: 'm-stale', reason: 'interrupted' }) })]);
    expect(h.searchByLabel).toHaveBeenCalledWith(`landfall-fu-${h.followUpId}`);
    expect(jiraAttempts(h.timeline as never, h.followUpId).map((a) => a.attempt)).toEqual([1, 2]);
  });

  it('a young unsettled draft is someone else in flight: 202 in-progress, nothing created', async () => {
    const h = await withFollowUp();
    h.timeline.push({
      seq: 60,
      type: 'comms.message.drafted',
      occurredAt: new Date().toISOString(),
      payload: { messageId: 'm-young', version: 'v', channel: `jira:create:OPS:${h.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${h.followUpId}:jira:1` },
    });
    expect(await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA)).toEqual({ status: 'in-progress' });
    expect(h.createIssue).not.toHaveBeenCalled();
  });

  it('after a crash past the POST, the next push finds the issue by its label and links it (review finding 5)', async () => {
    const searchByLabel = jest.fn().mockResolvedValue({ ok: true, issues: [{ key: 'OPS-3' }] });
    const h = await withFollowUp({ searchByLabel });
    h.timeline.push(
      { seq: 60, type: 'comms.message.drafted', occurredAt: '2020-01-01T00:00:00Z', payload: { messageId: 'm1', version: 'v', channel: `jira:create:OPS:${h.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${h.followUpId}:jira:1` } },
      { seq: 61, type: 'comms.message.failed', payload: { messageId: 'm1', version: 'v', reason: 'interrupted' } },
    );
    const r = await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA);
    expect(r).toEqual({ status: 'linked', issueKey: 'OPS-3', issueUrl: 'https://acme.atlassian.net/browse/OPS-3' });
    expect(h.createIssue).not.toHaveBeenCalled();
  });

  it('a failed label search stops the push rather than risk a duplicate', async () => {
    const searchByLabel = jest.fn().mockResolvedValue({ ok: false, error: 'Jira HTTP 503' });
    const h = await withFollowUp({ searchByLabel });
    h.timeline.push(
      { seq: 60, type: 'comms.message.drafted', occurredAt: '2020-01-01T00:00:00Z', payload: { messageId: 'm1', version: 'v', channel: `jira:create:OPS:${h.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${h.followUpId}:jira:1` } },
      { seq: 61, type: 'comms.message.failed', payload: { messageId: 'm1', version: 'v', reason: 'Jira HTTP 500' } },
    );
    await expect(h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA)).rejects.toBeInstanceOf(FollowUpPushFailed);
    expect(h.createIssue).not.toHaveBeenCalled();
  });

  it('a sent issue that was never linked is linked on the next push, without a new one', async () => {
    const h = await withFollowUp();
    h.timeline.push(
      { seq: 60, type: 'comms.message.drafted', occurredAt: '2020-01-01T00:00:00Z', payload: { messageId: 'm1', version: 'v', channel: `jira:create:OPS:${h.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${h.followUpId}:jira:1` } },
      { seq: 61, type: 'comms.message.sent', payload: { messageId: 'm1', version: 'v', simulated: false, output: JSON.stringify({ key: 'OPS-5' }) } },
    );
    expect(await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA)).toMatchObject({ status: 'linked', issueKey: 'OPS-5' });
    expect(h.createIssue).not.toHaveBeenCalled();
  });

  it('a Jira failure is a 502 with the reason; the follow-up stays unlinked and can be retried', async () => {
    const createIssue = jest.fn().mockResolvedValueOnce({ ok: false, error: 'Jira HTTP 400' }).mockResolvedValueOnce({ ok: true, key: 'OPS-8' });
    const h = await withFollowUp({ createIssue });
    await expect(h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA)).rejects.toMatchObject({ response: { reason: 'Jira HTTP 400' } });
    expect(of(h.timeline, 'followup.linked')).toHaveLength(0);
    expect((await h.service.list(SLUG, INCIDENT)).followUps[0].push).toEqual({ state: 'failed', reason: 'Jira HTTP 400' });
    expect(await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA)).toMatchObject({ status: 'linked', issueKey: 'OPS-8' });
  });

  it('refuses in a practice room, and when Jira is not writable (409), creating nothing', async () => {
    const demo = await withFollowUp();
    demo.timeline.push({ seq: 70, type: 'demo.marked', actorType: 'system', payload: { synthetic: true } });
    await expect(demo.service.pushToJira(SLUG, INCIDENT, demo.followUpId, DANA)).rejects.toBeInstanceOf(FollowUpPushConflict);
    const off = await withFollowUp({ access: { ok: false, reason: 'writes-disabled' } });
    await expect(off.service.pushToJira(SLUG, INCIDENT, off.followUpId, DANA)).rejects.toMatchObject({ response: { reason: 'push-not-allowed', detail: 'writes-disabled' } });
    expect(demo.createIssue).not.toHaveBeenCalled();
    expect(off.createIssue).not.toHaveBeenCalled();
    expect(of(off.timeline, 'comms.message.drafted')).toHaveLength(0);
  });

  it('404s an unknown follow-up', async () => {
    const h = harness();
    await expect(h.service.pushToJira(SLUG, INCIDENT, '0192a1b2-0000-7000-8000-000000000bad', DANA)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('tenant isolation (FR-017)', () => {
  it("404s an incident that is not this organization's, on every entry point, with an explicit tenant filter", async () => {
    const h = harness();
    const foreign = '0192a1b2-0000-7000-8000-00000000f0f0';
    await expect(h.service.list(SLUG, foreign)).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.create(SLUG, foreign, DANA, { description: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.update(SLUG, foreign, DANA, foreign, { status: 'done' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.dismissCandidate(SLUG, foreign, DANA, 'suggestion:1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.pushToJira(SLUG, foreign, foreign, DANA)).rejects.toBeInstanceOf(NotFoundException);
    expect(h.tx.incident.findFirst).toHaveBeenCalledWith({ where: { id: foreign, tenantId: TENANT }, select: { id: true } });
    expect(h.incidents.getTimeline).not.toHaveBeenCalled();
    expect(h.createIssue).not.toHaveBeenCalled();
  });
});

describe('FollowUpsService: the read-back (US3)', () => {
  async function linked() {
    const h = await withFollowUp();
    await h.service.pushToJira(SLUG, INCIDENT, h.followUpId, DANA);
    return h;
  }

  it('records a status once per change, as the sweep, and a done issue marks the follow-up done', async () => {
    const h = await linked();
    const s = { issueKey: 'OPS-7', statusName: 'In Progress', statusCategory: 'indeterminate' as const, checkedAt: '2026-10-17T12:00:00Z' };
    expect(await h.service.recordExternalStatus(SLUG, INCIDENT, h.followUpId, s)).toBe(true);
    expect(await h.service.recordExternalStatus(SLUG, INCIDENT, h.followUpId, s)).toBe(false);
    expect(await h.service.recordExternalStatus(SLUG, INCIDENT, h.followUpId, { ...s, statusName: 'Done', statusCategory: 'done' })).toBe(true);
    const events = of(h.timeline, 'followup.external_status');
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ actorType: 'system', actorId: 'follow-up-sync' });
    const [v] = (await h.service.list(SLUG, INCIDENT)).followUps;
    expect(v.status).toBe('done');
    expect(v.history.at(-1)).toMatchObject({ by: 'Jira', change: { kind: 'status', status: 'done' } });
  });

  it('records unavailable once per transition', async () => {
    const h = await linked();
    const u = { issueKey: 'OPS-7', reason: 'not-found' as const, checkedAt: 'x' };
    expect(await h.service.recordExternalUnavailable(SLUG, INCIDENT, h.followUpId, u)).toBe(true);
    expect(await h.service.recordExternalUnavailable(SLUG, INCIDENT, h.followUpId, u)).toBe(false);
    expect(of(h.timeline, 'followup.external_unavailable')).toHaveLength(1);
  });

  it('never records a status for an unlinked follow-up', async () => {
    const h = await withFollowUp();
    expect(await h.service.recordExternalStatus(SLUG, INCIDENT, h.followUpId, { issueKey: 'OPS-7', statusName: 'Done', statusCategory: 'done', checkedAt: 'x' })).toBe(false);
  });

  it('reconcilePendingPush links a real send, and records a stale draft as interrupted, creating nothing', async () => {
    const sent = await withFollowUp();
    sent.timeline.push(
      { seq: 60, type: 'comms.message.drafted', occurredAt: '2020-01-01T00:00:00Z', payload: { messageId: 'm1', version: 'v', channel: `jira:create:OPS:${sent.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${sent.followUpId}:jira:1` } },
      { seq: 61, type: 'comms.message.sent', payload: { messageId: 'm1', version: 'v', simulated: false, output: JSON.stringify({ key: 'OPS-5' }) } },
    );
    await sent.service.reconcilePendingPush(SLUG, INCIDENT, sent.followUpId);
    expect(of(sent.timeline, 'followup.linked')[0]).toMatchObject({ actorType: 'system', actorId: 'follow-up-sync', payload: { issueKey: 'OPS-5' } });

    const stale = await withFollowUp();
    stale.timeline.push({ seq: 60, type: 'comms.message.drafted', occurredAt: '2020-01-01T00:00:00Z', payload: { messageId: 'm2', version: 'v', channel: `jira:create:OPS:${stale.followUpId}`, body: 'b', kind: 'jira-create', idempotencyKey: `followup:${stale.followUpId}:jira:1` } });
    await stale.service.reconcilePendingPush(SLUG, INCIDENT, stale.followUpId);
    expect(of(stale.timeline, 'comms.message.failed')[0]).toMatchObject({ actorType: 'system', payload: { messageId: 'm2', reason: 'interrupted' } });
    expect(stale.createIssue).not.toHaveBeenCalled();
    expect(sent.createIssue).not.toHaveBeenCalled();
  });
});

describe('the projection (review finding 6)', () => {
  it('upserts only forward: the statement guards on last_seq', async () => {
    const h = await withFollowUp();
    const [call] = h.upserts();
    expect(call[0].sql).toContain('ON CONFLICT ("tenant_id", "follow_up_id") DO UPDATE');
    expect(call[0].sql).toContain('WHERE "incident_follow_ups"."last_seq" < EXCLUDED."last_seq"');
    expect(call[0].values).toEqual(expect.arrayContaining([TENANT, INCIDENT, h.followUpId, 'Add a pool saturation alarm', 'Ravi', 'open']));
  });

  it('rebuild deletes rows the fold no longer has, scoped to the tenant and incident', async () => {
    const h = await withFollowUp();
    await h.service.rebuildFollowUpProjection(SLUG, INCIDENT);
    expect(h.tx.incidentFollowUp.deleteMany).toHaveBeenCalledWith({ where: { tenantId: TENANT, incidentId: INCIDENT, followUpId: { notIn: [h.followUpId] } } });
  });
});
