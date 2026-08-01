// Feature 043 slice 6, task T077 — FR-050 driven through the REAL guard.
//
// The claim under test is a security boundary, and it is one that used to be
// open: before this slice, ANY authentic Keycloak access token authenticated
// ANY person, for any organization. Keycloak now speaks for Landfall's own
// personnel and nobody else.
//
// ── Why this spec runs a real JWKS server ─────────────────────────────────
// The unit tests in `libs/auth/test/` cover the policy and the verifier by
// injecting an authorizer. What they cannot show is that the wiring is right:
// that `SessionAuthGuard` builds the gate, that the gate's database lookup
// resolves a Keycloak subject the way `UserIdentity` actually stores it, and
// that the refusal comes back as the platform's uniform 401 rather than a 500
// from an unhandled rejection. So this spec signs a genuine RS256 token, serves
// a genuine JWKS over a loopback HTTP server, points `KEYCLOAK_URL` at it, and
// asks the running application.
//
// The same person and the same token are used for both assertions. The ONLY
// thing that changes between them is `organizations.is_internal` — which is
// exactly the property FR-050 is about, and keeps the test from passing for an
// unrelated reason.

import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import request from 'supertest';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

// jose re-exports its types from './types.d.ts', a specifier that only resolves under
// node16/bundler module resolution — this project is on classic `node`, so `CryptoKey`
// is not importable from 'jose' here. Derive it from generateKeyPair's own return type
// instead: that tracks whatever jose actually produces, with no resolution dependency.
type SigningKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

const REALM = 'landfall';
const KC_SUBJECT = 'kc-subject-under-test';
const STAFF_EMAIL = 'personnel@landfalls.ai';

describe('Keycloak is for Landfall personnel only (feature 043 slice 6, T077)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let jwks: HttpServer;
  let issuer: string;
  let signingKey: SigningKey;
  let organizationId: string;
  let slug: string;

  beforeAll(async () => {
    // ── A local stand-in for Keycloak's realm JWKS ───────────────────────
    const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
    signingKey = privateKey;
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'integration-test-key';
    jwk.alg = 'RS256';
    jwk.use = 'sig';

    jwks = createServer((req, res) => {
      if (req.url === `/realms/${REALM}/protocol/openid-connect/certs`) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => jwks.listen(0, '127.0.0.1', resolve));
    const port = (jwks.address() as AddressInfo).port;

    // Pinned BEFORE startStack(): AppConfigModule snapshots process.env at
    // import time, and bootstrap.ts uses `??=` for exactly this case.
    process.env.KEYCLOAK_URL = `http://127.0.0.1:${port}`;
    process.env.KEYCLOAK_REALM = REALM;
    issuer = `http://127.0.0.1:${port}/realms/${REALM}`;

    stack = await startStack();
    server = stack.app.getHttpServer();

    // ── One person, one organization, one Keycloak identity ──────────────
    const sessionToken = await onboardUser(stack.app, STAFF_EMAIL);
    slug = `kc-gate-${Date.now().toString(36)}`;
    const created = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ name: 'Keycloak Gate Org', slug })
      .expect(201);
    organizationId = created.body.id as string;

    const user = await stack.prisma.user.findUnique({
      where: { email: STAFF_EMAIL },
      select: { id: true },
    });
    // The Keycloak subject is bound through `UserIdentity`, never by writing it
    // into `users.id` — the gate resolves it exactly the way the application
    // does, so a divergence between the two would fail this spec.
    await stack.prisma.userIdentity.create({
      data: {
        userId: user!.id,
        provider: 'keycloak',
        issuer,
        subject: KC_SUBJECT,
        emailVerified: true,
        email: STAFF_EMAIL,
      },
    });
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    await new Promise<void>((resolve) => jwks?.close(() => resolve()));
    delete process.env.KEYCLOAK_URL;
    delete process.env.KEYCLOAK_REALM;
  }, 60_000);

  /** An authentic Keycloak access token for the subject above. */
  async function keycloakToken(): Promise<string> {
    return new SignJWT({ email: STAFF_EMAIL, name: 'Landfall Personnel' })
      .setProtectedHeader({ alg: 'RS256', kid: 'integration-test-key' })
      .setSubject(KC_SUBJECT)
      .setIssuer(issuer)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(signingKey);
  }

  async function setInternal(isInternal: boolean): Promise<void> {
    await stack.prisma.organization.update({
      where: { id: organizationId },
      data: { isInternal },
    });
  }

  // ── FR-050, the refusal ────────────────────────────────────────────────
  it('REFUSES an authentic Keycloak token presented for a NON-internal organization', async () => {
    await setInternal(false);
    const res = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${await keycloakToken()}`)
      .expect(401);
    // FR-029: the uniform refusal body. The reason lives in the audit record
    // and the debug log, never in the response — a distinguishable shape would
    // tell an attacker which check they got past.
    expect(res.body).toEqual({ error: 'authentication_failed' });
  });

  it('records the refusal in the audit log rather than only logging it', async () => {
    const entry = await stack.prisma.auditLogEntry.findFirst({
      where: { action: 'auth.keycloak.refused', actorId: KC_SUBJECT },
      orderBy: { occurredAt: 'desc' },
    });
    expect(entry).not.toBeNull();
    expect(entry!.outcome).toBe('denied');
  });

  // ── FR-050, the acceptance ─────────────────────────────────────────────
  it('ACCEPTS the same token once the organization is flagged internal', async () => {
    await setInternal(true);
    const res = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${await keycloakToken()}`)
      .expect(200);
    expect(res.body.email).toBe(STAFF_EMAIL);
  });

  // A Keycloak subject with no UserIdentity row resolves to nobody. Default-deny
  // (Principle II): it must be refused, not treated as a new person.
  it('REFUSES a Keycloak subject that maps to no Landfall user at all', async () => {
    await setInternal(true);
    const stranger = await new SignJWT({ email: 'stranger@example.com' })
      .setProtectedHeader({ alg: 'RS256', kid: 'integration-test-key' })
      .setSubject('kc-subject-that-does-not-exist')
      .setIssuer(issuer)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(signingKey);
    await request(server).get('/me').set('Authorization', `Bearer ${stranger}`).expect(401);
  });

  // The narrowing must not have cost anybody else their sign-in. Everyone
  // outside the personnel organization uses native email+password, and that is
  // the path this whole platform runs on.
  it('leaves native email+password sign-in working for a non-internal organization', async () => {
    await setInternal(false);
    const token = await onboardUser(stack.app, 'customer@acme.test');
    const res = await request(server)
      .get('/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(res.body.email).toBe('customer@acme.test');
  });
});
