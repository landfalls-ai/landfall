// catch-up.service.spec.ts: the handoff brief and the resolve summary
// (specs/20261017-103618-handoff-brief, T014 + T026), against an in-memory
// timeline that enforces `expectedSeq` the way the real append does, so the
// at-most-once properties are exercised rather than assumed. Comms is a fake
// that writes the same `comms.message.*` events the real service does, so the
// reconcile path reads real comms state through `reduceMessage`.
import { ConflictException } from '@nestjs/common';
import type { AppConfigService } from '@landfall/config';
import type { DomainEvent } from '@landfall/events';
import type { PrismaService } from '@landfall/persistence';
import type { CommsService } from '../comms/comms.service';
import type { EdgeService } from '../edge/edge.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { OnCallService } from './oncall.service';
import { CATCHUP_SENT, CatchUpService, locateStatusChange, resolveTransitionAt, type CatchUpSentPayload } from './catch-up.service';
import { CatchUpResolveListener } from './catch-up-resolve.listener';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-10-17T12:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const HANDOFF_KEY = `${INCIDENT}:SCHED1:2026-10-17T11:00:00.000Z`;

interface Ev {
  seq: number;
  type: string;
  actorType?: 'human' | 'system';
  actorId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

function responder(responderId: string, displayName: string, email?: string) {
  return { responderId, displayName, ...(email ? { email } : {}), slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: 'P1' };
}

function scheduleResolved(current: unknown[], at = minutesAgo(55)): Omit<Ev, 'seq'> {
  return {
    type: 'oncall.schedule.resolved',
    actorType: 'system',
    occurredAt: at,
    payload: {
      outcome: 'resolved',
      scheduleRef: 'SCHED1',
      current: { responders: current, startsAt: '2026-10-17T11:00:00.000Z', endsAt: '2026-10-17T19:00:00.000Z' },
      next: null,
      query: 'q',
      at,
    },
  };
}

function handoff(incoming = 'r2', outgoing = 'r1', at = minutesAgo(50)): Omit<Ev, 'seq'> {
  return {
    type: 'oncall.handoff.occurred',
    actorType: 'system',
    occurredAt: at,
    payload: {
      scheduleRef: 'SCHED1',
      outgoingResponderId: outgoing,
      outgoingDisplayName: 'Dana',
      incomingResponderId: incoming,
      incomingDisplayName: 'Ravi',
      handoffAt: '2026-10-17T11:00:00.000Z',
      sourceLookupSeq: 0,
      idempotencyKey: HANDOFF_KEY,
    },
  };
}

const statusChanged = (status: string, at = minutesAgo(1)): Omit<Ev, 'seq'> => ({
  type: 'status.changed',
  actorType: 'human',
  actorId: 'u-dana',
  occurredAt: at,
  payload: { status, displayName: 'Dana Ops', note: 'Rolled back the origin deploy' },
});

const FRAME = {
  incident: { title: 'Checkout errors' },
  asOfSeq: 3,
  brief: {
    established: [{ seq: 3, statement: 'DB connection pool exhausted on shop-db', by: 'Dana Ops', basis: 'admitted' }],
    workingTheory: [{ seq: 4, statement: 'Maybe the cache is cold', by: 'Beacon', basis: 'working-theory' }],
    disproved: [{ seq: 2, statement: 'Not the CDN', by: 'Ravi', basis: 'ruled-out-claim' }],
    open: [],
    awaitingDecision: [],
    catchUp: { asOf: '2026-10-17T11:58:00.000Z' },
  },
};

interface Opts {
  autoSend?: boolean;
  open?: boolean;
  send?: { status: 'sent'; simulated: boolean } | { status: 'failed'; reason: string } | { status: 'rejected'; reason: string };
  /** The incoming responder's saved contact order (specs/20261017-oncall-contact-details). */
  contact?: { order: Array<'slack' | 'email' | 'phone'>; hasPhone: boolean; secondEmail?: string };
}

function harness(seed: Array<Omit<Ev, 'seq'>>, opts: Opts = {}) {
  const timeline: Ev[] = seed.map((e, seq) => ({ ...e, seq }));
  const nextSeq = () => (timeline.length ? Math.max(...timeline.map((e) => e.seq)) + 1 : 0);
  const push = (type: string, payload: Record<string, unknown>, actorType: 'human' | 'system', actorId: string) =>
    timeline.push({ seq: nextSeq(), type, actorType, actorId, occurredAt: NOW.toISOString(), payload });

  const appendSystemEvent = jest.fn(async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorId: string) => {
    if (dto.expectedSeq !== nextSeq()) throw new ConflictException('seq conflict');
    push(dto.type, dto.payload, 'system', actorId);
    return {};
  });
  const incidents = {
    getTimeline: jest.fn(async () => timeline.map((e) => ({ ...e }))),
    getDisplayId: jest.fn(async () => 'Acme 42'),
    appendSystemEvent,
  } as unknown as IncidentsService;

