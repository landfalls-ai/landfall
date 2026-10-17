// comms.service.jira.spec.ts: specs/20261017-120818-jira-follow-ups (T006). The
// draft-time refusals for a Jira channel (review finding 1), and the one
// human-only predicate at every approval and delivery site (review finding 3).
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { canSend, reduceMessage } from '@landfall/comms';
import { CommsService } from './comms.service';

const SLUG = 'acme';
const INCIDENT = 'inc-1';
const FU = '0192a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const OTHER_FU = '0192a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c';
const CHANNEL = `jira:create:OPS:${FU}`;

interface Ev { seq: number; type: string; actorType?: 'human' | 'system'; actorId?: string; occurredAt?: string; payload: Record<string, unknown> }

const followUpCreated = (id = FU): Ev => ({ seq: 0, type: 'followup.created', actorType: 'human', payload: { followUpId: id, description: 'Add an alarm', source: { kind: 'manual' } } });

function harness(opts: { events?: Ev[]; access?: unknown; ready?: boolean } = {}) {
  const timeline: Ev[] = [...(opts.events ?? [followUpCreated()])];
  const push = (dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorType: 'human' | 'system', actorId: string) => {
    if (timeline.some((e) => e.seq === dto.expectedSeq)) throw new ConflictException('seq taken');
    timeline.push({ seq: dto.expectedSeq, type: dto.type, actorType, actorId, occurredAt: new Date().toISOString(), payload: dto.payload });
    return {};
  };
  const appendEvent = jest.fn(async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) => push(dto, 'human', actor));
  const appendSystemEvent = jest.fn(async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) => push(dto, 'system', actor));
  const incidents = { getTimeline: jest.fn(async () => timeline), appendEvent, appendSystemEvent };
  const createIssue = jest.fn().mockResolvedValue({ ok: true, key: 'OPS-7' });
  const integrations = {
    isRealEgress: jest.fn().mockResolvedValue(false),
    pagerDutyWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    opsgenieWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    jiraWriteAccessFor: jest.fn().mockResolvedValue(opts.access ?? { ok: true, projectKey: 'OPS', siteUrl: 'https://acme.atlassian.net', client: { createIssue } }),
    commsProviderReady: jest.fn().mockResolvedValue(opts.ready ?? true),
  };
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'tenant-1' }]), user: { findUnique: jest.fn().mockResolvedValue({ displayName: 'Dana', email: 'dana@x.co' }) } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new CommsService(incidents as any, prisma as any, { commsWebhookUrl: undefined } as any, integrations as any, { name: 'memory' } as any);
  return { service, timeline, appendEvent, appendSystemEvent, integrations, createIssue };
}

const draftBody = { channel: CHANNEL, body: 'Add an alarm\n\nAdd an alarm\n\nIncident: Acme 4\nhttps://app/o/acme/incidents/inc-1', kind: 'jira-create' };

