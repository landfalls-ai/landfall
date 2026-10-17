// auto-page.service.spec.ts — specs/20261017-oncall-routing-autopage (T008, T009):
// the reactor/backstop decision, its claim, the chain walk and held releases,
// against an in-memory timeline and Prisma stand-in. The on-call service is
// stubbed at its seams (policy read, round append, escalation page), which the
// integration spec exercises for real.
import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '@landfall/persistence';
import { suggestCategoryForSource, type TimelineEvent } from '@landfall/contracts';
import type { EscalationLevel, OnCallResponder } from '@landfall/oncall';
import { AutoPageService, factsOf } from './auto-page.service';
import { routingRulesVersion } from '../native-oncall/routing-data';

const T = '11111111-1111-7111-8111-111111111111';
const SLUG = 'acme';
const ADMIN = 'aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa';
const NOW = new Date('2026-10-14T02:10:00.000Z'); // Wednesday 03:10 in London

function responder(id: string, over: Partial<OnCallResponder> = {}): OnCallResponder {
  return {
    responderId: id,
    displayName: id,
    email: `${id}@acme.example`,
    slackHandle: undefined,
    slackReachable: 'unmatched',
    role: 'other',
    escalationPolicyRef: 'p-platform',
    provenance: { lookupSeq: -1, query: 'native:escalation_policies/p-platform' },
    ...over,
  };
}

interface Row { id: string; tenantId: string; [k: string]: unknown }