  const sendResult = opts.send ?? { status: 'sent', simulated: true };
  const comms = {
    approve: jest.fn(),
    approveByRule: jest.fn(async (_s: string, _i: string, messageId: string, version: string, rule: string) => {
      push('comms.message.approved', { messageId, version, approvedBy: 'oncall-service', rule }, 'system', 'oncall-service');
      return { messageId, status: 'approved' };
    }),
    send: jest.fn(async (_s: string, _i: string, _sender: string, messageId: string) => {
      if (sendResult.status === 'sent') {
        push('comms.message.sent', { messageId, version: 'v', simulated: sendResult.simulated }, 'human', 'oncall-service');
        return { messageId, status: 'sent', simulated: sendResult.simulated };
      }
      if (sendResult.status === 'failed') push('comms.message.failed', { messageId, version: 'v', reason: sendResult.reason }, 'human', 'oncall-service');
      return { messageId, status: sendResult.status, reason: sendResult.reason };
    }),
  };
  const oncall = {
    isOpen: jest.fn(async () => opts.open ?? true),
    contactFor: jest.fn(async () => opts.contact),
    assembleJoinState: jest.fn(async () => ({
      resolution: {},
      joinStates: [
        { responderId: 'r5', displayName: 'Paged Pat', join: 'not-joined', role: 'primary', initials: 'PP' },
        { responderId: 'r6', displayName: 'Never Paged', join: 'not-joined', role: 'secondary', initials: 'NP' },
        { responderId: 'r7', displayName: 'Joined Jo', join: 'joined-present', role: 'other', initials: 'JJ' },
      ],
      sentAtByResponder: new Map([['r5', minutesAgo(20)], ['r7', minutesAgo(20)]]),
    })),
  } as unknown as OnCallService;
  const edge = { readRoomFrame: jest.fn(async () => FRAME) } as unknown as EdgeService;
  const config = { catchUpAutoSend: opts.autoSend ?? true, webBaseUrl: 'https://app.landfalls.ai/' } as unknown as AppConfigService;

  const service = new CatchUpService(incidents, oncall, comms as unknown as CommsService, edge, config);
  const sent = () => timeline.filter((e) => e.type === CATCHUP_SENT).map((e) => e.payload as unknown as CatchUpSentPayload);
  const drafts = () => timeline.filter((e) => e.type === 'comms.message.drafted');
  return { service, timeline, comms, oncall, sent, drafts, appendSystemEvent };
}

const REACHABLE = [responder('r2', 'Ravi', 'ravi@acme.example')];

describe('CatchUpService.readCatchUp', () => {
  it('labels the view, includes only pages that were sent and not joined, and keeps the theory as unconfirmed', async () => {
    const { service } = harness([]);
    const view = await service.readCatchUp(SLUG, INCIDENT, 'room');
    expect(view.incidentLabel).toBe('Acme 42');
    expect(view.asOf).toBe('2026-10-17T11:58:00.000Z');
    expect(view.pagesIncluded).toBe(true);
    const pages = view.pending.items.filter((i) => i.kind === 'unacked-page').map((i) => i.text);
    expect(pages).toEqual(['Paged Pat was paged and has not joined yet']);
    expect(view.pending.items.some((i) => i.kind === 'unconfirmed')).toBe(true);
  });

  it('the external audience carries no pages and no working theory', async () => {
    const { service } = harness([]);
    const view = await service.readCatchUp(SLUG, INCIDENT, 'external');
    expect(view.pagesIncluded).toBe(false);
    expect(JSON.stringify(view)).not.toContain('cache is cold');
  });
});

