// oncall-routing.integration-spec.ts — routing rules and automatic paging end
// to end (specs/20261017-oncall-routing-autopage, T012). Testcontainers: real
// Postgres, OpenFGA, NATS (the reactor hears `severity.proposed` over the real
// bus), MailHog, Redis.
//
// Covers: rules CRUD and the approval over HTTP; an alert opening an incident,
// routed by the reactor and step 1 paged under `routing-auto-page`; a repeat
// that never re-pages; not approved means no page; an empty first step skipped
// and step 2 paged; escalation following the ROUTED policy (not the default);
// the per-org cap under concurrency, with every ingest answering (the seq race);
// a missed reaction caught by the backstop; a held release; practice,
// self-monitoring and PagerDuty-sourced alerts excluded; the off switch; and a
// PagerDuty-sourced organization routed to a PagerDuty policy paging by Landfall's
// own Slack or email and writing nothing to PagerDuty.
import request from 'supertest';
import type { Server } from 'node:http';
import type { TimelineEvent } from '@landfall/contracts';
import { AppConfigService } from '@landfall/config';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';
import { TriggersService } from '../../src/triggers/triggers.service';
import { normalizeDatadog } from '../../src/triggers/providers/datadog.provider';
import type { NormalizedTrigger } from '../../src/triggers/triggers.types';
import { AutoPageService } from '../../src/oncall/auto-page.service';
import { AutoPageListener } from '../../src/oncall/auto-page.listener';
import { EscalationSweepService } from '../../src/oncall/escalation-sweep.service';
import { IncidentsService } from '../../src/incidents/incidents.service';
import { IntegrationsService } from '../../src/integrations/integrations.service';
import type { InMemoryOnCallProvider } from '../../src/oncall/in-memory-oncall-provider';

// The PagerDuty-sourced org reads its policies from the seedable in-memory
// provider (no PagerDuty account here); the native org reads its own tables.
process.env.ONCALL_PROVIDER = 'memory';

