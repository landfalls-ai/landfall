// native-oncall.integration-spec.ts — Landfall's own on-call end to end
// (specs/20261017-130858-native-oncall, T018). Testcontainers: real Postgres,
// OpenFGA, NATS, MailHog, Redis.
//
// Covers: schedule, layer, override, policy and source CRUD with audit rows;
// the authorization shape (admin writes, member reads, the override self rule,
// guests refused, another organization refused and its ids 404); switching the
// source and the standing approval it invalidates; `resolveOnCall` with no body
// giving step 1 of the default policy; the escalation sweep paging step 1 as
// the round, recording a skipped step and paging the next one; the handoff
// sweep's `sweep()` end to end on an RLS-enforcing `landfall_app` connection
// (review #15); and the derived (fallback) path unchanged.
import request from 'supertest';
import type { Server } from 'node:http';
import { pagingIdempotencyKey } from '@landfall/oncall';
import type { TimelineEvent } from '@landfall/contracts';
import { AppConfigService } from '@landfall/config';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';
import { appRoleClient, assertDefaultDeny, provisionRlsAndAppRole } from './rls-role';
import { EscalationSweepService } from '../../src/oncall/escalation-sweep.service';
import { OnCallHandoffSweepService } from '../../src/oncall/oncall-handoff-sweep.service';
import { IntegrationsService } from '../../src/integrations/integrations.service';
import { OnCallService } from '../../src/oncall/oncall.service';
import { CatchUpService } from '../../src/oncall/catch-up.service';