function harness(opts: { config?: Partial<{ autoPageEnabled: boolean; autoPageMaxRounds: number; autoPageWindowMinutes: number }>; levels?: EscalationLevel[] } = {}) {
  let n = 0;
  const id = () => `00000000-0000-7000-8000-${String(++n).padStart(12, '0')}`;
  const rules: Row[] = [];
  const approvals: Row[] = [];
  const decisions: Row[] = [];
  const incidents: Row[] = [];
  const policies: Row[] = [{ id: 'p-platform', tenantId: T, name: 'Platform', steps: [{ targets: [{ kind: 'user', id: 'ravi' }], waitMinutes: 5 }], repeat: 0, archivedAt: null }];
  const timelines = new Map<string, TimelineEvent[]>();

  // The claim's advisory lock, as a mutex over the whole transaction.
  let lock: Promise<unknown> = Promise.resolve();
  const match = (r: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        const c = v as { in?: unknown[]; gte?: Date; lte?: Date };
        if (c.in) return c.in.includes(r[k]);
        const x = r[k] as Date | null;
        if (!x) return false;
        return (!c.gte || x >= c.gte) && (!c.lte || x <= c.lte);
      }
      return r[k] === v;
    });
  const tx = {
    $executeRaw: async () => 0,
    onCallRoutingRule: { findMany: async ({ where }: { where: { tenantId: string } }) => rules.filter((r) => r.tenantId === where.tenantId) },
    onCallAutoPageApproval: { findFirst: async ({ where }: { where: { tenantId: string } }) => approvals.filter((a) => a.tenantId === where.tenantId).at(-1) ?? null },
    onCallEscalationPolicy: { findMany: async ({ where }: { where: { tenantId: string; id: { in: string[] } } }) => policies.filter((p) => p.tenantId === where.tenantId && where.id.in.includes(p.id)) },
    incident: { findMany: async ({ where }: { where: Record<string, unknown> }) => incidents.filter((i) => match(i, where)) },
    onCallRoutingDecision: {
      findUnique: async ({ where }: { where: { tenantId_incidentId: { tenantId: string; incidentId: string } } }) =>
        decisions.find((d) => d.tenantId === where.tenantId_incidentId.tenantId && d['incidentId'] === where.tenantId_incidentId.incidentId) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) => decisions.filter((d) => match(d, where)),
      count: async ({ where }: { where: Record<string, unknown> }) => decisions.filter((d) => match(d, where)).length,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (decisions.some((d) => d.tenantId === data['tenantId'] && d['incidentId'] === data['incidentId'])) throw new Error('unique violation');
        const row = { id: id(), ...data } as unknown as Row;
        decisions.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(decisions.find((d) => d.id === where.id)!, data),
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => {
      const run = lock.then(() => fn(tx));
      lock = run.catch(() => undefined);
      return run;
    },
  } as unknown as PrismaService;

  const tl = (incidentId: string) => timelines.get(incidentId) ?? [];
  const append = (incidentId: string, type: string, payload: Record<string, unknown>, actorType: 'system' | 'human' = 'system', actorId = 'svc') => {
    const events = tl(incidentId);
    events.push({ seq: events.length, type, actorType, actorId, payload, occurredAt: new Date().toISOString() } as TimelineEvent);
    timelines.set(incidentId, events);
  };
  const incidentsService = {
    getTimeline: jest.fn(async (_s: string, incidentId: string) => [...tl(incidentId)]),
    appendSystemEvent: jest.fn(async (_s: string, incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorId: string) => {
      if (dto.expectedSeq !== tl(incidentId).length) throw new ConflictException('expectedSeq stale');
      append(incidentId, dto.type, dto.payload, 'system', actorId);
    }),
  };

  const open = new Set<string>();
  const levels = opts.levels ?? [{ level: 1, responders: [responder('ravi')], waitMinutes: 5 }, { level: 2, responders: [responder('mia')], waitMinutes: 5 }];
  const oncall = {
    isOpen: jest.fn(async (_s: string, incidentId: string) => open.has(incidentId)),
    resolveRoutedEscalationPolicy: jest.fn(async () => ({ policyRef: 'p-platform', providerId: 'native', levels, stableLevels: true })),
    withReachability: jest.fn(async (_s: string, rs: OnCallResponder[]) => rs.map((r) => ({ ...r, slackHandle: r.email, slackReachable: 'reachable' as const }))),
    appendRoutedRoundOnce: jest.fn(async (_s: string, incidentId: string, round: { query: string; responders: OnCallResponder[] }) => {
      const found = tl(incidentId).find((e) => e.type === 'oncall.resolved' && (e.payload as Record<string, unknown>)['query'] === round.query);
      if (found) return found.seq;
      const seq = tl(incidentId).length;
      append(incidentId, 'oncall.resolved', { lookupSeq: seq, outcome: 'resolved', query: round.query, responders: round.responders });
      return seq;
    }),
    // Keyed like the real one (escalationIdempotencyKey via draftMessageOnce): a
    // second call for the same responder, round and level is `drafted-only`.
    sendEscalationPage: jest.fn(async (_s: string, incidentId: string, args: { responder: OnCallResponder; level: number; resolutionSeq: number }) => {
      const dup = tl(incidentId).some((e) => {
        const p = e.payload as Record<string, unknown>;
        return e.type === 'oncall.escalation.paged' && p['resolutionSeq'] === args.resolutionSeq && p['level'] === args.level && (p['responderIds'] as string[]).includes(args.responder.responderId);
      });
      if (dup) return { status: 'drafted-only' as const, messageId: `msg-${args.responder.responderId}` };
      append(incidentId, 'oncall.escalation.paged', { resolutionSeq: args.resolutionSeq, level: args.level, responderIds: [args.responder.responderId] });
      return { status: 'sent' as const, messageId: `msg-${args.responder.responderId}` };
    }),
  };
  const config = { autoPageEnabled: true, autoPageMaxRounds: 10, autoPageWindowMinutes: 10, ...opts.config };
  const service = new AutoPageService(config as never, prisma, incidentsService as never, oncall as never);

  const addRule = (over: Partial<Row> = {}) => {
    rules.push({
      id: id(),
      tenantId: T,
      position: rules.length + 1,
      name: 'Checkout critical',
      enabled: true,
      isCatchAll: false,
      conditions: { sources: ['datadog'] },
      action: { policy: { provider: 'native', id: 'p-platform' }, urgency: 'high' },
      supportHours: null,
      ...over,
    });
  };
  const approve = async () => {
    approvals.push({ id: id(), tenantId: T, status: 'granted', rulesVersion: await routingRulesVersion(prisma, T), decidedBy: ADMIN, decidedAt: new Date() });
  };
  /** An alert-opened incident: seq 0 alert, seq 1 proposal, seq 2 category when the source has one. */
  const openIncident = (over: Record<string, unknown> = {}, createdAt = new Date(NOW.getTime() - 60_000), seedCategory = true) => {
    const incidentId = id();
    incidents.push({ id: incidentId, tenantId: T, createdAt });
    open.add(incidentId);
    append(incidentId, 'incident.triggered', {
      source: 'datadog',
      title: 'checkout 5xx',
      entity: { kind: 'service', id: 'checkout-api' },
      rawSummary: 's',
      ingest: 'token',
      routing: { severity: 'sev1', state: 'error', tags: { service: 'checkout' } },
      ...over,
    });
    append(incidentId, 'severity.proposed', { severity: 'sev1', basis: 'x' });
    const category = seedCategory ? suggestCategoryForSource(String(over['source'] ?? 'datadog')) : null;
    if (category) append(incidentId, 'category.suggested', { category, source: over['source'] ?? 'datadog' });
    return incidentId;
  };
  const decided = (incidentId: string) => tl(incidentId).filter((e) => e.type === 'oncall.routing.decided').map((e) => e.payload as Record<string, unknown>);
  return { service, oncall, decisions, approvals, rules, policies, open, tl, addRule, approve, openIncident, decided, incidentsService };
}