describe('CatchUpService.deliverPendingHandoffBriefs (T014)', () => {
  it('delivered (a real send): one draft, a rule approval, one send, one catchup.sent', async () => {
    const h = harness([scheduleResolved(REACHABLE), handoff()], { send: { status: 'sent', simulated: false } });
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);

    expect(h.drafts()).toHaveLength(1);
    const draft = h.drafts()[0].payload;
    expect(draft).toMatchObject({ kind: 'catch-up-handoff', channel: 'email:ravi@acme.example', idempotencyKey: `handoff:${HANDOFF_KEY}:responder` });
    expect(h.comms.approveByRule).toHaveBeenCalledWith(SLUG, INCIDENT, draft['messageId'], draft['version'], 'catch-up-brief');
    expect(h.comms.approve).not.toHaveBeenCalled();
    expect(h.comms.send).toHaveBeenCalledTimes(1);
    expect(h.sent()).toEqual([
      expect.objectContaining({
        moment: 'handoff',
        triggerKey: `handoff:${HANDOFF_KEY}`,
        destination: { kind: 'responder', displayName: 'Ravi', responderRef: 'r2' },
        channel: 'email',
        outcome: 'delivered',
        messageId: draft['messageId'],
      }),
    ]);
  });

  it('the incoming responder\'s saved order picks the channel; the choice is recorded by kind only (contact details M3/M4)', async () => {
    const h = harness([scheduleResolved([responder('r2', 'Ravi')]), handoff()], { contact: { order: ['phone', 'email'], hasPhone: true, secondEmail: 'ravi.home@example.org' } });
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    const draft = h.drafts()[0].payload;
    expect(draft).toMatchObject({ channel: 'email:ravi.home@example.org', contactChoice: { preferred: 'phone', used: 'email', note: 'phone-unsupported' } });
    expect(h.oncall.contactFor).toHaveBeenCalledWith(SLUG, expect.objectContaining({ responderId: 'r2' }));
  });

  it('no saved order: the draft is today\'s, with no contactChoice', async () => {
    const h = harness([scheduleResolved(REACHABLE), handoff()]);
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    expect(h.drafts()[0].payload).not.toHaveProperty('contactChoice');
  });

  it('the body is the external copy: known and tried, no working theory, the plain room link', async () => {
    const h = harness([scheduleResolved(REACHABLE), handoff()]);
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    const body = String(h.drafts()[0].payload['body']);
    expect(body).toContain('Handoff brief: Acme 42, Checkout errors');
    expect(body).toContain('DB connection pool exhausted on shop-db');
    expect(body).toContain('Not the CDN');
    expect(body).not.toContain('cache is cold');
    expect(body).toContain(`Open the room: https://app.landfalls.ai/o/${SLUG}/incidents/${INCIDENT}`);
    expect(body).not.toContain('ticket=');
  });

  it('simulated: recorded as simulated, never as delivered', async () => {
    const h = harness([scheduleResolved(REACHABLE), handoff()], { send: { status: 'sent', simulated: true } });
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    expect(h.sent()).toEqual([expect.objectContaining({ outcome: 'simulated', channel: 'email' })]);
  });

  it('failed: one attempt only, recorded with the reason, never retried on the next tick', async () => {
    const h = harness([scheduleResolved(REACHABLE), handoff()], { send: { status: 'failed', reason: 'smtp refused' } });
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    expect(h.comms.send).toHaveBeenCalledTimes(1);
    expect(h.drafts()).toHaveLength(1);
    expect(h.sent()).toEqual([expect.objectContaining({ outcome: 'failed', reason: 'smtp refused' })]);
  });

  it('unreachable: decided before any draft, so nothing undeliverable sits on the timeline', async () => {
    const h = harness([scheduleResolved([responder('r2', 'Ravi')]), handoff()]);
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    expect(h.drafts()).toHaveLength(0);
    expect(h.comms.send).not.toHaveBeenCalled();
    expect(h.sent()).toEqual([expect.objectContaining({ outcome: 'unreachable', reason: 'no-channel' })]);
  });

  it.each([
    ['same-person', [scheduleResolved(REACHABLE), handoff('r2', 'r2')], {}, { outcome: 'skipped', reason: 'same-person' }],
    ['resolved', [scheduleResolved(REACHABLE), handoff()], { open: false }, { outcome: 'skipped', reason: 'resolved' }],
    [
      'synthetic',
      [{ type: 'demo.marked', actorType: 'system' as const, payload: { synthetic: true } }, scheduleResolved(REACHABLE), handoff()],
      {},
      { outcome: 'skipped-synthetic' },
    ],
    ['auto-send-off', [scheduleResolved(REACHABLE), handoff()], { autoSend: false }, { outcome: 'skipped', reason: 'auto-send-off' }],
    ['responder-not-found', [scheduleResolved(REACHABLE), handoff('r9')], {}, { outcome: 'skipped', reason: 'responder-not-found' }],
  ])('%s: recorded once, with nothing drafted or sent', async (_name, seed, opts, expected) => {
    const h = harness(seed as Array<Omit<Ev, 'seq'>>, opts as Opts);
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    expect(h.sent()).toHaveLength(1);
    expect(h.sent()[0]).toMatchObject(expected);
    expect(h.drafts()).toHaveLength(0);
    expect(h.comms.send).not.toHaveBeenCalled();
  });

  it('a second call is a no-op', async () => {
    const h = harness([scheduleResolved(REACHABLE), handoff()]);
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    const writes = h.appendSystemEvent.mock.calls.length;
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    expect(h.appendSystemEvent.mock.calls.length).toBe(writes);
    expect(h.comms.send).toHaveBeenCalledTimes(1);
    expect(h.sent()).toHaveLength(1);
  });

  it('ignores a handoff older than 24 hours', async () => {
    const h = harness([scheduleResolved(REACHABLE, minutesAgo(26 * 60)), handoff('r2', 'r1', minutesAgo(25 * 60))]);
    await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
    expect(h.sent()).toHaveLength(0);
    expect(h.drafts()).toHaveLength(0);
  });

  describe('an existing draft with no catchup.sent (a crash after drafting) is reconciled, never re-sent', () => {
    const draft = (at: string): Omit<Ev, 'seq'> => ({
      type: 'comms.message.drafted',
      actorType: 'system',
      occurredAt: at,
      payload: { messageId: 'msg-old', version: 'v', channel: 'email:ravi@acme.example', body: 'b', kind: 'catch-up-handoff', idempotencyKey: `handoff:${HANDOFF_KEY}:responder` },
    });

    it('sent before the crash: recorded from the comms state', async () => {
      const h = harness([
        scheduleResolved(REACHABLE),
        handoff(),
        draft(minutesAgo(30)),
        { type: 'comms.message.sent', actorType: 'human', payload: { messageId: 'msg-old', version: 'v', simulated: true } },
      ]);
      await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
      expect(h.comms.send).not.toHaveBeenCalled();
      expect(h.comms.approveByRule).not.toHaveBeenCalled();
      expect(h.sent()).toEqual([expect.objectContaining({ outcome: 'simulated', messageId: 'msg-old', channel: 'email' })]);
    });

    it('neither sent nor failed, and old: recorded as failed, interrupted', async () => {
      const h = harness([scheduleResolved(REACHABLE), handoff(), draft(minutesAgo(30))]);
      await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
      expect(h.comms.send).not.toHaveBeenCalled();
      expect(h.sent()).toEqual([expect.objectContaining({ outcome: 'failed', reason: 'interrupted', messageId: 'msg-old' })]);
    });

    it('neither sent nor failed, and young: another writer holds it, so nothing is recorded yet', async () => {
      const h = harness([scheduleResolved(REACHABLE), handoff(), draft(minutesAgo(1))]);
      await h.service.deliverPendingHandoffBriefs(SLUG, INCIDENT, NOW);
      expect(h.comms.send).not.toHaveBeenCalled();
      expect(h.sent()).toHaveLength(0);
    });
  });
});