describe('native on-call (specs/20261017-130858-native-oncall)', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let memberToken: string;
  let otherToken: string;
  let ownerId: string;
  let memberId: string;
  let tenantId: string;
  let otherTenantId: string;
  const slug = 'native-oncall-org';
  const otherSlug = 'native-oncall-other';

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const base = (s = slug): string => `/o/${s}/oncall/native`;
  const approvalUrl = `/o/${slug}/oncall/escalation-approval`;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'native-oncall-owner@example.com');
    const org = await request(server).post('/onboarding/organizations').set(bearer(ownerToken)).send({ name: 'Native On-call Org', slug }).expect(201);
    ownerId = org.body.ownerUserId as string;

    await request(server).post(`/o/${slug}/invitations`).set(bearer(ownerToken)).send({ email: 'native-oncall-member@example.com', role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'native-oncall-member@example.com');
    memberToken = (await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200)).body.accessToken as string;
    memberId = (await stack.prisma.user.findUnique({ where: { email: 'native-oncall-member@example.com' }, select: { id: true } }))!.id;

    otherToken = await onboardUser(stack.app, 'native-oncall-other@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(otherToken)).send({ name: 'Other Org', slug: otherSlug }).expect(201);

    tenantId = (await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } }))!.id;
    otherTenantId = (await stack.prisma.organization.findUnique({ where: { slug: otherSlug }, select: { id: true } }))!.id;
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
  }, 120_000);

  // ---- helpers ----

  async function openIncident(s = slug, token = ownerToken): Promise<string> {
    const t = await request(server).post(`/o/${s}/triggers`).set(bearer(token)).send({ title: 'Native drill', entityHint: 'service:checkout', severity: 'sev2' }).expect(201);
    return t.body.incidentId as string;
  }
  async function timeline(id: string, s = slug, token = ownerToken): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${s}/incidents/${id}/events`).set(bearer(token)).expect(200)).body as TimelineEvent[];
  }
  async function append(id: string, type: string, payload: Record<string, unknown>, s = slug, token = ownerToken): Promise<number> {
    const tl = await timeline(id, s, token);
    const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    await request(server).post(`/o/${s}/incidents/${id}/events`).set(bearer(token)).send({ type, expectedSeq: seq, payload }).expect(201);
    return seq;
  }
  const minutesAgo = (m: number): string => new Date(Date.now() - m * 60_000).toISOString();
  /** The initial page to one responder of round `lookupSeq`, SENT `mins` ago:
   * what draft, approve and send would have produced (the escalation spec's seed). */
  async function seedSentPage(id: string, responderId: string, lookupSeq: number, mins: number): Promise<void> {
    const messageId = `msg-native-${id}-${lookupSeq}-${responderId}`;
    await append(id, 'comms.message.drafted', {
      messageId,
      version: 'v0',
      channel: 'email:x@example.com',
      body: 'seeded page',
      kind: 'page',
      at: minutesAgo(mins),
      idempotencyKey: pagingIdempotencyKey(id, responderId, lookupSeq),
      responderId,
    });
    await append(id, 'comms.message.sent', { messageId, version: 'v0', channel: 'email:x@example.com', simulated: true, output: '', sentBy: 'test-seed', at: minutesAgo(mins) });
  }
  const yesterdayLocal = (hhmm: string): string => {
    const d = new Date(Date.now() - 86_400_000);
    return `${d.toISOString().slice(0, 10)}T${hhmm}`;
  };
  const auditActions = async (): Promise<string[]> =>
    (await stack.prisma.auditLogEntry.findMany({ where: { tenantId, action: { startsWith: 'oncall.' } }, select: { action: true } })).map((r) => r.action);

  let primaryId: string;
  let emptyId: string;
  let policyId: string;

  it('CRUD: schedules, layers, shifts, policies and the source, each write audited', async () => {
    const created = await request(server).post(`${base()}/schedules`).set(bearer(ownerToken)).send({ name: 'Platform primary', timeZone: 'Europe/London' }).expect(201);
    expect(created.body).toMatchObject({ name: 'Platform primary', timeZone: 'Europe/London', now: null, next: null, gapNow: true });
    primaryId = created.body.id;
    await request(server).post(`${base()}/schedules`).set(bearer(ownerToken)).send({ name: 'platform PRIMARY', timeZone: 'UTC' }).expect(409);
    await request(server).post(`${base()}/schedules`).set(bearer(ownerToken)).send({ name: 'Bad zone', timeZone: 'Mars/Olympus' }).expect(400);
    emptyId = (await request(server).post(`${base()}/schedules`).set(bearer(ownerToken)).send({ name: 'Platform secondary', timeZone: 'UTC' }).expect(201)).body.id;

    // Daily from yesterday 00:00 UTC, owner then member: one of them is on now.
    const layers = await request(server)
      .put(`${base()}/schedules/${primaryId}/layers`)
      .set(bearer(ownerToken))
      .send({ layers: [{ name: 'Daily', startsAtLocal: yesterdayLocal('00:00'), shift: { kind: 'daily' }, handoffTime: '00:00', memberUserIds: [ownerId, memberId], restrictions: [] }] })
      .expect(200);
    expect(layers.body.layers).toHaveLength(1);
    expect(layers.body.memberIssues).toEqual([]);
    const layerId = layers.body.layers[0].id as string;

    // Reorder with a second layer on top: the kept id survives, first is highest.
    const reordered = await request(server)
      .put(`${base()}/schedules/${primaryId}/layers`)
      .set(bearer(ownerToken))
      .send({
        layers: [
          { name: 'Weekend only', startsAtLocal: yesterdayLocal('00:00'), shift: { kind: 'weekly' }, handoffTime: '00:00', memberUserIds: [memberId], restrictions: [{ days: ['sat', 'sun'], from: '00:00', to: '00:00' }] },
          { id: layerId, name: 'Daily', startsAtLocal: yesterdayLocal('00:00'), shift: { kind: 'daily' }, handoffTime: '00:00', memberUserIds: [ownerId, memberId], restrictions: [] },
        ],
      })
      .expect(200);
    expect(reordered.body.layers.map((l: { name: string }) => l.name)).toEqual(['Weekend only', 'Daily']);
    expect(reordered.body.layers[1].id).toBe(layerId);
    // A non-member is refused.
    await request(server)
      .put(`${base()}/schedules/${primaryId}/layers`)
      .set(bearer(ownerToken))
      .send({ layers: [{ name: 'X', startsAtLocal: yesterdayLocal('00:00'), shift: { kind: 'daily' }, handoffTime: '00:00', memberUserIds: ['0199a0f0-0000-7000-8000-0000000000ff'], restrictions: [] }] })
      .expect(400);
    // Back to the single daily layer for the rest of the suite.
    await request(server)
      .put(`${base()}/schedules/${primaryId}/layers`)
      .set(bearer(ownerToken))
      .send({ layers: [{ id: layerId, name: 'Daily', startsAtLocal: yesterdayLocal('00:00'), shift: { kind: 'daily' }, handoffTime: '00:00', memberUserIds: [ownerId, memberId], restrictions: [] }] })
      .expect(200);

    const list = await request(server).get(`${base()}/schedules`).set(bearer(ownerToken)).expect(200);
    const primary = list.body.items.find((s: { id: string }) => s.id === primaryId);
    expect(primary.gapNow).toBe(false);
    expect([ownerId, memberId]).toContain(primary.now.userId);
    expect(typeof primary.now.displayName).toBe('string');
    expect(primary.next.userId).not.toBe(primary.now.userId);

    const from = new Date().toISOString();
    const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const shifts = await request(server).get(`${base()}/schedules/${primaryId}/shifts`).query({ from, to }).set(bearer(ownerToken)).expect(200);
    expect(shifts.body.timeZone).toBe('Europe/London');
    expect(shifts.body.segments.length).toBeGreaterThanOrEqual(3);
    expect(shifts.body.segments.every((s: { source: string; displayName: string | null }) => s.source === 'layer' && s.displayName)).toBe(true);
    await request(server).get(`${base()}/schedules/${primaryId}/shifts`).query({ from, to: new Date(Date.now() + 91 * 86_400_000).toISOString() }).set(bearer(ownerToken)).expect(400);

    // Step 1: primary (wait 1). Step 2: the empty schedule (skipped). Step 3: the member (wait 1).
    const policy = await request(server)
      .post(`${base()}/policies`)
      .set(bearer(ownerToken))
      .send({
        name: 'Platform',
        steps: [
          { targets: [{ kind: 'schedule', id: primaryId }], waitMinutes: 1 },
          { targets: [{ kind: 'schedule', id: emptyId }], waitMinutes: 1 },
          { targets: [{ kind: 'user', id: memberId }], waitMinutes: 1 },
        ],
        repeat: 0,
      })
      .expect(201);
    policyId = policy.body.id;
    expect(policy.body).toMatchObject({ name: 'Platform', repeat: 0, archivedAt: null });

    const incomplete = await request(server).put(`${base()}/source`).set(bearer(ownerToken)).send({ source: 'landfall' }).expect(200);
    expect(incomplete.body).toMatchObject({ source: 'landfall', defaultPolicyId: null, complete: false, viewerUserId: ownerId });
    const source = await request(server).put(`${base()}/source`).set(bearer(ownerToken)).send({ source: 'landfall', defaultPolicyId: policyId }).expect(200);
    expect(source.body).toEqual({ source: 'landfall', defaultPolicyId: policyId, complete: true, derivedProvider: null, viewerUserId: ownerId });

    // Referential refusals.
    await request(server).post(`${base()}/schedules/${primaryId}/archive`).set(bearer(ownerToken)).expect(409);
    const isDefault = await request(server).post(`${base()}/policies/${policyId}/archive`).set(bearer(ownerToken)).expect(409);
    expect(isDefault.body).toMatchObject({ reason: 'is-default' });

    expect(await auditActions()).toEqual(
      expect.arrayContaining(['oncall.schedule.created', 'oncall.layers.replaced', 'oncall.policy.created', 'oncall.source.changed']),
    );
  });

  it('authorization: members read, admins write, the self override rule, guests and other organizations refused', async () => {
    await request(server).get(`${base()}/schedules`).set(bearer(memberToken)).expect(200);
    await request(server).get(`${base()}/schedules/${primaryId}`).set(bearer(memberToken)).expect(200);
    const memberSource = await request(server).get(`${base()}/source`).set(bearer(memberToken)).expect(200);
    expect(memberSource.body.viewerUserId).toBe(memberId);
    await request(server).post(`${base()}/schedules`).set(bearer(memberToken)).send({ name: 'Nope', timeZone: 'UTC' }).expect(403);
    await request(server).put(`${base()}/source`).set(bearer(memberToken)).send({ source: 'derived' }).expect(403);

    const window = { startsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 2.5 * 86_400_000).toISOString() };
    const mine = await request(server).post(`${base()}/schedules/${primaryId}/overrides`).set(bearer(memberToken)).send({ userId: memberId, ...window }).expect(201);
    expect(mine.body).toMatchObject({ userId: memberId, mine: true });
    await request(server).post(`${base()}/schedules/${primaryId}/overrides`).set(bearer(memberToken)).send({ userId: ownerId, ...window }).expect(403);
    const byAdmin = await request(server).post(`${base()}/schedules/${primaryId}/overrides`).set(bearer(ownerToken)).send({ userId: memberId, ...window }).expect(201);

    const detail = await request(server).get(`${base()}/schedules/${primaryId}`).set(bearer(memberToken)).expect(200);
    expect(detail.body.overrides.map((o: { id: string; mine: boolean }) => [o.id, o.mine])).toEqual(
      expect.arrayContaining([
        [mine.body.id, true],
        [byAdmin.body.id, false],
      ]),
    );
    // The newest override covers its window.
    const covered = await request(server)
      .get(`${base()}/schedules/${primaryId}/shifts`)
      .query({ from: window.startsAt, to: window.endsAt })
      .set(bearer(ownerToken))
      .expect(200);
    expect(covered.body.segments).toEqual([expect.objectContaining({ userId: memberId, source: 'override' })]);

    await request(server).delete(`${base()}/schedules/${primaryId}/overrides/${byAdmin.body.id}`).set(bearer(memberToken)).expect(403);
    await request(server).delete(`${base()}/schedules/${primaryId}/overrides/${mine.body.id}`).set(bearer(memberToken)).expect(204);
    await request(server).delete(`${base()}/schedules/${primaryId}/overrides/${byAdmin.body.id}`).set(bearer(ownerToken)).expect(204);

    // Another organization's owner is not a member here...
    await request(server).get(`${base()}/schedules`).set(bearer(otherToken)).expect(403);
    // ...and this organization's ids under their own organization are a 404.
    await request(server).get(`${base(otherSlug)}/schedules/${primaryId}`).set(bearer(otherToken)).expect(404);
    await request(server).patch(`${base(otherSlug)}/policies/${policyId}`).set(bearer(otherToken)).send({ repeat: 1 }).expect(404);
    expect((await request(server).get(`${base(otherSlug)}/schedules`).set(bearer(otherToken)).expect(200)).body.items).toEqual([]);

    // A guest holds an incident-scoped session and no membership: refused.
    await request(server).put(`/o/${slug}/guest-join`).set(bearer(ownerToken)).send({ guestJoinEnabled: true }).expect(200);
    const incidentId = await openIncident();
    const share = await request(server).post(`/o/${slug}/incidents/${incidentId}/share`).set(bearer(ownerToken)).expect(201);
    const ticket = new URL(share.body.shareUrl).searchParams.get('ticket')!;
    const guest = await request(server).post(`/o/${slug}/incidents/${incidentId}/share/redeem`).send({ ticket, guestDisplayName: 'Visitor' }).expect(200);
    expect(guest.body.kind).toBe('guest');
    const guestRes = await request(server).get(`${base()}/schedules`).set(bearer(guest.body.token as string));
    expect([401, 403]).toContain(guestRes.status);
  });

  it('resolveOnCall with no body answers step 1 of the default policy; a derived org keeps its lookup-failed', async () => {
    const id = await openIncident();
    const res = await request(server).post(`/o/${slug}/incidents/${id}/oncall/resolve`).set(bearer(ownerToken)).send({}).expect(200);
    expect(res.body.outcome).toBe('resolved');
    expect(res.body.responders).toHaveLength(1);
    expect([ownerId, memberId]).toContain(res.body.responders[0].responderId);
    expect(res.body.responders[0]).toMatchObject({ role: 'primary', escalationPolicyRef: policyId });

    const otherIncident = await openIncident(otherSlug, otherToken);
    const derived = await request(server).post(`/o/${otherSlug}/incidents/${otherIncident}/oncall/resolve`).set(bearer(otherToken)).send({}).expect(200);
    expect(derived.body).toMatchObject({ outcome: 'lookup-failed', query: '', detail: 'no service→escalation-policy mapping for the affected service' });
  });

  it('escalation end to end: step 1 is the round, step 2 is recorded skipped, step 3 is paged after step 1’s wait', async () => {
    await request(server).post(approvalUrl).set(bearer(ownerToken)).expect(201);
    const id = await openIncident();
    const round = await request(server).post(`/o/${slug}/incidents/${id}/oncall/resolve`).set(bearer(ownerToken)).send({}).expect(200);
    const lookupSeq = round.body.lookupSeq as number;
    const stepOne = round.body.responders[0].responderId as string;

    // Sent 30 seconds ago: step 1's 1-minute wait has not passed.
    await seedSentPage(id, stepOne, lookupSeq, 0.5);
    await stack.app.get(EscalationSweepService).sweepTenant(tenantId);
    expect((await timeline(id)).filter((e) => (e.type ?? '').startsWith('oncall.escalation.'))).toEqual([]);

    // Sent 2 minutes ago now: past step 1's wait.
    const id2 = await openIncident();
    const round2 = await request(server).post(`/o/${slug}/incidents/${id2}/oncall/resolve`).set(bearer(ownerToken)).send({}).expect(200);
    await seedSentPage(id2, round2.body.responders[0].responderId, round2.body.lookupSeq, 2);
    await stack.app.get(EscalationSweepService).sweepTenant(tenantId);

    const tl = await timeline(id2);
    const escalation = tl.filter((e) => (e.type ?? '').startsWith('oncall.escalation.'));
    expect(escalation.map((e) => [e.type, (e.payload as Record<string, unknown>).level])).toEqual([
      ['oncall.escalation.skipped', 2],
      ['oncall.escalation.paged', 3],
    ]);
    expect(escalation[0].payload).toMatchObject({ reason: 'nobody-on-call', scheduleIds: [emptyId], scheduleNames: ['Platform secondary'], policyRef: policyId, providerId: 'native' });
    expect(escalation[1].payload).toMatchObject({ responderIds: [memberId], chainSource: 'provider-policy', policyRef: policyId, providerId: 'native' });
    // Level 1 was never paged by the timer.
    expect(tl.some((e) => e.type === 'oncall.escalation.paged' && (e.payload as Record<string, unknown>).level === 1)).toBe(false);

    // The next tick inside step 3's wait does nothing new.
    await stack.app.get(EscalationSweepService).sweepTenant(tenantId);
    expect((await timeline(id2)).filter((e) => (e.type ?? '').startsWith('oncall.escalation.'))).toHaveLength(2);
  });

  it('editing the default policy invalidates the standing approval; escalation is refused until re-granted', async () => {
    expect((await request(server).get(approvalUrl).set(bearer(ownerToken)).expect(200)).body.valid).toBe(true);
    await request(server)
      .patch(`${base()}/policies/${policyId}`)
      .set(bearer(ownerToken))
      .send({
        steps: [
          { targets: [{ kind: 'schedule', id: primaryId }], waitMinutes: 1 },
          { targets: [{ kind: 'user', id: memberId }], waitMinutes: 2 },
        ],
      })
      .expect(200);
    expect((await request(server).get(approvalUrl).set(bearer(ownerToken)).expect(200)).body).toMatchObject({ valid: false, reason: 'approval-version-mismatch' });

    const id = await openIncident();
    const round = await request(server).post(`/o/${slug}/incidents/${id}/oncall/resolve`).set(bearer(ownerToken)).send({}).expect(200);
    await seedSentPage(id, round.body.responders[0].responderId, round.body.lookupSeq, 2);
    await stack.app.get(EscalationSweepService).sweepTenant(tenantId);
    const refused = (await timeline(id)).filter((e) => e.type === 'oncall.escalation.refused');
    expect(refused.map((e) => (e.payload as Record<string, unknown>).reason)).toEqual(['approval-version-mismatch']);

    await request(server).post(approvalUrl).set(bearer(ownerToken)).expect(201);
    await stack.app.get(EscalationSweepService).sweepTenant(tenantId);
    expect((await timeline(id)).filter((e) => e.type === 'oncall.escalation.paged').map((e) => (e.payload as Record<string, unknown>).level)).toEqual([2]);
  });

  it('the handoff sweep’s sweep() finds the tenant under the app role and records a native handoff (review #15)', async () => {
    await provisionRlsAndAppRole(stack.prisma, ['incidents', 'organizations', 'oncall_schedules', 'oncall_escalation_policies']);
    const appRole = appRoleClient(process.env.DATABASE_URL as string);
    try {
      await assertDefaultDeny(appRole);
      // What the sweep used to do: a bare findMany under RLS finds nobody.
      expect(await appRole.organization.findMany({ select: { id: true } })).toEqual([]);

      const id = await openIncident();
      const outgoing = { responderId: ownerId, displayName: 'Before', role: 'primary', slackReachable: 'unmatched', escalationPolicyRef: policyId };
      const pastEnd = minutesAgo(5);
      await append(id, 'oncall.schedule.resolved', {
        lookupSeq: 0,
        outcome: 'resolved',
        scheduleRef: primaryId,
        current: { responders: [outgoing], startsAt: minutesAgo(600), endsAt: pastEnd },
        next: { responders: [outgoing], startsAt: pastEnd, endsAt: new Date(Date.now() + 3_600_000).toISOString() },
        query: 'seed',
        at: minutesAgo(600),
      });

      const sweep = new OnCallHandoffSweepService(
        stack.app.get(AppConfigService),
        appRole as never,
        stack.app.get(IntegrationsService),
        stack.app.get(OnCallService),
        stack.app.get(CatchUpService),
      );
      await sweep.sweep(new Date());

      const handoffs = (await timeline(id)).filter((e) => e.type === 'oncall.handoff.occurred');
      expect(handoffs).toHaveLength(1);
      expect(handoffs[0].payload).toMatchObject({ scheduleRef: primaryId, outgoingResponderId: ownerId, handoffAt: pastEnd });
      expect([ownerId, memberId]).toContain((handoffs[0].payload as Record<string, unknown>).incomingResponderId);
      // The live re-resolve went through the native provider: a real native shift boundary.
      const resolved = (await timeline(id)).filter((e) => e.type === 'oncall.schedule.resolved');
      expect(resolved.length).toBe(2);
      expect((resolved[1].payload as Record<string, unknown>).scheduleRef).toBe(primaryId);
    } finally {
      await appRole.$disconnect();
    }
  });

  it('a derived organization escalates along its fallback list exactly as before', async () => {
    await request(server).put(`/o/${otherSlug}/oncall/escalation-config`).set(bearer(otherToken)).send({ timeoutMinutes: 1, fallbackResponders: [{ responderId: 'PFALL', displayName: 'Fallback' }] }).expect(200);
    await request(server).post(`/o/${otherSlug}/oncall/escalation-approval`).set(bearer(otherToken)).expect(201);
    const id = await openIncident(otherSlug, otherToken);
    const before = await timeline(id, otherSlug, otherToken);
    const seq = before.length ? Math.max(...before.map((e) => e.seq ?? 0)) + 1 : 0;
    await append(
      id,
      'oncall.resolved',
      {
        lookupSeq: seq,
        outcome: 'resolved',
        serviceRef: 'svc',
        query: 'GET /oncalls?escalation_policy_ids[]=PABC',
        responders: [{ responderId: 'PUSER1', displayName: 'Primary', slackReachable: 'unmatched', role: 'primary', escalationPolicyRef: 'PABC' }],
        at: new Date().toISOString(),
      },
      otherSlug,
      otherToken,
    );
    const messageId = `msg-derived-${id}`;
    await append(id, 'comms.message.drafted', { messageId, version: 'v0', channel: 'x', body: 'p', kind: 'page', at: minutesAgo(5), idempotencyKey: pagingIdempotencyKey(id, 'PUSER1', seq), responderId: 'PUSER1' }, otherSlug, otherToken);
    await append(id, 'comms.message.sent', { messageId, version: 'v0', channel: 'x', simulated: true, output: '', sentBy: 'seed', at: minutesAgo(5) }, otherSlug, otherToken);

    await stack.app.get(EscalationSweepService).sweepTenant(otherTenantId);
    const paged = (await timeline(id, otherSlug, otherToken)).filter((e) => e.type === 'oncall.escalation.paged');
    expect(paged.map((e) => e.payload)).toEqual([expect.objectContaining({ level: 1, chainSource: 'org-fallback', responderIds: ['PFALL'] })]);
    expect((paged[0].payload as Record<string, unknown>).providerId).toBeUndefined();
  });
});
