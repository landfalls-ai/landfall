// member-contact.integration-spec.ts — on-call contact details end to end
// (specs/20261017-oncall-contact-details, T008). Testcontainers: real Postgres,
// OpenFGA, NATS, MailHog, Redis, and the full app.
//
// Covers: the invitation accept response naming the organization (S1); a
// member saving and reading their own details, with the prompt state moving
// none -> skipped -> configured; the admin status (states only) and the
// audited reveal; a non-admin refused; cross-organization isolation over HTTP
// and under FORCE RLS as `landfall_app` (migration 0081 applied as committed);
// SCIM deprovision erasing the details, and reactivation leaving the member
// unconfigured; and a page to a native responder whose saved order is email
// going by email although Slack is reachable, with `contactChoice` recorded
// and no phone, time zone or order on the timeline.
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { TimelineEvent } from '@landfall/contracts';
import type { Prisma } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

describe('member contact details (specs/20261017-oncall-contact-details)', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let memberToken: string;
  let otherToken: string;
  let memberId: string;
  let tenantId: string;
  let otherTenantId: string;
  let scimToken: string;
  const slug = 'contact-org';
  const otherSlug = 'contact-other';
  const memberEmail = 'contact-member@example.com';
  const PHONE_INPUT = '+44 20 7946 0958';
  const PHONE = '+442079460958';
  const ZONE = 'Pacific/Chatham';

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const self = (s = slug): string => `/o/${s}/me/contact`;
  const admin = (s = slug): string => `/o/${s}/members`;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'contact-owner@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(ownerToken)).send({ name: 'Contact Org', slug }).expect(201);

    await request(server).post(`/o/${slug}/invitations`).set(bearer(ownerToken)).send({ email: memberEmail, role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, memberEmail);
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    memberToken = accept.body.accessToken as string;
    // S1: the accept response names the organization the contact step saves to.
    expect(accept.body.organizationSlug).toBe(slug);
    memberId = (await stack.prisma.user.findUnique({ where: { email: memberEmail }, select: { id: true } }))!.id;

    otherToken = await onboardUser(stack.app, 'contact-other@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(otherToken)).send({ name: 'Contact Other', slug: otherSlug }).expect(201);

    tenantId = (await stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } }))!.id;
    otherTenantId = (await stack.prisma.organization.findUnique({ where: { slug: otherSlug }, select: { id: true } }))!.id;

    // SCIM needs the `team` plan.
    const plan = await stack.prisma.plan.findUnique({ where: { key: 'team' } });
    await stack.prisma.subscription.update({ where: { tenantId }, data: { planId: plan!.id, state: 'active' } });
    scimToken = (await request(server).post(`/o/${slug}/scim/enable`).set(bearer(ownerToken)).expect(201)).body.token as string;
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
  }, 120_000);

  const audits = async (action: string): Promise<Array<{ actorId: string | null; targetId: string | null; metadata: unknown }>> =>
    stack.prisma.auditLogEntry.findMany({ where: { tenantId, action }, select: { actorId: true, targetId: true, metadata: true } });

  it('a member saves and reads their own details; the prompt state moves none, skipped, configured', async () => {
    const first = await request(server).get(self()).set(bearer(memberToken)).expect(200);
    expect(first.body).toEqual({ configured: false, skipped: false, phone: null, timeZone: null, order: [], secondEmail: null, updatedAt: null });

    const skipped = await request(server).post(`${self()}/skip`).set(bearer(memberToken)).expect(200);
    expect(skipped.body).toMatchObject({ configured: false, skipped: true });
    expect((await request(server).get(self()).set(bearer(memberToken)).expect(200)).body.skipped).toBe(true);

    // Rejected input is never echoed back.
    const bad = await request(server).put(self()).set(bearer(memberToken)).send({ phone: '+1 415 999 99', timeZone: 'Mars/Olympus', order: ['pager'] }).expect(400);
    const badText = JSON.stringify(bad.body);
    expect(badText).not.toContain('415');
    expect(badText).not.toContain('Mars');
    expect(badText).not.toContain('pager');

    const saved = await request(server)
      .put(self())
      .set(bearer(memberToken))
      .send({ phone: PHONE_INPUT, timeZone: ZONE, order: ['email', 'slack'], secondEmail: 'Contact.Home@Example.org' })
      .expect(200);
    expect(saved.body).toMatchObject({ configured: true, skipped: false, phone: PHONE, timeZone: ZONE, order: ['email', 'slack'], secondEmail: 'contact.home@example.org' });
    const again = await request(server).get(self()).set(bearer(memberToken)).expect(200);
    expect(again.body).toEqual(saved.body);

    // Skipping after saving changes nothing: never prompted again.
    expect((await request(server).post(`${self()}/skip`).set(bearer(memberToken)).expect(200)).body).toMatchObject({ configured: true, skipped: false });

    const updated = await audits('member.contact.updated');
    expect(updated).toEqual([expect.objectContaining({ actorId: memberId, targetId: memberId, metadata: { changed: ['phone', 'timeZone', 'order', 'secondEmail'] } })]);
    const auditText = JSON.stringify(await stack.prisma.auditLogEntry.findMany({ where: { tenantId } }));
    expect(auditText).not.toContain(PHONE);
    expect(auditText).not.toContain('7946');
    expect(auditText).not.toContain(ZONE);
  });

  it('admin: contact-status gives states only; reveal gives values and is audited', async () => {
    const status = await request(server).get(`${admin()}/contact-status`).set(bearer(ownerToken)).expect(200);
    const ownerId = (await stack.prisma.user.findUnique({ where: { email: 'contact-owner@example.com' }, select: { id: true } }))!.id;
    expect(status.body.items).toEqual(
      expect.arrayContaining([
        { userId: memberId, state: 'configured', phoneFirstNoPhone: false },
        { userId: ownerId, state: 'none', phoneFirstNoPhone: false },
      ]),
    );
    expect(JSON.stringify(status.body)).not.toContain(PHONE);
    expect(JSON.stringify(status.body)).not.toContain('@');

    const reveal = await request(server).get(`${admin()}/${memberId}/contact`).set(bearer(ownerToken)).expect(200);
    expect(reveal.body).toMatchObject({ configured: true, phone: PHONE, timeZone: ZONE });
    expect(await audits('member.contact.viewed')).toEqual([expect.objectContaining({ actorId: ownerId, targetId: memberId })]);

    // The existing member directory still carries no phone or email.
    const directory = await request(server).get(admin()).set(bearer(ownerToken)).expect(200);
    expect(JSON.stringify(directory.body)).not.toContain(PHONE);
    expect(JSON.stringify(directory.body)).not.toContain('contact.home');
  });

  it('a non-admin can see nobody\'s details but their own', async () => {
    const ownerId = (await stack.prisma.user.findUnique({ where: { email: 'contact-owner@example.com' }, select: { id: true } }))!.id;
    await request(server).get(`${admin()}/contact-status`).set(bearer(memberToken)).expect(403);
    await request(server).get(`${admin()}/${ownerId}/contact`).set(bearer(memberToken)).expect(403);
    await request(server).get(`${admin()}/${memberId}/contact`).set(bearer(memberToken)).expect(403);
  });

  it('cross-organization isolation: over HTTP, and under FORCE RLS as landfall_app', async () => {
    // Another organization's owner is not a member here.
    await request(server).get(self()).set(bearer(otherToken)).expect(403);
    await request(server).get(`${admin()}/${memberId}/contact`).set(bearer(otherToken)).expect(403);
    // Under their own organization, this member does not exist: 404.
    await request(server).get(`${admin(otherSlug)}/${memberId}/contact`).set(bearer(otherToken)).expect(404);
    expect((await request(server).get(`${admin(otherSlug)}/contact-status`).set(bearer(otherToken)).expect(200)).body.items.some((i: { userId: string }) => i.userId === memberId)).toBe(false);
    // Their own details are their own organization's.
    await request(server).put(self(otherSlug)).set(bearer(otherToken)).send({ timeZone: 'UTC', order: ['slack'] }).expect(200);

    // Migration 0081 as committed, then read as the least-privilege role.
    const prisma = stack.prisma;
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>('SELECT * FROM member_contact_details');
    const sql = readFileSync(join(__dirname, '../../../../libs/persistence/prisma/migrations/0081_member_contact_details/migration.sql'), 'utf8');
    const statements = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').split(/;\s*\n/).map((x) => x.trim()).filter(Boolean);
    await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'landfall_app') THEN CREATE ROLE landfall_app NOLOGIN; END IF; END $$`);
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS member_contact_details CASCADE');
    for (const st of statements) await prisma.$executeRawUnsafe(st);
    for (const r of rows) {
      await prisma.$executeRawUnsafe(
        'INSERT INTO member_contact_details (id, tenant_id, membership_id, user_id, phone_e164, time_zone, contact_order, second_email, configured_at, skipped_at) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7::text[], $8, $9, $10)',
        r.id, r.tenant_id, r.membership_id, r.user_id, r.phone_e164, r.time_zone, r.contact_order, r.second_email, r.configured_at, r.skipped_at,
      );
    }
    // One row per membership.
    const memberRow = rows.find((r) => r.user_id === memberId)!;
    await expect(prisma.$executeRawUnsafe(`INSERT INTO member_contact_details (id, tenant_id, membership_id, user_id) VALUES (gen_random_uuid(), '${tenantId}', '${memberRow.membership_id}', '${memberId}')`)).rejects.toThrow();

    const asApp = async <T>(tenant: string | null, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      prisma.$transaction(async (tx) => {
        if (tenant) await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant}, true)`;
        await tx.$executeRawUnsafe('SET LOCAL ROLE landfall_app');
        return fn(tx);
      });
    const tenants = (rs: Array<{ tenant_id: string }>) => [...new Set(rs.map((r) => r.tenant_id))];
    expect(tenants(await asApp(tenantId, (tx) => tx.$queryRawUnsafe('SELECT tenant_id::text FROM member_contact_details')))).toEqual([tenantId]);
    expect(tenants(await asApp(otherTenantId, (tx) => tx.$queryRawUnsafe('SELECT tenant_id::text FROM member_contact_details')))).toEqual([otherTenantId]);
    expect(await asApp(null, (tx) => tx.$queryRawUnsafe<Array<{ tenant_id: string }>>('SELECT tenant_id::text FROM member_contact_details')).catch(() => [])).toEqual([]);
    await expect(
      asApp(otherTenantId, (tx) => tx.$executeRawUnsafe(`INSERT INTO member_contact_details (id, tenant_id, membership_id, user_id) VALUES (gen_random_uuid(), '${tenantId}', '${memberRow.membership_id}', '${memberId}')`)),
    ).rejects.toThrow();
  });

  it('a page to a native responder with order email goes by email although Slack is reachable; contactChoice is recorded', async () => {
    const t = await request(server).post(`/o/${slug}/triggers`).set(bearer(ownerToken)).send({ title: 'Contact drill', entityHint: 'service:checkout', severity: 'sev2' }).expect(201);
    const id = t.body.incidentId as string;
    const timeline = async (): Promise<TimelineEvent[]> => (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(bearer(ownerToken)).expect(200)).body as TimelineEvent[];
    const tl = await timeline();
    const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    // A schedule-resolved native responder: the user id, matched in Slack.
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(bearer(ownerToken))
      .send({
        type: 'oncall.resolved',
        expectedSeq: seq,
        payload: {
          lookupSeq: seq,
          outcome: 'resolved',
          serviceRef: 'checkout',
          query: 'native',
          at: new Date().toISOString(),
          responders: [
            { responderId: memberId, displayName: 'Contact Member', email: memberEmail, slackHandle: 'U0MEMBER', slackReachable: 'reachable', role: 'primary', escalationPolicyRef: 'p', provenance: { lookupSeq: -1, query: 'native' } },
          ],
        },
      })
      .expect(201);

    const paged = await request(server).post(`/o/${slug}/incidents/${id}/oncall/page`).set(bearer(ownerToken)).send({}).expect(200);
    expect(paged.body.drafted).toHaveLength(1);

    const events = await timeline();
    const draft = events.find((e) => e.type === 'comms.message.drafted')!;
    expect(draft.payload).toMatchObject({ kind: 'page', channel: `email:${memberEmail}`, responderId: memberId, contactChoice: { preferred: 'email', used: 'email' } });

    // The comms API returns the choice for the room's page record.
    const msgs = (await request(server).get(`/o/${slug}/incidents/${id}/comms/messages`).set(bearer(ownerToken)).expect(200)).body as { items: Array<{ kind: string; contactChoice?: unknown }> };
    expect(msgs.items.find((m) => m.kind === 'page')?.contactChoice).toEqual({ preferred: 'email', used: 'email' });

    // S7: nothing on the timeline carries the phone, the time zone or the order.
    const text = JSON.stringify(events);
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain('7946');
    expect(text).not.toContain(ZONE);
    expect(text).not.toContain('"order"');
    expect(text).not.toContain('"timeZone"');
  });

  it('SCIM deprovision erases the details; reactivation leaves the member unconfigured', async () => {
    expect(await stack.prisma.memberContactDetails.count({ where: { tenantId, userId: memberId } })).toBe(1);
    await request(server)
      .patch(`/scim/v2/${slug}/Users/${memberId}`)
      .set(bearer(scimToken))
      .send({ schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'replace', path: 'active', value: false }] })
      .expect(200);
    expect(await stack.prisma.memberContactDetails.count({ where: { tenantId, userId: memberId } })).toBe(0);
    // Another organization's rows are untouched.
    expect(await stack.prisma.memberContactDetails.count({ where: { tenantId: otherTenantId } })).toBe(1);
    // A former member is not revealed: 404.
    await request(server).get(`${admin()}/${memberId}/contact`).set(bearer(ownerToken)).expect(404);

    await request(server)
      .patch(`/scim/v2/${slug}/Users/${memberId}`)
      .set(bearer(scimToken))
      .send({ schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'replace', path: 'active', value: true }] })
      .expect(200);
    const back = await request(server).get(`${admin()}/${memberId}/contact`).set(bearer(ownerToken)).expect(200);
    expect(back.body).toMatchObject({ configured: false, skipped: false, phone: null });
    const status = await request(server).get(`${admin()}/contact-status`).set(bearer(ownerToken)).expect(200);
    expect(status.body.items).toEqual(expect.arrayContaining([{ userId: memberId, state: 'none', phoneFirstNoPhone: false }]));
  });
});