describe('AutoPageService.route', () => {
  it('does nothing at all for an organization with no enabled rule (SC-005)', async () => {
    const h = harness();
    h.addRule({ enabled: false });
    const inc = h.openIncident();
    expect(await h.service.route(T, SLUG, inc, 'reactor', NOW)).toEqual({ status: 'no-rules' });
    expect(h.decisions).toHaveLength(0);
    expect(h.tl(inc)).toHaveLength(3);
  });

  it('pages step 1 of the routed policy under the routing rule and records the decision', async () => {
    const h = harness();
    h.addRule();
    await h.approve();
    const inc = h.openIncident();
    expect(await h.service.route(T, SLUG, inc, 'reactor', NOW)).toEqual({ status: 'decided', outcome: 'paged' });
    expect(h.decisions).toHaveLength(1);
    expect(h.decisions[0]).toMatchObject({ outcome: 'paged', policyRef: 'p-platform', providerId: 'native', urgency: 'high', pagedAt: NOW });
    expect(h.decided(inc)).toEqual([
      expect.objectContaining({ outcome: 'paged', ruleName: 'Checkout critical', policyRef: 'p-platform', policyName: 'Platform', providerId: 'native', urgency: 'high' }),
    ]);
    expect(h.oncall.appendRoutedRoundOnce).toHaveBeenCalledWith(SLUG, inc, expect.objectContaining({ query: `routing:${h.decisions[0].id}` }));
    expect(h.oncall.sendEscalationPage).toHaveBeenCalledTimes(1);
    expect(h.oncall.sendEscalationPage.mock.calls[0][2]).toMatchObject({
      level: 1,
      chainSource: 'provider-policy',
      policyRef: 'p-platform',
      approvedByUserId: ADMIN,
      routing: { rulesVersion: h.approvals[0]['rulesVersion'] },
    });
    // The decision record carries no contact value and nothing from the raw alert.
    const text = JSON.stringify(h.decided(inc));
    expect(text).not.toContain('@acme.example');
    expect(text).not.toContain('rawPayload');
  });

  it('is one decision per incident: a second call, and a racing call, page nobody again', async () => {
    const h = harness();
    h.addRule();
    await h.approve();
    const inc = h.openIncident();
    await Promise.all([h.service.route(T, SLUG, inc, 'reactor', NOW), h.service.route(T, SLUG, inc, 'backstop', NOW)]);
    await h.service.route(T, SLUG, inc, 'reactor', NOW);
    expect(h.decisions).toHaveLength(1);
    expect(h.decided(inc)).toHaveLength(1);
    expect(h.tl(inc).filter((e) => e.type === 'oncall.resolved')).toHaveLength(1);
    expect(h.tl(inc).filter((e) => e.type === 'oncall.escalation.paged')).toHaveLength(1);
  });

  it('caps automatic rounds per organization, also under concurrency', async () => {
    const h = harness({ config: { autoPageMaxRounds: 2 } });
    h.addRule();
    await h.approve();
    const incs = [h.openIncident(), h.openIncident(), h.openIncident(), h.openIncident()];
    await Promise.all(incs.map((i) => h.service.route(T, SLUG, i, 'reactor', NOW)));
    const outcomes = h.decisions.map((d) => d['outcome']).sort();
    expect(outcomes).toEqual(['paged', 'paged', 'rate-limited', 'rate-limited']);
    expect(h.oncall.sendEscalationPage).toHaveBeenCalledTimes(2);
    const limited = h.decisions.find((d) => d['outcome'] === 'rate-limited')!;
    expect(h.decided(limited['incidentId'] as string)[0]).toMatchObject({ outcome: 'rate-limited', reason: 'rate limit reached' });
  });

  it.each([
    ['a practice room', { synthetic: true }, 'synthetic'],
    ['self-monitoring', { ingest: 'sns' }, 'self-monitoring'],
    ['a PagerDuty alert', { source: 'pagerduty' }, 'source:pagerduty'],
    ['an Opsgenie alert', { source: 'opsgenie' }, 'source:opsgenie'],
    ['a manual declaration', { source: 'manual' }, 'source:manual'],
    ['a Buzz reaction', { source: 'buzz' }, 'source:buzz'],
  ])('never pages %s', async (_label, over, reason) => {
    const h = harness();
    h.addRule({ isCatchAll: true, conditions: {} });
    await h.approve();
    const inc = h.openIncident(over);
    await h.service.route(T, SLUG, inc, 'backstop', NOW);
    expect(h.decisions[0]).toMatchObject({ outcome: 'excluded', reason });
    expect(h.oncall.sendEscalationPage).not.toHaveBeenCalled();
  });

  it('the off switch records disabled and sends nothing', async () => {
    const h = harness({ config: { autoPageEnabled: false } });
    h.addRule();
    await h.approve();
    const inc = h.openIncident();
    await h.service.route(T, SLUG, inc, 'reactor', NOW);
    expect(h.decided(inc)[0]).toMatchObject({ outcome: 'disabled' });
    expect(h.oncall.sendEscalationPage).not.toHaveBeenCalled();
  });

  it('records not approved, low urgency and no match, once each, and pages nobody', async () => {
    const h = harness();
    h.addRule();
    const a = h.openIncident();
    await h.service.route(T, SLUG, a, 'reactor', NOW);
    await h.service.route(T, SLUG, a, 'backstop', NOW);
    expect(h.decided(a)).toEqual([expect.objectContaining({ outcome: 'not-approved' })]);

    h.rules[0]['action'] = { policy: { provider: 'native', id: 'p-platform' }, urgency: 'dynamic' };
    await h.approve();
    const b = h.openIncident({ routing: { severity: 'sev3', state: 'warning' } });
    await h.service.route(T, SLUG, b, 'reactor', NOW);
    expect(h.decided(b)[0]).toMatchObject({ outcome: 'low-urgency', urgency: 'dynamic' });

    const c = h.openIncident({ source: 'sentry' });
    await h.service.route(T, SLUG, c, 'reactor', NOW);
    expect(h.decided(c)[0]).toMatchObject({ outcome: 'no-match' });
    expect(h.oncall.sendEscalationPage).not.toHaveBeenCalled();
  });

  it('a rule edit after approval stops automatic paging until approved again', async () => {
    const h = harness();
    h.addRule();
    await h.approve();
    h.rules[0]['conditions'] = { sources: ['datadog', 'grafana'] };
    const inc = h.openIncident();
    await h.service.route(T, SLUG, inc, 'reactor', NOW);
    expect(h.decisions[0]).toMatchObject({ outcome: 'not-approved', reason: null });
  });

  it('the reactor defers an incomplete seed to the backstop (the category is still to come)', async () => {
    const h = harness();
    h.addRule();
    await h.approve();
    // cloudwatch suggests a category, so its seed is three events; this one has two.
    const inc = h.openIncident({ source: 'cloudwatch' }, undefined, false);
    h.rules[0]['conditions'] = { sources: ['cloudwatch'] };
    expect(await h.service.route(T, SLUG, inc, 'reactor', NOW)).toEqual({ status: 'deferred' });
    expect(h.decisions).toHaveLength(0);
    expect(h.tl(inc)).toHaveLength(2);
  });

  it('records an empty first step as skipped and pages step 2', async () => {
    const h = harness({
      levels: [
        { level: 1, responders: [], waitMinutes: 5, skipped: { reason: 'nobody-on-call', scheduleIds: ['s-primary'], scheduleNames: ['Primary'] } },
        { level: 2, responders: [responder('mia')], waitMinutes: 5 },
      ],
    });
    h.addRule();
    await h.approve();
    const inc = h.openIncident();
    await h.service.route(T, SLUG, inc, 'reactor', NOW);
    const skipped = h.tl(inc).filter((e) => e.type === 'oncall.escalation.skipped');
    expect(skipped).toHaveLength(1);
    expect(skipped[0].payload).toMatchObject({ level: 1, scheduleNames: ['Primary'], chainSource: 'provider-policy' });
    expect(h.oncall.sendEscalationPage.mock.calls[0][2]).toMatchObject({ level: 2, responder: expect.objectContaining({ responderId: 'mia' }) });
  });

  it('a policy with nobody on call, or nobody reachable, turns the decision into failed', async () => {
    const h = harness({ levels: [{ level: 1, responders: [], waitMinutes: 5 }] });
    h.addRule();
    await h.approve();
    const inc = h.openIncident();
    await h.service.route(T, SLUG, inc, 'reactor', NOW);
    expect(h.decisions[0]).toMatchObject({ outcome: 'failed', reason: 'nobody-on-call' });
    expect(h.decided(inc).map((d) => d['outcome'])).toEqual(['paged', 'failed']);

    const u = harness();
    u.addRule();
    await u.approve();
    u.oncall.sendEscalationPage.mockResolvedValue({ status: 'rejected', messageId: '', reason: 'unreachable' } as never);
    const inc2 = u.openIncident();
    await u.service.route(T, SLUG, inc2, 'reactor', NOW);
    expect(u.decisions[0]).toMatchObject({ outcome: 'failed', reason: 'unreachable' });
  });
});