describe('routing rules and automatic paging (specs/20261017-oncall-routing-autopage)', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let memberToken: string;
  let ownerId: string;
  let memberId: string;
  let tenantId: string;
  let triggers: TriggersService;
  let autoPage: AutoPageService;
  let config: AppConfigService;
  const slug = 'routing-org';

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const base = (s = slug): string => `/o/${s}/oncall/native`;
  const yesterdayLocal = (hhmm: string): string => `${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}T${hhmm}`;

  let alertN = 0;
  /** A real Datadog delivery, normalized by the real provider and ingested by the real core. */
  async function alert(s: string, id: string, tags: string[], over: Record<string, unknown> = {}): Promise<string> {
    alertN++;
    const n = normalizeDatadog({ title: `checkout 5xx ${alertN}`, alert_type: 'error', priority: 'P1', tags, alert_id: `a-${alertN}`, event_id: `e-${alertN}`, ...over });
    const r = await triggers.ingestAutomated(n, { id, slug: s } as never);
    expect(r.outcome).toBe('opened');
    return r.incidentId;
  }
  async function timeline(id: string, s = slug, token = ownerToken): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${s}/incidents/${id}/events`).set(bearer(token)).expect(200)).body as TimelineEvent[];
  }
  async function decision(tid: string, incidentId: string, timeoutMs = 15_000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const row = await stack.prisma.onCallRoutingDecision.findUnique({ where: { tenantId_incidentId: { tenantId: tid, incidentId } } });
      if (row && (row.outcome !== 'paged' || (await settled(incidentId, tid)))) return row;
      if (Date.now() > until) return row;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  /** A paged decision has its page recorded (or turned failed). */
  async function settled(incidentId: string, tid: string): Promise<boolean> {
    const s = (await stack.prisma.organization.findUnique({ where: { id: tid }, select: { slug: true } }))!.slug;
    const tl = await stack.app.get(IncidentsService).getTimeline(s, incidentId);
    return tl.some((e) => e.type === 'oncall.escalation.paged');
  }
  const ofType = (tl: TimelineEvent[], type: string) => tl.filter((e) => e.type === type);
  const decided = (tl: TimelineEvent[]) => ofType(tl, 'oncall.routing.decided').map((e) => e.payload as Record<string, unknown>);
  const pagesOf = (tl: TimelineEvent[]) =>
    ofType(tl, 'comms.message.drafted')
      .map((e) => e.payload as Record<string, unknown>)
      .filter((p) => p['kind'] === 'page');

  let primaryId: string;
  let emptyId: string;
  let defaultPolicyId: string;
  let platformPolicyId: string;
  let emptyFirstPolicyId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    triggers = stack.app.get(TriggersService);
    autoPage = stack.app.get(AutoPageService);
    config = stack.app.get(AppConfigService);

    ownerToken = await onboardUser(stack.app, 'routing-owner@example.com');
    ownerId = (await request(server).post('/onboarding/organizations').set(bearer(ownerToken)).send({ name: 'Routing Org', slug }).expect(201)).body.ownerUserId as string;
    await request(server).post(`/o/${slug}/invitations`).set(bearer(ownerToken)).send({ email: 'routing-member@example.com', role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'routing-member@example.com');
    memberToken = (await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200)).body.accessToken as string;
    memberId = (await stack.prisma.user.findUnique({ where: { email: 'routing-member@example.com' }, select: { id: true } }))!.id;
    tenantId = (await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } }))!.id;

    // A schedule with the owner on call (one-person daily layer), and an empty one.
    primaryId = (await request(server).post(`${base()}/schedules`).set(bearer(ownerToken)).send({ name: 'Primary', timeZone: 'UTC' }).expect(201)).body.id;
    await request(server)
      .put(`${base()}/schedules/${primaryId}/layers`)
      .set(bearer(ownerToken))
      .send({ layers: [{ name: 'Daily', startsAtLocal: yesterdayLocal('00:00'), shift: { kind: 'daily' }, handoffTime: '00:00', memberUserIds: [ownerId], restrictions: [] }] })
      .expect(200);
    emptyId = (await request(server).post(`${base()}/schedules`).set(bearer(ownerToken)).send({ name: 'Nights', timeZone: 'UTC' }).expect(201)).body.id;

    const policy = async (name: string, steps: unknown[]) =>
      (await request(server).post(`${base()}/policies`).set(bearer(ownerToken)).send({ name, steps, repeat: 0 }).expect(201)).body.id as string;
    defaultPolicyId = await policy('Default', [{ targets: [{ kind: 'user', id: ownerId }], waitMinutes: 1 }]);
    platformPolicyId = await policy('Platform', [
      { targets: [{ kind: 'schedule', id: primaryId }], waitMinutes: 1 },
      { targets: [{ kind: 'user', id: memberId }], waitMinutes: 1 },
    ]);
    emptyFirstPolicyId = await policy('Empty first', [
      { targets: [{ kind: 'schedule', id: emptyId }], waitMinutes: 1 },
      { targets: [{ kind: 'user', id: memberId }], waitMinutes: 1 },
    ]);
    await request(server).put(`${base()}/source`).set(bearer(ownerToken)).send({ source: 'landfall', defaultPolicyId }).expect(200);
  }, 300_000);

  afterAll(async () => {
    jest.restoreAllMocks();
    await stack?.stop();
  }, 120_000);

  let checkoutRuleId: string;

  it('rules and the approval over HTTP: admins write, members read, every change audited', async () => {
    const created = await request(server)
      .post(`${base()}/routing/rules`)
      .set(bearer(ownerToken))
      .send({ name: 'Checkout critical', conditions: { sources: ['datadog'], tags: [{ key: 'service', value: 'checkout' }] }, action: { policy: { provider: 'native', id: platformPolicyId }, urgency: 'high' } })
      .expect(201);
    checkoutRuleId = created.body.id;
    expect(created.body).toMatchObject({ position: 1, enabled: true, isCatchAll: false, supportHours: null });
    await request(server)
      .post(`${base()}/routing/rules`)
      .set(bearer(ownerToken))
      .send({ name: 'Empty first', conditions: { tags: [{ key: 'team', value: 'empty' }] }, action: { policy: { provider: 'native', id: emptyFirstPolicyId }, urgency: 'high' } })
      .expect(201);
    await request(server)
      .post(`${base()}/routing/rules`)
      .set(bearer(ownerToken))
      .send({
        name: 'Night hold',
        conditions: { tags: [{ key: 'team', value: 'night' }] },
        action: { policy: { provider: 'native', id: platformPolicyId }, urgency: 'high' },
        supportHours: { zone: 'UTC', windows: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], from: hhmm(120), to: hhmm(180) }], outside: 'hold' },
      })
      .expect(201);
    await request(server).post(`${base()}/routing/rules`).set(bearer(ownerToken)).send({ name: 'Everything else', isCatchAll: true, action: { policy: { provider: 'native', id: defaultPolicyId }, urgency: 'low' } }).expect(201);

    const listed = await request(server).get(`${base()}/routing/rules`).set(bearer(memberToken)).expect(200);
    expect(listed.body.items.map((r: { name: string; position: number }) => [r.name, r.position])).toEqual([
      ['Checkout critical', 1],
      ['Empty first', 2],
      ['Night hold', 3],
      ['Everything else', 4],
    ]);
    await request(server).post(`${base()}/routing/rules`).set(bearer(memberToken)).send({ name: 'x', conditions: { sources: ['d'] }, action: { policy: { provider: 'native', id: platformPolicyId }, urgency: 'high' } }).expect(403);
    await request(server).post(`${base()}/routing/test`).set(bearer(memberToken)).send({ alert: { source: 'datadog' } }).expect(403);
    await request(server).post(`${base()}/routing/approval`).set(bearer(memberToken)).expect(403);

    const test = await request(server).post(`${base()}/routing/test`).set(bearer(ownerToken)).send({ alert: { source: 'datadog', severity: 'sev1', tags: { service: 'checkout' } } }).expect(200);
    expect(test.body).toMatchObject({ ruleId: checkoutRuleId, ruleName: 'Checkout critical', policy: { provider: 'native', id: platformPolicyId, name: 'Platform' }, urgency: 'high', hours: 'none', outcome: 'not-approved' });
    expect(await stack.prisma.onCallRoutingDecision.count({ where: { tenantId } })).toBe(0);

    expect((await request(server).get(`${base()}/routing/approval`).set(bearer(memberToken)).expect(200)).body).toEqual({ valid: false, status: 'none', needsReapproval: false });
    const audit = await stack.prisma.auditLogEntry.findMany({ where: { tenantId, action: { startsWith: 'oncall.routing.' } }, select: { action: true } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['oncall.routing.rule.created']));
  });

  it('not approved: the alert opens an incident, nothing is paged, the room records why once', async () => {
    const id = await alert(slug, tenantId, ['service:checkout']);
    const row = await decision(tenantId, id);
    expect(row).toMatchObject({ outcome: 'not-approved', ruleId: checkoutRuleId });
    const tl = await timeline(id);
    expect(decided(tl)).toEqual([expect.objectContaining({ outcome: 'not-approved', ruleName: 'Checkout critical', policyName: 'Platform' })]);
    expect(pagesOf(tl)).toEqual([]);
  });

  let pagedIncident: string;

  it('approved: the reactor routes a new alert and pages step 1 under routing-auto-page; a repeat never re-pages', async () => {
    const granted = await request(server).post(`${base()}/routing/approval`).set(bearer(ownerToken)).expect(200);
    expect(granted.body).toMatchObject({ valid: true, status: 'granted', needsReapproval: false, decidedByName: expect.any(String) });
    expect(JSON.stringify(granted.body)).not.toContain(ownerId);

    pagedIncident = await alert(slug, tenantId, ['service:checkout', 'env:prod'], { alert_id: 'checkout-repeat' });
    const row = await decision(tenantId, pagedIncident);
    expect(row).toMatchObject({ outcome: 'paged', policyRef: platformPolicyId, providerId: 'native', urgency: 'high' });
    const tl = await timeline(pagedIncident);

    // The seed was never disturbed: alert, proposal, category, then routing.
    expect(tl.slice(0, 3).map((e) => e.type)).toEqual(['incident.triggered', 'severity.proposed', 'category.suggested']);
    expect((tl[0].payload as Record<string, unknown>)['routing']).toMatchObject({ severity: 'sev1', tags: { service: 'checkout', env: 'prod' } });
    expect(decided(tl)).toEqual([expect.objectContaining({ outcome: 'paged', ruleName: 'Checkout critical', policyRef: platformPolicyId, policyName: 'Platform', urgency: 'high' })]);

    const round = ofType(tl, 'oncall.resolved');
    expect(round).toHaveLength(1);
    expect((round[0].payload as Record<string, unknown>)['responders']).toEqual([expect.objectContaining({ responderId: ownerId })]);
    const pages = pagesOf(tl);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ responderId: ownerId, rule: 'routing-auto-page', approvedByUserId: ownerId, escalationLevel: 1 });
    const approval = ofType(tl, 'comms.message.approved').map((e) => e.payload as Record<string, unknown>);
    expect(approval).toEqual([expect.objectContaining({ rule: 'routing-auto-page', approvedBy: 'oncall-service' })]);
    expect(ofType(tl, 'comms.message.sent')).toHaveLength(1);
    expect(ofType(tl, 'oncall.escalation.paged').map((e) => (e.payload as Record<string, unknown>)['level'])).toEqual([1]);

    // The same alert again: attached as a repeat, no decision, no page.
    const again = await triggers.ingestAutomated(normalizeDatadog({ title: 'checkout 5xx', alert_type: 'error', priority: 'P1', tags: ['service:checkout'], alert_id: 'checkout-repeat', event_id: 'e-repeat-2' }), { id: tenantId, slug } as never);
    expect(again).toMatchObject({ outcome: 'attached', incidentId: pagedIncident });
    await new Promise((r) => setTimeout(r, 1500));
    const after = await timeline(pagedIncident);
    expect(decided(after)).toHaveLength(1);
    expect(pagesOf(after)).toHaveLength(1);
  });

  it('escalation follows the routed policy (step 2 of Platform), not the default policy', async () => {
    await at(Date.now() + 2 * 60_000, () => stack.app.get(EscalationSweepService).sweepTenant(tenantId));
    const paged = ofType(await timeline(pagedIncident), 'oncall.escalation.paged').map((e) => e.payload as Record<string, unknown>);
    expect(paged.map((p) => [p['level'], p['policyRef'], (p['responderIds'] as string[])[0]])).toEqual([
      [1, platformPolicyId, ownerId],
      [2, platformPolicyId, memberId],
    ]);
    const level2 = pagesOf(await timeline(pagedIncident)).find((p) => p['escalationLevel'] === 2);
    expect(level2).toMatchObject({ rule: 'routing-auto-page', responderId: memberId });
    expect(level2).not.toHaveProperty('standingApprovalVersion');
  });

  it('an empty first step is recorded as skipped and step 2 is paged', async () => {
    const id = await alert(slug, tenantId, ['team:empty']);
    expect(await decision(tenantId, id)).toMatchObject({ outcome: 'paged', policyRef: emptyFirstPolicyId });
    const tl = await timeline(id);
    const skipped = ofType(tl, 'oncall.escalation.skipped').map((e) => e.payload as Record<string, unknown>);
    expect(skipped).toEqual([expect.objectContaining({ level: 1, scheduleIds: [emptyId], scheduleNames: ['Nights'] })]);
    expect(ofType(tl, 'oncall.escalation.paged').map((e) => (e.payload as Record<string, unknown>)['level'])).toEqual([2]);
    expect(pagesOf(tl).map((p) => p['responderId'])).toEqual([memberId]);
  });

  it('low urgency (the catch-all) pages nobody and records the decision', async () => {
    const id = await alert(slug, tenantId, ['service:billing']);
    expect(await decision(tenantId, id)).toMatchObject({ outcome: 'low-urgency', urgency: 'low', policyRef: defaultPolicyId });
    expect(pagesOf(await timeline(id))).toEqual([]);
  });

  it('a hold outside support hours pages when the window opens', async () => {
    const id = await alert(slug, tenantId, ['team:night']);
    const held = await decision(tenantId, id);
    expect(held).toMatchObject({ outcome: 'held' });
    expect(held!.releaseAt).toBeInstanceOf(Date);
    expect(decided(await timeline(id))).toEqual([expect.objectContaining({ outcome: 'held', zone: 'UTC', releaseAt: held!.releaseAt!.toISOString() })]);
    await autoPage.releaseHeld(tenantId, slug, new Date(held!.releaseAt!.getTime() + 1000));
    expect(await decision(tenantId, id)).toMatchObject({ outcome: 'paged', releaseAt: null });
    const tl = await timeline(id);
    expect(decided(tl).map((d) => d['outcome'])).toEqual(['held', 'paged']);
    expect(pagesOf(tl).map((p) => p['responderId'])).toEqual([ownerId]);
  });

  it('excluded: a practice room, self-monitoring and a PagerDuty-sourced alert never page', async () => {
    const practice = await triggers.ingestPractice(
      normalizeDatadog({ title: 'practice', alert_type: 'error', priority: 'P1', tags: ['service:checkout'], alert_id: 'practice-1' }),
      { id: tenantId, slug } as never,
      async () => undefined,
      { synthetic: true, practice: { runId: 'run-1' } },
    );
    const pd: NormalizedTrigger = { source: 'pagerduty', title: 'PD incident', occurredAt: new Date().toISOString(), entityHints: ['service:checkout'], severityHints: { priority: 'P1' }, rawSummary: 'pd', rawPayload: {}, tags: { service: 'checkout' } };
    const fromPd = await triggers.ingestPagerDuty(pd, { id: tenantId, slug } as never, { system: 'pagerduty', id: 'PD-1', deliveryId: 'PD-1-d' });

    // What the verified SNS path writes: an `ingest: 'sns'` alert and its proposal.
    const incidents = stack.app.get(IncidentsService);
    const selfmon = await incidents.create(slug, 'selfmon', undefined, 'trigger');
    await incidents.appendSystemEvent(slug, selfmon.id, { type: 'incident.triggered', expectedSeq: 0, payload: { source: 'cloudwatch', title: 'Landfall API 5xx', rawSummary: 's', ingest: 'sns', routing: { severity: 'sev1' } } }, 'selfmon');
    await incidents.appendSystemEvent(slug, selfmon.id, { type: 'severity.proposed', expectedSeq: 1, payload: { severity: 'sev1', basis: 'sns' } }, 'selfmon');

    expect(await decision(tenantId, practice.incidentId)).toMatchObject({ outcome: 'excluded', reason: 'synthetic' });
    expect(await decision(tenantId, fromPd.incidentId)).toMatchObject({ outcome: 'excluded', reason: 'source:pagerduty' });
    // Its source suggests a category it never got, so the reactor leaves it to the backstop.
    await autoPage.backstop(tenantId, slug, new Date(Date.now() + 60_000));
    expect(await decision(tenantId, selfmon.id)).toMatchObject({ outcome: 'excluded', reason: 'self-monitoring' });
    for (const id of [practice.incidentId, fromPd.incidentId, selfmon.id]) expect(pagesOf(await timeline(id))).toEqual([]);
  });

  it('a missed reaction is caught by the backstop', async () => {
    const listener = stack.app.get(AutoPageListener);
    const mute = jest.spyOn(listener, 'onEvent').mockResolvedValue(undefined);
    let id: string;
    try {
      id = await alert(slug, tenantId, ['service:checkout']);
      await new Promise((r) => setTimeout(r, 1500));
      expect(await stack.prisma.onCallRoutingDecision.findUnique({ where: { tenantId_incidentId: { tenantId, incidentId: id } } })).toBeNull();
    } finally {
      mute.mockRestore();
    }
    await autoPage.backstop(tenantId, slug, new Date(Date.now() + 60_000));
    expect(await decision(tenantId, id!)).toMatchObject({ outcome: 'paged' });
    expect(pagesOf(await timeline(id!))).toHaveLength(1);
  });

  it('the per-org cap holds under concurrency, and every ingest answers (the seq race)', async () => {
    const max = jest.spyOn(config, 'autoPageMaxRounds', 'get').mockReturnValue(0);
    const used = await stack.prisma.onCallRoutingDecision.count({ where: { tenantId, pagedAt: { gte: new Date(Date.now() - 10 * 60_000) } } });
    max.mockReturnValue(used + 2);
    try {
      const ids = await Promise.all(Array.from({ length: 5 }, () => alert(slug, tenantId, ['service:checkout'])));
      const rows = await Promise.all(ids.map((i) => decision(tenantId, i)));
      expect(rows.map((r) => r!.outcome).sort()).toEqual(['paged', 'paged', 'rate-limited', 'rate-limited', 'rate-limited']);
      for (const i of ids) {
        const tl = await timeline(i);
        expect(tl.slice(0, 3).map((e) => e.type)).toEqual(['incident.triggered', 'severity.proposed', 'category.suggested']);
        expect(decided(tl)).toHaveLength(1);
      }
      const limited = ids[rows.findIndex((r) => r!.outcome === 'rate-limited')];
      expect(decided(await timeline(limited))[0]).toMatchObject({ outcome: 'rate-limited', reason: 'rate limit reached' });
    } finally {
      max.mockRestore();
    }
  });

  it('AUTO_PAGE_ENABLED=false: nothing is paged automatically', async () => {
    const off = jest.spyOn(config, 'autoPageEnabled', 'get').mockReturnValue(false);
    try {
      const id = await alert(slug, tenantId, ['service:checkout']);
      expect(await decision(tenantId, id)).toMatchObject({ outcome: 'disabled' });
      expect(pagesOf(await timeline(id))).toEqual([]);
    } finally {
      off.mockRestore();
    }
  });

  it('a rule edit withdraws the approval; the On-call tab says it needs re-approval', async () => {
    await request(server).patch(`${base()}/routing/rules/${checkoutRuleId}`).set(bearer(ownerToken)).send({ action: { policy: { provider: 'native', id: platformPolicyId }, urgency: 'dynamic' } }).expect(200);
    expect((await request(server).get(`${base()}/routing/approval`).set(bearer(memberToken)).expect(200)).body).toMatchObject({ valid: false, status: 'granted', needsReapproval: true });
    const id = await alert(slug, tenantId, ['service:checkout']);
    expect(await decision(tenantId, id)).toMatchObject({ outcome: 'not-approved' });
  });

  it('a PagerDuty-sourced org routed to a PagerDuty policy pages by Slack or email and writes nothing to PagerDuty', async () => {
    const pdSlug = 'routing-pd-org';
    const pdToken = await onboardUser(stack.app, 'routing-pd-owner@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(pdToken)).send({ name: 'Routing PD Org', slug: pdSlug }).expect(201);
    const pdTenant = (await stack.prisma.organization.findUnique({ where: { slug: pdSlug }, select: { id: true } }))!.id;
    const provider = stack.app.get(IntegrationsService).processDefaultOnCallProvider() as InMemoryOnCallProvider;
    provider.seed(pdTenant, {
      policies: {
        PROUTED: [
          { level: 1, responders: [{ id: 'PUSER1', name: 'Pat Primary', email: 'pat@pd.example', role: 'primary', escalationPolicyRef: 'PROUTED' }] },
          { level: 2, responders: [{ id: 'PUSER2', name: 'Sam Second', email: 'sam@pd.example', role: 'secondary', escalationPolicyRef: 'PROUTED' }] },
        ],
      },
    });
    const pdBase = base(pdSlug);
    await request(server)
      .post(`${pdBase}/routing/rules`)
      .set(bearer(pdToken))
      .send({ name: 'All Datadog', conditions: { sources: ['datadog'] }, action: { policy: { provider: 'pagerduty', id: 'PROUTED' }, urgency: 'high' } })
      .expect(201);
    await request(server).post(`${pdBase}/routing/approval`).set(bearer(pdToken)).expect(200);

    const id = await alert(pdSlug, pdTenant, ['service:checkout']);
    expect(await decision(pdTenant, id)).toMatchObject({ outcome: 'paged', policyRef: 'PROUTED', providerId: 'pagerduty' });
    const tl = await timeline(id, pdSlug, pdToken);
    const pages = pagesOf(tl);
    expect(pages.map((p) => [p['responderId'], p['channel']])).toEqual([['PUSER1', 'pat@pd.example']]);
    const channels = ofType(tl, 'comms.message.drafted').map((e) => String((e.payload as Record<string, unknown>)['channel']));
    expect(channels.some((c) => c.startsWith('pagerduty:') || c.startsWith('opsgenie:'))).toBe(false);
    expect(provider.pages.filter((p) => p.tenantId === pdTenant)).toEqual([]);

    // Its later steps follow the routed PagerDuty policy under the same approval.
    await at(Date.now() + 6 * 60_000, () => stack.app.get(EscalationSweepService).sweepTenant(pdTenant));
    const paged = ofType(await timeline(id, pdSlug, pdToken), 'oncall.escalation.paged').map((e) => e.payload as Record<string, unknown>);
    expect(paged.map((p) => [p['level'], p['policyRef']])).toEqual([
      [1, 'PROUTED'],
      [2, 'PROUTED'],
    ]);
    expect(provider.pages.filter((p) => p.tenantId === pdTenant)).toEqual([]);
  });
});

/** Run `fn` with the clock (Date only; timers and I/O stay real) moved to `ms`. */
async function at(ms: number, fn: () => Promise<unknown>): Promise<void> {
  jest.useFakeTimers({ now: ms, doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] });
  try {
    await fn();
  } finally {
    jest.useRealTimers();
  }
}

/** HH:mm, `minutes` from now, in UTC. */
function hhmm(minutes: number): string {
  const d = new Date(Date.now() + minutes * 60_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
