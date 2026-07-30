// Feature 031 US3 — the self-scoped current-user profile (GET/PATCH /me):
// default-deny without a token, self-scoped updates, and display-name
// sanitization/validation. FR-015/FR-016, SC-008, Principle II.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

describe('me / profile (feature 031 US3) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  let otherToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'me-user@example.com');
    otherToken = await onboardUser(stack.app, 'other-user@example.com');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('denies GET /me without a token (default-deny)', async () => {
    await request(server).get('/me').expect(401);
  });

  it('returns the caller’s own profile (email present, no raw id/subject)', async () => {
    const res = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(res.body.email).toBe('me-user@example.com');
    expect(res.body).toHaveProperty('displayName');
    expect(res.body.kind).toBe('member');
    // no raw id / keycloak subject in the payload
    expect(res.body).not.toHaveProperty('id');
    expect(res.body).not.toHaveProperty('sub');
    expect(res.body).not.toHaveProperty('keycloakSub');
  });

  it('updates the caller’s own display name (sanitized + persisted)', async () => {
    const res = await request(server)
      .patch('/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ displayName: '  Ada  Lovelace  ' })
      .expect(200);
    expect(res.body.displayName).toBe('Ada Lovelace'); // whitespace collapsed

    const read = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(read.body.displayName).toBe('Ada Lovelace');
  });

  it('rejects invalid display names and leaves the stored value unchanged', async () => {
    for (const bad of ['   ', '\t\n', '12345', '!!!']) {
      await request(server)
        .patch('/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ displayName: bad })
        .expect((r) => {
          if (r.status !== 400 && r.status !== 422) {
            throw new Error(`expected 400/422 for ${JSON.stringify(bad)}, got ${r.status}`);
          }
        });
    }
    // still the last valid value
    const read = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(read.body.displayName).toBe('Ada Lovelace');
  });

  it('is self-scoped — a body-supplied id cannot retarget another user', async () => {
    // Give the other user a known name first.
    await request(server)
      .patch('/me')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ displayName: 'Grace Hopper' })
      .expect(200);

    // User 1 tries to inject the other user's id/sub — extra fields are ignored;
    // only the caller (req.user.sub) is ever updated.
    await request(server)
      .patch('/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ displayName: 'Attacker', id: 'anything', sub: 'anything', keycloakSub: 'anything' })
      .expect(200);

    const other = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(other.body.displayName).toBe('Grace Hopper'); // untouched
  });

  // Feature 037 — GET /me/organizations: "join an existing organization" is
  // really "the login/register flow can now see what you already belong to".
  // Reuses the outer describe's `token`/`otherToken` fixtures rather than
  // registering fresh accounts per test — /auth/register is IP-throttled
  // (5/15min), and this file already spends 2 of that budget in beforeAll.
  describe('GET /me/organizations', () => {
    it('denies without a token (default-deny)', async () => {
      await request(server).get('/me/organizations').expect(401);
    });

    it('returns an empty list for a user with no memberships', async () => {
      // otherToken hasn't created or joined an org anywhere else in this file.
      const res = await request(server)
        .get('/me/organizations')
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200);
      expect(res.body).toEqual([]);
    });

    it("lists the caller's own organizations after creating one", async () => {
      await request(server)
        .post('/onboarding/organizations')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Org List Co', slug: 'org-list-co' })
        .expect(201);

      const res = await request(server)
        .get('/me/organizations')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(res.body).toEqual([{ slug: 'org-list-co', name: 'Org List Co', role: 'owner' }]);
    });

    it('lists an org joined via invitation accept alongside a self-created one', async () => {
      const ownerToken = await onboardUser(stack.app, 'org-list-inviter@example.com');
      await request(server)
        .post('/onboarding/organizations')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'Invite Target', slug: 'org-list-invite-target' })
        .expect(201);

      // otherToken (other-user@example.com) already has zero orgs (per the
      // empty-list test above) — reuse it as the invitee instead of
      // registering a third account. Accepting for an already-registered
      // email upserts onto the existing User row (emailVerified only —
      // passwordHash is untouched), so their password login keeps working.
      await request(server)
        .post('/o/org-list-invite-target/invitations')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ email: 'other-user@example.com', role: 'responder' })
        .expect(201);

      const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'other-user@example.com');
      await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);

      const res = await request(server)
        .get('/me/organizations')
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200);
      const slugs = (res.body as Array<{ slug: string }>).map((o) => o.slug);
      expect(slugs).toEqual(['org-list-invite-target']);
    });
  });
});