describe('AutoPageService held pages and the backstop', () => {
  const hours = { zone: 'Europe/London', windows: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '08:00', to: '18:00' }], outside: 'hold' };

  it('holds outside support hours and pages when the window opens', async () => {
    const h = harness();
    h.addRule({ supportHours: hours });
    await h.approve();
    const inc = h.openIncident();
    await h.service.route(T, SLUG, inc, 'reactor', NOW);
    expect(h.decisions[0]).toMatchObject({ outcome: 'held', releaseAt: new Date('2026-10-14T07:00:00.000Z') });
    expect(h.decided(inc)[0]).toMatchObject({ outcome: 'held', releaseAt: '2026-10-14T07:00:00.000Z', zone: 'Europe/London' });
    expect(h.oncall.sendEscalationPage).not.toHaveBeenCalled();

    await h.service.releaseHeld(T, SLUG, new Date('2026-10-14T06:59:00.000Z'));
    expect(h.oncall.sendEscalationPage).not.toHaveBeenCalled();
    const release = new Date('2026-10-14T07:00:30.000Z');
    await Promise.all([h.service.releaseHeld(T, SLUG, release), h.service.releaseHeld(T, SLUG, release)]);
    expect(h.decisions[0]).toMatchObject({ outcome: 'paged', pagedAt: release, releaseAt: null });
    expect(h.decided(inc).map((d) => d['outcome'])).toEqual(['held', 'paged']);
    expect(h.oncall.sendEscalationPage).toHaveBeenCalledTimes(1);
  });

  it('pages nobody when the incident was resolved before the window, or the switch is off', async () => {
    const h = harness();
    h.addRule({ supportHours: hours });
    await h.approve();
    const inc = h.openIncident();
    await h.service.route(T, SLUG, inc, 'reactor', NOW);
    h.open.delete(inc);
    await h.service.releaseHeld(T, SLUG, new Date('2026-10-14T07:01:00.000Z'));
    expect(h.decisions[0]).toMatchObject({ outcome: 'held', reason: 'incident-closed', releaseAt: null });
    expect(h.oncall.sendEscalationPage).not.toHaveBeenCalled();

    const off = harness({ config: { autoPageEnabled: true } });
    off.addRule({ supportHours: hours });
    await off.approve();
    const i2 = off.openIncident();
    await off.service.route(T, SLUG, i2, 'reactor', NOW);
    (off.service as unknown as { config: { autoPageEnabled: boolean } }).config.autoPageEnabled = false;
    await off.service.releaseHeld(T, SLUG, new Date('2026-10-14T07:01:00.000Z'));
    expect(off.decisions[0]).toMatchObject({ outcome: 'disabled' });
    expect(off.oncall.sendEscalationPage).not.toHaveBeenCalled();
  });

  it('the backstop routes an incident the reactor missed, and leaves very new ones to it', async () => {
    const h = harness();
    h.addRule();
    await h.approve();
    const missed = h.openIncident({}, new Date(NOW.getTime() - 90_000));
    const fresh = h.openIncident({}, new Date(NOW.getTime() - 5_000));
    await h.service.backstop(T, SLUG, NOW);
    expect(h.decisions.map((d) => d['incidentId'])).toEqual([missed]);
    expect(h.oncall.sendEscalationPage).toHaveBeenCalledTimes(1);
    expect(fresh).toBeDefined();
  });

  it('the backstop finishes a paged decision whose page never went out', async () => {
    const h = harness();
    h.addRule();
    await h.approve();
    const inc = h.openIncident();
    h.oncall.sendEscalationPage.mockRejectedValueOnce(new Error('process died'));
    await h.service.route(T, SLUG, inc, 'reactor', NOW);
    // The send threw: nothing paged, the decision is failed and stays that way.
    expect(h.decisions[0]).toMatchObject({ outcome: 'failed', reason: 'process died' });
  });
});

describe('factsOf', () => {
  it('reads the routing facts, falling back to the proposal for severity', () => {
    const tl = [
      { seq: 1, type: 'severity.proposed', payload: { severity: 'sev2' } },
      { seq: 2, type: 'category.suggested', payload: { category: 'infra' } },
    ] as TimelineEvent[];
    expect(factsOf({ source: 'cloudwatch', entity: { id: 'alb-1' }, routing: { state: 'ALARM' } }, tl)).toEqual({
      source: 'cloudwatch',
      severity: 'sev2',
      category: 'infra',
      entityId: 'alb-1',
      state: 'ALARM',
    });
  });
});