describe('CommsService.draft: a Jira channel (review finding 1)', () => {
  it('the generic route (no extra) can never draft one', async () => {
    const h = harness();
    await expect(h.service.draft(SLUG, INCIDENT, 'user-1', draftBody)).rejects.toMatchObject({ response: { error: 'jira-follow-up-mismatch' } });
    expect(h.appendEvent).not.toHaveBeenCalled();
  });

  it('refuses another project, whatever the body', async () => {
    const h = harness();
    await expect(h.service.draft(SLUG, INCIDENT, 'user-1', { ...draftBody, channel: `jira:create:OTHER:${FU}` }, { followUpId: FU })).rejects.toMatchObject({
      response: { error: 'jira-project-not-configured' },
    });
    expect(h.appendEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['a kind other than jira-create', { ...draftBody, kind: 'status-update' }, { followUpId: FU }, 'kind-not-eligible-for-jira-channel'],
    ['a malformed channel', { ...draftBody, channel: 'jira:transition:OPS:x' }, { followUpId: FU }, 'invalid-jira-channel'],
    ['a follow-up id that is not the channel one', draftBody, { followUpId: OTHER_FU }, 'jira-follow-up-mismatch'],
  ])('refuses %s', async (_label, body, extra, error) => {
    const h = harness();
    await expect(h.service.draft(SLUG, INCIDENT, 'user-1', body, extra)).rejects.toMatchObject({ response: { error } });
    expect(h.appendEvent).not.toHaveBeenCalled();
  });

  it('refuses a follow-up that does not exist on this incident', async () => {
    const h = harness({ events: [followUpCreated(OTHER_FU)] });
    await expect(h.service.draft(SLUG, INCIDENT, 'user-1', draftBody, { followUpId: FU })).rejects.toMatchObject({ response: { error: 'no-unlinked-follow-up' } });
  });

  it('refuses a follow-up that is already linked', async () => {
    const h = harness({
      events: [followUpCreated(), { seq: 1, type: 'followup.linked', actorType: 'human', payload: { followUpId: FU, issueKey: 'OPS-1', issueUrl: 'https://x/browse/OPS-1' } }],
    });
    await expect(h.service.draft(SLUG, INCIDENT, 'user-1', draftBody, { followUpId: FU })).rejects.toMatchObject({ response: { error: 'no-unlinked-follow-up' } });
  });

  it('refuses when writes are not enabled, and in a practice room', async () => {
    const off = harness({ access: { ok: false, reason: 'writes-disabled' } });
    await expect(off.service.draft(SLUG, INCIDENT, 'user-1', draftBody, { followUpId: FU })).rejects.toMatchObject({
      response: { error: 'jira-writes-not-enabled', reason: 'writes-disabled' },
    });
    const demo = harness({ events: [followUpCreated(), { seq: 1, type: 'demo.marked', actorType: 'system', payload: { synthetic: true } }] });
    await expect(demo.service.draft(SLUG, INCIDENT, 'user-1', draftBody, { followUpId: FU })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('drafts when everything lines up', async () => {
    const h = harness();
    const r = await h.service.draft(SLUG, INCIDENT, 'user-1', draftBody, { followUpId: FU });
    expect(r.status).toBe('drafted');
    expect(h.timeline.at(-1)).toMatchObject({ type: 'comms.message.drafted', payload: { channel: CHANNEL, kind: 'jira-create', followUpId: FU } });
  });

  it('draftOnce runs the same refusals', async () => {
    const h = harness();
    await expect(
      h.service.draftOnce(SLUG, INCIDENT, { idempotencyKey: 'k', channel: `jira:create:OTHER:${FU}`, body: 'x', kind: 'jira-create', extra: { followUpId: FU }, actor: { type: 'human', id: 'user-1' } }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('approvals of a Jira message (review finding 3)', () => {
  async function drafted() {
    const h = harness();
    const d = await h.service.draft(SLUG, INCIDENT, 'user-1', draftBody, { followUpId: FU });
    return { ...h, d };
  }

  it('a standing approval is refused before anything is written', async () => {
    const h = await drafted();
    const before = h.timeline.length;
    await expect(h.service.approve(SLUG, INCIDENT, 'user-1', h.d.messageId, h.d.version, { viaStandingApproval: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.timeline).toHaveLength(before);
  });

  it('a rule approval is refused before anything is written', async () => {
    const h = await drafted();
    const before = h.timeline.length;
    await expect(h.service.approveByRule(SLUG, INCIDENT, h.d.messageId, h.d.version, 'catch-up-brief')).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.timeline).toHaveLength(before);
  });

  it("a member's own approval opens the gate, and the send creates the issue once", async () => {
    const h = await drafted();
    await h.service.approve(SLUG, INCIDENT, 'user-1', h.d.messageId, h.d.version);
    expect(canSend(reduceMessage(h.d.messageId, h.timeline), true).ok).toBe(true);
    const sent = await h.service.send(SLUG, INCIDENT, 'user-1', h.d.messageId);
    expect(sent).toMatchObject({ status: 'sent', simulated: false, output: JSON.stringify({ key: 'OPS-7' }) });
    expect(h.createIssue).toHaveBeenCalledTimes(1);
    expect(h.createIssue.mock.calls[0][0]).toMatchObject({ projectKey: 'OPS', labels: [`landfall-fu-${FU}`] });
    const again = await h.service.send(SLUG, INCIDENT, 'user-1', h.d.messageId);
    expect(again).toMatchObject({ status: 'rejected', reason: 'already-sent' });
    expect(h.createIssue).toHaveBeenCalledTimes(1);
  });
});

describe('deliveryFor a Jira channel (review finding 3)', () => {
  it("answers with Jira's own write readiness, never the simulation adapter", async () => {
    const ready = harness({ ready: true });
    expect(await ready.service.deliveryFor(SLUG, CHANNEL, INCIDENT)).toEqual({ channel: CHANNEL, connected: true });
    expect(ready.integrations.commsProviderReady).toHaveBeenCalledWith(SLUG, 'jira');
    const notReady = harness({ ready: false });
    expect(await notReady.service.deliveryFor(SLUG, CHANNEL, INCIDENT)).toEqual({ channel: CHANNEL, connected: false });
  });

  it('a practice room delivers nowhere', async () => {
    const h = harness({ events: [followUpCreated(), { seq: 1, type: 'demo.marked', actorType: 'system', payload: { synthetic: true } }] });
    expect(await h.service.deliveryFor(SLUG, CHANNEL, INCIDENT)).toEqual({ channel: CHANNEL, connected: false });
  });
});
