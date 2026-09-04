// governance-settings.integration-spec.ts — the organization's governance
// settings surface (Main-Context Governance FR-021, T051;
// `contracts/governance-settings.md`). Testcontainers: real Postgres + NATS +
// MailHog.
//
// What it covers: the admin gate (a responder member is refused), the default
// read, the closed enum (an unknown mode is a 400, never stored), a real
// change persisting and reading back, the semantic
// `governance.settings.changed` audit row with before/after, and tenant
// isolation (a second organization is untouched). Admin/member setup copies
// `audit.integration-spec.ts`; the org-second-tenant shape copies
// `admission.integration-spec.ts`.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

interface AuditEntry {
  actorId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  occurredAt: string;
}

describe('governance settings — GET/PATCH /o/:slug/governance-settings (FR-021, T051)', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let ownerSub: string;
  let memberToken: string;
  let otherToken: string;
  const slug = 'gov-settings-org';
  const otherSlug = 'gov-settings-org-2';

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const path = (s = slug): string => `/o/${s}/governance-settings`;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'gov-settings-owner@example.com');
    const org = await request(server).post('/onboarding/organizations').set(bearer(ownerToken)).send({ name: 'Governance Settings Org', slug }).expect(201);
    ownerSub = org.body.ownerUserId as string;

    // A responder member — a real invitation, accepted through the mailed token.
    await request(server).post(`/o/${slug}/invitations`).set(bearer(ownerToken)).send({ email: 'gov-settings-member@example.com', role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'gov-settings-member@example.com');
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    memberToken = accept.body.accessToken as string;

    otherToken = await onboardUser(stack.app, 'gov-settings-owner2@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(otherToken)).send({ name: 'Governance Settings Org 2', slug: otherSlug }).expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('refuses a non-admin member on both the read and the write (403)', async () => {
    await request(server).get(path()).set(bearer(memberToken)).expect(403);
    await request(server).patch(path()).set(bearer(memberToken)).send({ retractionDeliveryMode: 'always-interrupt' }).expect(403);
    // And the refusal changed nothing.
    const after = await request(server).get(path()).set(bearer(ownerToken)).expect(200);
    expect(after.body.retractionDeliveryMode).toBe('urgency-routing');
  });

  it('shows the default and the three closed modes to an admin', async () => {
    const res = await request(server).get(path()).set(bearer(ownerToken)).expect(200);
    expect(res.body).toEqual({
      retractionDeliveryMode: 'urgency-routing',
      retractionDeliveryModes: ['urgency-routing', 'always-interrupt', 'next-interaction'],
      adminAdmitEnabled: true, // feature 20260904-095747 (D2): default on
    });
  });

  it('rejects an unknown mode and an unknown key with 400, storing nothing', async () => {
    await request(server).patch(path()).set(bearer(ownerToken)).send({ retractionDeliveryMode: 'shout' }).expect(400);
    await request(server).patch(path()).set(bearer(ownerToken)).send({ retractionDeliveryMode: 'always-interrupt', loudness: 11 }).expect(400);
    const res = await request(server).get(path()).set(bearer(ownerToken)).expect(200);
    expect(res.body.retractionDeliveryMode).toBe('urgency-routing');
  });

  it('persists a valid change, reads it back, and writes a `governance.settings.changed` audit row with before/after', async () => {
    const patched = await request(server).patch(path()).set(bearer(ownerToken)).send({ retractionDeliveryMode: 'always-interrupt' }).expect(200);
    expect(patched.body.retractionDeliveryMode).toBe('always-interrupt');
    expect(patched.body.retractionDeliveryModes).toHaveLength(3);

    const read = await request(server).get(path()).set(bearer(ownerToken)).expect(200);
    expect(read.body.retractionDeliveryMode).toBe('always-interrupt');

    const audit = (await request(server).get(`/o/${slug}/audit`).set(bearer(ownerToken)).expect(200)).body as AuditEntry[];
    const changed = audit.filter((e) => e.action === 'governance.settings.changed');
    expect(changed).toHaveLength(1);
    expect(changed[0]!.actorId).toBe(ownerSub);
    expect(changed[0]!.targetId).toBe(slug);
    expect(changed[0]!.metadata).toMatchObject({
      setting: 'retractionDeliveryMode',
      before: 'urgency-routing',
      after: 'always-interrupt',
    });
  });

  it('a PATCH that changes nothing writes no second semantic audit row', async () => {
    await request(server).patch(path()).set(bearer(ownerToken)).send({ retractionDeliveryMode: 'always-interrupt' }).expect(200);
    await request(server).patch(path()).set(bearer(ownerToken)).send({}).expect(200);
    const audit = (await request(server).get(`/o/${slug}/audit`).set(bearer(ownerToken)).expect(200)).body as AuditEntry[];
    expect(audit.filter((e) => e.action === 'governance.settings.changed')).toHaveLength(1);
  });

  it('leaves a second organization untouched, and refuses its admin on this one', async () => {
    const other = await request(server).get(path(otherSlug)).set(bearer(otherToken)).expect(200);
    expect(other.body.retractionDeliveryMode).toBe('urgency-routing');
    const otherAudit = (await request(server).get(`/o/${otherSlug}/audit`).set(bearer(otherToken)).expect(200)).body as AuditEntry[];
    expect(otherAudit.some((e) => e.action === 'governance.settings.changed')).toBe(false);
    // Cross-tenant: the other org's owner is nobody here.
    await request(server).get(path()).set(bearer(otherToken)).expect(403);
  });
});
