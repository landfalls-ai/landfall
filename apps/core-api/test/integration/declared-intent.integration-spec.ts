// Story #192, task #231 — the declared-intent endpoint, over real HTTP against
// a real Postgres.
//
// The unit specs cover the gate's logic and the schema's refusals. What only
// this suite can prove is that the WIRING agrees with them: that the route is
// actually behind the member guard, that the strict schema is actually attached
// to the body, that the admin toggle actually reaches the column, and that a
// disabled organization produces the same 404 an unknown one does once Nest's
// exception filter, the guards and the pipes have all had their say.
//
// The ticket's Done-when is asserted directly:
//   * disabled orgs get 404-equivalent behaviour
//   * enabled orgs get a decision
//   * nothing unclassified is persisted
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

const INTENT = {
  category: 'kubernetes',
  entityHints: ['checkout-api', 'prod-us-east-1'],
  startedAt: '2026-08-04T10:00:00.000Z',
};

describe('declared investigation intent (story #192, task #231) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let memberToken: string;
  let viewerToken: string;
  const slug = 'intent-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'intent-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Intent Org', slug })
      .expect(201);

    // A plain member (responder role -> `member` tuple, no `admin`), so the admin
    // gate on the toggle can be tested against someone who is genuinely inside
    // the organization rather than merely unauthenticated. A responder and not a
    // viewer: a viewer is read-only (issue #2408) and cannot declare an intent,
    // which can open a room.
    const memberEmail = 'intent-member@example.com';
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, role: 'responder' })
      .expect(201);
    const memberInvite = await readTokenFromEmail(stack.mailhogApiUrl, memberEmail);
    const memberAccept = await request(server)
      .post('/invitations/accept')
      .send({ token: memberInvite })
      .expect(200);
    memberToken = memberAccept.body.accessToken as string;

    // The read-only member, for the one case that a viewer is refused.
    const viewerEmail = 'intent-viewer@example.com';
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'viewer' })
      .expect(201);
    const viewerInvite = await readTokenFromEmail(stack.mailhogApiUrl, viewerEmail);
    const viewerAccept = await request(server)
      .post('/invitations/accept')
      .send({ token: viewerInvite })
      .expect(200);
    viewerToken = viewerAccept.body.accessToken as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const declare = (token: string, body: object = INTENT, org = slug) =>
    request(server)
      .post(`/o/${org}/edge/declared-intent`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const setEnabled = (enabled: boolean, token = ownerToken) =>
    request(server)
      .put(`/o/${slug}/edge/auto-attach`)
      .set('Authorization', `Bearer ${token}`)
      .send({ edgeAutoAttachEnabled: enabled });

  describe('the organization has not opted in (the shipped state)', () => {
    it('ships OFF — a freshly created organization has the feature disabled', async () => {
      const res = await request(server)
        .get(`/o/${slug}/edge/auto-attach`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(res.body).toEqual({ edgeAutoAttachEnabled: false });
    });

    it('answers a declaration with 404, byte-identical to an unknown organization', async () => {
      const disabled = await declare(ownerToken).expect(404);
      const unknown = await declare(ownerToken, INTENT, 'no-such-org').expect(404);

      // Same status AND same body: a difference in either would tell the caller
      // that this organization exists and could switch the feature on.
      expect(disabled.body).toEqual(unknown.body);
    });

    it('refuses even a member who is authenticated and inside the organization', async () => {
      await declare(memberToken).expect(404);
    });

    it('records nothing in the audit log for a refused declaration', async () => {
      const before = await stack.prisma.auditLogEntry.count({
        where: { action: 'edge.intent.declared' },
      });
      await declare(ownerToken).expect(404);
      const after = await stack.prisma.auditLogEntry.count({
        where: { action: 'edge.intent.declared' },
      });
      expect(after).toBe(before);
    });
  });

  describe('the admin toggle', () => {
    it('denies a plain member reading or writing it (403, not 404)', async () => {
      // Deliberately a DIFFERENT refusal from the declaration route's 404. The
      // setting is ordinary org administration and its existence is not a
      // secret from the org's own members; what must not leak is whether it is
      // switched on, which is what the 404 above protects.
      await request(server)
        .get(`/o/${slug}/edge/auto-attach`)
        .set('Authorization', `Bearer ${memberToken}`)
        .expect(403);
      await setEnabled(true, memberToken).expect(403);
    });

    it('refuses an unauthenticated caller', async () => {
      await request(server).get(`/o/${slug}/edge/auto-attach`).expect(401);
      await request(server).post(`/o/${slug}/edge/declared-intent`).send(INTENT).expect(401);
    });

    it('rejects a body carrying anything but the toggle', async () => {
      await request(server)
        .put(`/o/${slug}/edge/auto-attach`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ edgeAutoAttachEnabled: true, tenantId: 'somebody-else' })
        .expect(400);
    });

    it('an admin turns it on, and the setting reads back', async () => {
      const res = await setEnabled(true).expect(200);
      expect(res.body).toEqual({ edgeAutoAttachEnabled: true });

      const read = await request(server)
        .get(`/o/${slug}/edge/auto-attach`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(read.body).toEqual({ edgeAutoAttachEnabled: true });
    });
  });

  describe('the organization has opted in', () => {
    beforeAll(async () => {
      await setEnabled(true).expect(200);
    });

    it('accepts a classified declaration and returns a decision', async () => {
      const res = await declare(ownerToken).expect(200);
      // AMENDED BY TASK #235 — this assertion doing its job, not a regression.
      // #231 pinned `none` while saying in the same breath that "#235 replaces
      // it with attach/open", and the resolver now resolves. What #231 was
      // actually protecting is kept verbatim: the decision SHAPE the local
      // bridge is written against. The behaviour behind it belongs to
      // `edge-provisional.integration-spec.ts`.
      expect(['attach', 'open', 'none']).toContain(res.body.decision);
    });

    it('accepts an ordinary member, not only an admin', async () => {
      // The people who investigate production are not the people who administer
      // the organization. A member-only path would make the feature useless.
      await declare(memberToken).expect(200);
    });

    it('refuses a viewer (403): a declaration can open a room, and a viewer writes nothing on an incident', async () => {
      const incidentsBefore = await stack.prisma.incident.count();
      const auditBefore = await stack.prisma.auditLogEntry.count({ where: { action: 'edge.intent.declared' } });

      const res = await declare(viewerToken).expect(403);

      expect(JSON.stringify(res.body)).toContain('read-only');
      expect(await stack.prisma.incident.count()).toBe(incidentsBefore);
      expect(await stack.prisma.auditLogEntry.count({ where: { action: 'edge.intent.declared' } })).toBe(auditBefore);
    });

    it('audits the declaration with the classified fields, attributed to the caller', async () => {
      await declare(ownerToken).expect(200);

      const entry = await stack.prisma.auditLogEntry.findFirst({
        where: { action: 'edge.intent.declared' },
        orderBy: { occurredAt: 'desc' },
      });
      expect(entry).not.toBeNull();
      expect(entry!.actorType).toBe('human');
      expect(entry!.metadata).toMatchObject({
        category: 'kubernetes',
        entityHints: ['checkout-api', 'prod-us-east-1'],
      });
    });

    it('opens at most ONE room however many times the same intent is declared', async () => {
      // AMENDED BY TASK #235. "Creates no incident" was true only of #231's
      // no-op resolver and is not the contract any more. What replaces it is the
      // stronger property and the one story #192 actually asks for:
      // join-before-create. The first declaration may open a room; every repeat
      // of it joins that room instead of opening another.
      await declare(ownerToken).expect(200);
      const afterFirst = await stack.prisma.incident.count();

      await declare(ownerToken).expect(200);
      await declare(memberToken).expect(200);

      expect(await stack.prisma.incident.count()).toBe(afterFirst);
    });

    describe('nothing unclassified is persisted', () => {
      it('refuses a body carrying a raw command line under an extra key', async () => {
        const before = await stack.prisma.auditLogEntry.count({
          where: { action: 'edge.intent.declared' },
        });

        await declare(ownerToken, {
          ...INTENT,
          command: 'kubectl -n prod exec checkout-api -- sh',
        }).expect(400);

        // Refused, and nothing about it recorded — not even a redacted trace.
        const after = await stack.prisma.auditLogEntry.count({
          where: { action: 'edge.intent.declared' },
        });
        expect(after).toBe(before);
      });

      it('refuses a command line smuggled into an entity hint', async () => {
        await declare(ownerToken, {
          ...INTENT,
          entityHints: ['psql -h prod.db.internal -c "select * from users"'],
        }).expect(400);
      });

      it('refuses an invented category', async () => {
        await declare(ownerToken, { ...INTENT, category: 'shell-history' }).expect(400);
      });

      it('never writes a command line anywhere in the audit log', async () => {
        // The end-to-end version of the property: after every refusal above,
        // no audit row for this action contains a shell fragment.
        const rows = await stack.prisma.auditLogEntry.findMany({
          where: { action: 'edge.intent.declared' },
        });
        const serialized = JSON.stringify(rows);
        for (const fragment of ['kubectl', 'psql', 'exec', 'select *', 'shell-history']) {
          expect(serialized).not.toContain(fragment);
        }
      });
    });

    it('closes again when an admin turns it off', async () => {
      // The rollback path, end to end: the toggle is the off switch story #192
      // promises, not just a display flag.
      await setEnabled(false).expect(200);
      await declare(ownerToken).expect(404);
      await setEnabled(true).expect(200);
      await declare(ownerToken).expect(200);
    });
  });
});
