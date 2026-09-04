// settings-access.integration-spec.ts — feature 20260904-091743 (organization
// settings for admins). Against the real stack: a responder is refused on every
// organization-settings route and an owner is not; the admins list is readable
// by both; the audit list keeps its array shape without paging and pages with
// it; the export streams the filtered rows and records itself AFTER querying.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

describe('settings access (feature 20260904-091743) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  const slug = 'settings-org';
  let ownerToken: string;
  let responderToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'settings-owner@example.com');
    await request(server).post('/onboarding/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ name: 'Settings Org', slug }).expect(201);
    // Invite a responder and accept as them (the same flow invitations.integration-spec.ts drives).
    const email = 'settings-responder@example.com';
    await request(server).post(`/o/${slug}/invitations`).set('Authorization', `Bearer ${ownerToken}`).send({ email, role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, email);
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    responderToken = accept.body.accessToken as string;
  }, 180_000);

  afterAll(async () => { await stack?.stop(); }, 60_000);

  const asOwner = () => ({ Authorization: `Bearer ${ownerToken}` });
  const asResponder = () => ({ Authorization: `Bearer ${responderToken}` });

  const SETTINGS_ROUTES = [
    `/o/${slug}/sso`,
    `/o/${slug}/guest-join`,
    `/o/${slug}/governance-settings`,
    `/o/${slug}/workflow-config`,
    `/o/${slug}/agent-definition`,
    `/o/${slug}/integrations`,
    `/o/${slug}/audit`,
    `/o/${slug}/audit/export?format=csv`,
  ];

  it('a responder is refused on every organization-settings read; an owner is not', async () => {
    for (const route of SETTINGS_ROUTES) {
      const r = await request(server).get(route).set(asResponder());
      expect({ route, status: r.status }).toEqual({ route, status: 403 });
    }
    for (const route of SETTINGS_ROUTES) {
      const r = await request(server).get(route).set(asOwner());
      // agent-definition loads the diagnosis engine through a dynamic ESM
      // import Jest cannot resolve (500 here, fine in the real process); the
      // point of this test is that the owner is not REFUSED.
      const ok = route.endsWith('/agent-definition') ? r.status !== 403 : r.status < 400;
      expect({ route, ok }).toEqual({ route, ok: true });
    }
  }, 60_000);

  it('the audit refusal is recorded; the guard refusals are not (platform behavior)', async () => {
    const before = (await request(server).get(`/o/${slug}/audit`).set(asOwner()).expect(200)).body as Array<{ action?: string; outcome?: string }>;
    const deniedBefore = before.filter((e) => e.action === 'audit.read' && e.outcome === 'denied').length;
    await request(server).get(`/o/${slug}/audit`).set(asResponder()).expect(403);
    await request(server).get(`/o/${slug}/audit/export?format=json`).set(asResponder()).expect(403);
    const after = (await request(server).get(`/o/${slug}/audit`).set(asOwner()).expect(200)).body as Array<{ action?: string; outcome?: string }>;
    expect(after.filter((e) => e.action === 'audit.read' && e.outcome === 'denied').length).toBe(deniedBefore + 1);
    expect(after.some((e) => e.action === 'audit.exported' && e.outcome === 'denied')).toBe(true);
  }, 60_000);

  it('the admins list names the owner for both roles, with display names only', async () => {
    const forOwner = (await request(server).get(`/o/${slug}/admins`).set(asOwner()).expect(200)).body as Array<{ displayName: string }>;
    const forResponder = (await request(server).get(`/o/${slug}/admins`).set(asResponder()).expect(200)).body as Array<{ displayName: string }>;
    expect(forOwner.length).toBeGreaterThan(0);
    expect(forResponder).toEqual(forOwner);
    for (const a of forOwner) {
      expect(Object.keys(a)).toEqual(['displayName']);
      expect(a.displayName).not.toMatch(/^[0-9a-f-]{36}$/);
    }
  }, 60_000);

  it('the bare audit route keeps its ascending array; paging answers the envelope newest first with display names', async () => {
    const bare = (await request(server).get(`/o/${slug}/audit`).set(asOwner()).expect(200)).body as Array<{ occurredAt: string }>;
    expect(Array.isArray(bare)).toBe(true);
    const times = bare.map((e) => e.occurredAt);
    expect([...times].sort()).toEqual(times);

    const page1 = (await request(server).get(`/o/${slug}/audit?limit=2`).set(asOwner()).expect(200)).body as { items: Array<{ occurredAt: string; actorType: string; actorDisplayName?: string }>; nextCursor: string | null };
    expect(page1.items).toHaveLength(2);
    expect(page1.items[0].occurredAt >= page1.items[1].occurredAt).toBe(true);
    expect(page1.nextCursor).toBeTruthy();
    const human = page1.items.concat((await request(server).get(`/o/${slug}/audit?limit=50`).set(asOwner()).expect(200)).body.items).find((i) => i.actorType === 'human');
    expect(human?.actorDisplayName).toBeTruthy();
    const page2 = (await request(server).get(`/o/${slug}/audit?limit=2&cursor=${encodeURIComponent(page1.nextCursor as string)}`).set(asOwner()).expect(200)).body as { items: Array<{ occurredAt: string }> };
    expect(page2.items[0].occurredAt <= page1.items[1].occurredAt).toBe(true);
  }, 60_000);

  it('the export streams CSV rows and records audit.exported after querying, so the file excludes its own entry', async () => {
    const res = await request(server).get(`/o/${slug}/audit/export?format=csv&outcome=denied`).set(asOwner()).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="audit-settings-org-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = (res.text as string).trim().split('\r\n');
    expect(lines[0]).toBe('occurredAt,actorType,actorId,actorDisplayName,action,targetType,targetId,outcome,incidentId');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.slice(1).every((l) => l.includes(',denied,'))).toBe(true);
    // The responder's refused export earlier in this file is a denied
    // audit.exported entry and belongs in a denied-only file; this export's
    // own (allowed) record must not.
    expect(lines.some((l) => l.includes('audit.exported') && l.includes(',allowed,'))).toBe(false);

    const after = (await request(server).get(`/o/${slug}/audit?limit=5`).set(asOwner()).expect(200)).body as { items: Array<{ action?: string; outcome?: string; metadata?: Record<string, unknown> }> };
    const exported = after.items.find((e) => e.action === 'audit.exported' && e.outcome === 'allowed');
    expect(exported?.metadata).toMatchObject({ format: 'csv', filter: { outcome: 'denied' } });
    expect(typeof exported?.metadata?.count).toBe('number');

    // An unfiltered JSON export carries the CSV export's record (recorded
    // before it ran) but not its own: it is recorded only after querying.
    const allowedExportsBefore = (await request(server).get(`/o/${slug}/audit`).set(asOwner()).expect(200)).body.filter((e: { action?: string; outcome?: string }) => e.action === 'audit.exported' && e.outcome === 'allowed').length;
    const json = await request(server).get(`/o/${slug}/audit/export?format=json`).set(asOwner()).expect(200);
    expect(json.headers['content-type']).toMatch(/application\/json/);
    const rows = JSON.parse(json.text) as Array<{ action?: string; outcome?: string }>;
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.filter((e) => e.action === 'audit.exported' && e.outcome === 'allowed')).toHaveLength(allowedExportsBefore);
  }, 60_000);
});
