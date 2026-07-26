// Feature 031 US3 — the self-scoped current-user profile (GET/PATCH /me):
// default-deny without a token, self-scoped updates, and display-name
// sanitization/validation. FR-015/FR-016, SC-008, Principle II.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('me / profile (feature 031 US3) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  let otherToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'me-user@example.com');
    otherToken = await onboardUser(stack.app, stack.mailhogApiUrl, 'other-user@example.com');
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
});