describe('CatchUpService.postResolveSummary (T026)', () => {
  const channelBound: Omit<Ev, 'seq'> = { type: 'oncall.channel.bound', actorType: 'system', payload: { channelRef: '#inc-checkout', created: true } };

  it('one room post per transition, carrying the room view; a duplicate call is a no-op', async () => {
    const h = harness([statusChanged('resolved')]);
    await h.service.postResolveSummary(SLUG, INCIDENT, 0, NOW);
    await h.service.postResolveSummary(SLUG, INCIDENT, 0, NOW);
    expect(h.sent()).toHaveLength(1);
    expect(h.sent()[0]).toMatchObject({ moment: 'resolve', triggerKey: 'resolve:0', destination: { kind: 'room' }, channel: 'room', reResolution: false });
    expect(h.sent()[0].view).toMatchObject({ audience: 'room', incidentLabel: 'Acme 42' });
    expect(h.drafts()).toHaveLength(0); // no channel bound
  });

  it('a re-resolution is labelled', async () => {
    const h = harness([statusChanged('resolved'), statusChanged('open'), statusChanged('resolved')]);
    await h.service.postResolveSummary(SLUG, INCIDENT, 2, NOW);
    expect(h.sent()).toEqual([expect.objectContaining({ triggerKey: 'resolve:2', reResolution: true })]);
  });

  it('a status change that is not a transition into resolved posts nothing', async () => {
    const h = harness([statusChanged('resolved'), statusChanged('closed')]);
    await h.service.postResolveSummary(SLUG, INCIDENT, 1, NOW);
    expect(h.sent()).toHaveLength(0);
  });

  it('a bound channel gets the external summary under "Still open at resolution", once', async () => {
    const h = harness([channelBound, statusChanged('resolved')]);
    await h.service.postResolveSummary(SLUG, INCIDENT, 1, NOW);
    await h.service.postResolveSummary(SLUG, INCIDENT, 1, NOW);
    expect(h.comms.send).toHaveBeenCalledTimes(1);
    const body = String(h.drafts()[0].payload['body']);
    expect(h.drafts()[0].payload).toMatchObject({ channel: '#inc-checkout', kind: 'catch-up-resolve', idempotencyKey: 'resolve:1:channel' });
    expect(body).toContain('Still open at resolution');
    expect(body).toContain('Resolved by Dana Ops. Rolled back the origin deploy');
    expect(body).not.toContain('cache is cold');
    expect(h.sent().map((s) => s.destination.kind).sort()).toEqual(['channel', 'room']);
    expect(h.sent().find((s) => s.destination.kind === 'channel')).toMatchObject({
      channel: 'channel-mirror',
      outcome: 'simulated',
      destination: { kind: 'channel', channelLabel: '#inc-checkout' },
    });
  });

  it('a synthetic incident gets the room post and no channel send', async () => {
    const h = harness([{ type: 'demo.marked', actorType: 'system', payload: { synthetic: true } }, channelBound, statusChanged('resolved')]);
    await h.service.postResolveSummary(SLUG, INCIDENT, 2, NOW);
    expect(h.sent().map((s) => s.destination.kind)).toEqual(['room']);
    expect(h.drafts()).toHaveLength(0);
    expect(h.comms.send).not.toHaveBeenCalled();
  });

  it('automatic sending off: the room post still happens, the channel is not drafted', async () => {
    const h = harness([channelBound, statusChanged('resolved')], { autoSend: false });
    await h.service.postResolveSummary(SLUG, INCIDENT, 1, NOW);
    expect(h.sent().map((s) => s.destination.kind)).toEqual(['room']);
    expect(h.drafts()).toHaveLength(0);
  });
});

