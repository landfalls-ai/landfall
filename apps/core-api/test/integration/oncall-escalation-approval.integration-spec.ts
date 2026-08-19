// oncall-escalation-approval.integration-spec.ts — feature 056/story #211
// GATE (Testcontainers: real Postgres). Drives the standing escalation-policy
// approval end to end: grant, revoke, auto-invalidation on a config edit, and
// admin-only enforcement — the constitutional precondition (Principle V) the
// escalation sweep depends on before it may send anything unattended.
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

describe('standing escalation-policy approval (feature 056/story #211)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let ownerToken: string;
  const slug = 'escalation-approval-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'escalation-approval-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Escalation Approval Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  const auth = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const configUrl = `/o/${slug}/oncall/escalation-config`;
  const approvalUrl = `/o/${slug}/oncall/escalation-approval`;

  it('reads documented defaults when nothing is configured yet', async () => {
    const res = await request(server).get(configUrl).set(auth(ownerToken)).expect(200);
    expect(res.body).toEqual({ timeoutMinutes: 5, fallbackResponders: [] });
  });

  it('reports no-approval before anything is granted', async () => {
    const res = await request(server).get(approvalUrl).set(auth(ownerToken)).expect(200);
    expect(res.body.valid).toBe(false);
    expect(res.body.reason).toBe('no-approval');
    expect(res.body.history).toEqual([]);
  });

  it('grants a standing approval, recording who/when/version', async () => {
    await request(server)
      .put(configUrl)
      .set(auth(ownerToken))
      .send({ timeoutMinutes: 5, fallbackResponders: [{ responderId: 'r1', displayName: 'Ana' }] })
      .expect(200);

    const granted = await request(server).post(approvalUrl).set(auth(ownerToken)).expect(201);
    expect(granted.body.valid).toBe(true);
    expect(granted.body.version).toMatch(/^v[0-9a-f]+$/);
    expect(granted.body.approvedByName).toBeTruthy();
    expect(granted.body.approvedAt).toBeTruthy();

    const status = await request(server).get(approvalUrl).set(auth(ownerToken)).expect(200);
    expect(status.body.valid).toBe(true);
    expect(status.body.history).toHaveLength(1);
    expect(status.body.history[0]).toMatchObject({ action: 'granted' });
  });

  it('editing the underlying config auto-invalidates the approval — no explicit revoke needed', async () => {
    const before = await request(server).get(approvalUrl).set(auth(ownerToken)).expect(200);
    expect(before.body.valid).toBe(true);

    const put = await request(server)
      .put(configUrl)
      .set(auth(ownerToken))
      .send({ timeoutMinutes: 10, fallbackResponders: [{ responderId: 'r1', displayName: 'Ana' }] })
      .expect(200);
    expect(put.body.approvalStatus).toBe('invalidated');

    const after = await request(server).get(approvalUrl).set(auth(ownerToken)).expect(200);
    expect(after.body.valid).toBe(false);
    expect(after.body.reason).toBe('approval-version-mismatch');
  });

  it('re-granting after a version mismatch is valid again, and revoking is recorded + idempotent', async () => {
    const regrant = await request(server).post(approvalUrl).set(auth(ownerToken)).expect(201);
    expect(regrant.body.valid).toBe(true);

    const revoke1 = await request(server).delete(approvalUrl).set(auth(ownerToken)).expect(200);
    expect(revoke1.body.valid).toBe(false);
    expect(revoke1.body.reason).toBe('approval-revoked');

    // Idempotent: revoking again is a 200 no-op, not an error.
    const revoke2 = await request(server).delete(approvalUrl).set(auth(ownerToken)).expect(200);
    expect(revoke2.body.valid).toBe(false);

    const status = await request(server).get(approvalUrl).set(auth(ownerToken)).expect(200);
    const revokedEntries = status.body.history.filter((h: { action: string }) => h.action === 'revoked');
    // Exactly ONE revoked row, not two — the second DELETE was a true no-op.
    expect(revokedEntries).toHaveLength(1);
  });

  it('PUT config, grant, and revoke are all refused for a non-admin member (403)', async () => {
    const memberEmail = 'escalation-member@example.com';
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set(auth(ownerToken))
      .send({ email: memberEmail, role: 'responder' })
      .expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, memberEmail);
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    const memberToken = accept.body.accessToken as string;

    // A member CAN read (FR-020).
    await request(server).get(configUrl).set(auth(memberToken)).expect(200);
    await request(server).get(approvalUrl).set(auth(memberToken)).expect(200);

    // A member CANNOT write.
    await request(server)
      .put(configUrl)
      .set(auth(memberToken))
      .send({ timeoutMinutes: 1, fallbackResponders: [] })
      .expect(403);
    await request(server).post(approvalUrl).set(auth(memberToken)).expect(403);
    await request(server).delete(approvalUrl).set(auth(memberToken)).expect(403);
  }, 60_000);

  it('rejects an invalid config write (non-positive timeout, missing responderId)', async () => {
    await request(server)
      .put(configUrl)
      .set(auth(ownerToken))
      .send({ timeoutMinutes: 0, fallbackResponders: [] })
      .expect(400);
    await request(server)
      .put(configUrl)
      .set(auth(ownerToken))
      .send({ timeoutMinutes: 5, fallbackResponders: [{ responderId: '', displayName: 'Nobody' }] })
      .expect(400);
  });
});