describe('locateStatusChange', () => {
  const tl = [statusChanged('resolved', minutesAgo(10)), statusChanged('open', minutesAgo(5)), statusChanged('resolved', minutesAgo(1))].map((e, seq) => ({ seq, ...e }));

  it('finds the status change written at the instant the event names', () => {
    expect(locateStatusChange(tl, { status: 'resolved', occurredAt: minutesAgo(10) })).toBe(0);
    expect(locateStatusChange(tl, { status: 'RESOLVED', occurredAt: minutesAgo(1) })).toBe(2);
  });

  it('finds nothing rather than guessing when no change matches the time', () => {
    expect(locateStatusChange(tl, { status: 'resolved', occurredAt: minutesAgo(3) })).toBeUndefined();
  });

  it('without a time, the newest change with that status', () => {
    expect(locateStatusChange(tl, { status: 'resolved' })).toBe(2);
  });
});

describe('resolveTransitionAt', () => {
  it('mitigated counts as a resolve (the five-status set)', () => {
    const tl = [{ seq: 0, ...statusChanged('mitigated') }];
    expect(resolveTransitionAt(tl, 0)).toMatchObject({ transition: true, reResolution: false, by: 'Dana Ops' });
  });
});

describe('CatchUpResolveListener (T026)', () => {
  function listener(postResolveSummaryForEvent = jest.fn().mockResolvedValue(undefined)) {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(0), organization: { findUnique: jest.fn().mockResolvedValue({ slug: SLUG }) } };
    const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) } as unknown as PrismaService;
    const config = { runsBackgroundRole: () => true } as unknown as AppConfigService;
    const bus = { subscribe: jest.fn() };
    const l = new CatchUpResolveListener(config, bus as never, prisma, { postResolveSummaryForEvent } as unknown as CatchUpService);
    return { l, postResolveSummary: postResolveSummaryForEvent, bus };
  }
  const event = (over: Partial<DomainEvent> = {}): DomainEvent =>
    ({
      id: 'e1',
      tenantId: TENANT_ID,
      type: 'status.changed',
      streamKey: `incident:${INCIDENT}`,
      seq: 7,
      actorType: 'human',
      actorId: 'u-dana',
      payload: { status: 'resolved' },
      occurredAt: minutesAgo(1),
      ...over,
    }) as DomainEvent;

  it('subscribes when it owns the reactors role', async () => {
    const { l, bus } = listener();
    await l.onModuleInit();
    expect(bus.subscribe).toHaveBeenCalledWith('landfall.events.*.incident.*', expect.any(Function));
  });

  it('a human resolve hands the slug, incident, status and time over, never the bus seq', async () => {
    const { l, postResolveSummary } = listener();
    await l.onEvent(event());
    expect(postResolveSummary).toHaveBeenCalledWith(SLUG, INCIDENT, { status: 'resolved', occurredAt: minutesAgo(1) });
  });

  it('mitigated triggers it', async () => {
    const { l, postResolveSummary } = listener();
    await l.onEvent(event({ payload: { status: 'mitigated' } }));
    expect(postResolveSummary).toHaveBeenCalledTimes(1);
  });

  it('a system actor does not', async () => {
    const { l, postResolveSummary } = listener();
    await l.onEvent(event({ actorType: 'system' }));
    expect(postResolveSummary).not.toHaveBeenCalled();
  });

  it('a non-resolving status does not', async () => {
    const { l, postResolveSummary } = listener();
    await l.onEvent(event({ payload: { status: 'investigating' } }));
    expect(postResolveSummary).not.toHaveBeenCalled();
  });

  it('swallows a failure', async () => {
    const { l } = listener(jest.fn().mockRejectedValue(new Error('db down')));
    await expect(l.onEvent(event())).resolves.toBeUndefined();
  });

  it('a duplicate bus delivery is a no-op end to end: one room post', async () => {
    const h = harness([statusChanged('resolved')]);
    const { l } = listener(jest.fn((s: string, i: string, at: { status: string; occurredAt?: string }) => h.service.postResolveSummaryForEvent(s, i, at, NOW)));
    // The bus seq is the outbox's 1-based stream counter; the timeline seq is 0.
    await l.onEvent(event({ seq: 1 }));
    await l.onEvent(event({ seq: 1 }));
    expect(h.sent()).toHaveLength(1);
  });
});
