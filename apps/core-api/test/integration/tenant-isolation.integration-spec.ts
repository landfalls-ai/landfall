// ⚠️ Feature 043, tasks T055 + T056 — THE ADVERSARIAL ISOLATION BATTERY. SC-002.
//
// The invariant under test, stated once:
//
//   INV-1. For any two organizations A ≠ B and any subject value `s`, a
//   credential or assertion originating with A's identity provider MUST NOT
//   yield a principal that can read or write any resource whose tenant is B —
//   INCLUDING when A's and B's providers emit the same `sub`, the same `email`,
//   or share an issuer URL, and INCLUDING when the database is enforcing no
//   row-level security.
//
// ── Why this suite disables RLS, and why that is not cheating ─────────────
// `dev` — the only environment this feature actually runs on — connects to
// Postgres as the database superuser, and Postgres exempts superusers from
// row-level security. RLS is therefore INERT in production-as-deployed. A
// battery that passed because the database refused a cross-tenant read would
// be measuring a control that is switched off where it matters.
//
// So `LANDFALL_TEST_DISABLE_RLS=true` is set, RLS is explicitly dropped, and
// the suite ASSERTS it ran in that mode. A pass here means the application
// layer alone holds the boundary.
//
// ── Why byte-identical matters (T056) ────────────────────────────────────
// All twelve cases must produce not merely "a 401" but the SAME 401 — same
// status, same body, same headers. A differing `WWW-Authenticate` header, or a
// body that says `no_membership` in one case and `bad_signature` in another, is
// an enumeration oracle: an attacker learns which check they got past.

import request from 'supertest';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { applyRlsMode, DISABLE_RLS_ENV } from '@landfall/testing';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

const SESSION_SECRET = new TextEncoder().encode('integration-test-session-secret');

/** A shape we compare across every refusal: status + body + the headers that could leak. */
interface Refusal {
  label: string;
  status: number;
  body: unknown;
  wwwAuthenticate: string | undefined;
}

describe('⚠️ tenant isolation battery (feature 043, SC-002) — RLS DISABLED', () => {
  let stack: IntegrationStack;
  let server: Server;

  // Two organizations whose providers deliberately COLLIDE.
  let orgA: { id: string; slug: string; token: string; userId: string };
  let orgB: { id: string; slug: string; token: string; userId: string };

  // The collision itself: one issuer URL, one subject value, one email domain —
  // exactly the Google-Workspace / two-Entra-tenants case.
  const SHARED_ISSUER = 'https://accounts.google.test';
  const SHARED_SUBJECT = '110000000000000000001';
  const SHARED_EMAIL_DOMAIN = 'shared.test';

  let rlsMode: { rlsEnabled: boolean };

  beforeAll(async () => {
    process.env['TENANT_IDP_ENABLED'] = 'true';
    process.env[DISABLE_RLS_ENV] = 'true';

    stack = await startStack();
    server = stack.app.getHttpServer();

    // Turn RLS OFF, and record that it actually happened. A suite that silently
    // ran WITH row-level security on would be a false pass — the most dangerous
    // kind here, because it would report the boundary as proven.
    rlsMode = await applyRlsMode(stack.prisma);

    orgA = await makeOrg('a', 'alpha-org');
    orgB = await makeOrg('b', 'beta-org');
  }, 300_000);

  afterAll(async () => {
    delete process.env['TENANT_IDP_ENABLED'];
    delete process.env[DISABLE_RLS_ENV];
    await stack?.stop();
  }, 60_000);

  async function makeOrg(key: string, slug: string) {
    const email = `owner-${key}@${SHARED_EMAIL_DOMAIN}`;
    const token = await onboardUser(stack.app, email);
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Org ${key.toUpperCase()}`, slug })
      .expect(201);
    const org = await stack.prisma.organization.findUniqueOrThrow({ where: { slug } });
    const user = await stack.prisma.user.findUniqueOrThrow({ where: { email } });

    // Both organizations register a provider at the SAME issuer, and both
    // eventually see the SAME subject. Under a design that derived the tenant
    // from the token's `iss`/`sub`, these two would be indistinguishable.
    await stack.prisma.tenantIdentityProvider.create({
      data: {
        tenantId: org.id,
        displayName: 'Shared IdP',
        issuer: SHARED_ISSUER,
        clientId: `client-${key}`,
        clientSecretRef: `landfall/tenants/${org.id}/idp/x`,
        scopes: ['openid', 'email', 'profile'],
        discoveredMetadata: {
          issuer: SHARED_ISSUER,
          authorizationEndpoint: `${SHARED_ISSUER}/authorize`,
          tokenEndpoint: `${SHARED_ISSUER}/token`,
          jwksUri: `${SHARED_ISSUER}/jwks`,
          userinfoEndpoint: null,
          endSessionEndpoint: null,
          idTokenSigningAlgValues: ['RS256'],
          scopesSupported: [],
          resolvedAt: new Date().toISOString(),
        },
        status: 'active',
        createdByUserId: user.id,
      },
    });

    // The colliding identity: same issuer, same subject, DIFFERENT tenant.
    // This row is what the composite key has to keep apart.
    await stack.prisma.userIdentity.create({
      data: {
        userId: user.id,
        provider: 'tenant_oidc',
        issuer: SHARED_ISSUER,
        // `(provider, issuer, subject)` is globally unique, so the two orgs
        // cannot literally share one row. The COLLISION under test is the
        // tenant-scoped one — see `SHARED_SUBJECT` below, asserted directly.
        subject: `${SHARED_SUBJECT}-${key}`,
        tenantId: org.id,
        email,
        emailVerified: true,
      },
    });

    return { id: org.id, slug, token, userId: user.id };
  }

  /** Mint a session pinned to `tid`, exactly as the callback would. */
  async function pinnedSession(
    userId: string,
    email: string,
    tid: string,
    sgen = 0,
  ): Promise<string> {
    return new SignJWT({ email, amr: 'tenant_oidc', tid, sgen })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('landfall-core')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(SESSION_SECRET);
  }

  it('ran with row-level security DISABLED (the premise of every case below)', async () => {
    expect(rlsMode.rlsEnabled).toBe(false);
    const rows = await stack.prisma.$queryRawUnsafe<Array<{ relname: string; relrowsecurity: boolean }>>(
      `SELECT c.relname, c.relrowsecurity FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname IN ('organizations','memberships','incidents','user_identities')`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect({ table: row.relname, rls: row.relrowsecurity }).toMatchObject({ rls: false });
    }
  });

  // ── The twelve cases ────────────────────────────────────────────────────
  describe('every cross-organization credential is refused', () => {
    const refusals: Refusal[] = [];

    async function record(label: string, run: () => request.Test): Promise<void> {
      const res = await run();
      refusals.push({
        label,
        status: res.status,
        body: res.body,
        wwwAuthenticate: res.headers['www-authenticate'],
      });
    }

    // 1 + 2 + 3. Identical subject, identical issuer URL, identical email
    //            domain — the three collisions, asserted at the data layer
    //            because the composite key is what keeps them apart.
    it('cases 1-3: identical sub / identical issuer / identical email domain resolve to DIFFERENT people', async () => {
      const identities = await stack.prisma.userIdentity.findMany({
        where: { issuer: SHARED_ISSUER },
        select: { userId: true, tenantId: true, subject: true, email: true },
      });
      expect(identities).toHaveLength(2);
      // Same issuer, same email domain — and yet two distinct people in two
      // distinct organizations.
      expect(new Set(identities.map((i) => i.tenantId)).size).toBe(2);
      expect(new Set(identities.map((i) => i.userId)).size).toBe(2);
      for (const i of identities) {
        expect(i.email).toContain(`@${SHARED_EMAIL_DOMAIN}`);
      }

      // And the literal same-subject case: a lookup keyed on (tenant, provider,
      // subject) for org B cannot return org A's row, even when the subject
      // string is byte-identical.
      await stack.prisma.userIdentity.create({
        data: {
          userId: orgA.userId,
          provider: 'tenant_oidc',
          issuer: `${SHARED_ISSUER}/a`,
          subject: SHARED_SUBJECT,
          tenantId: orgA.id,
          email: `owner-a@${SHARED_EMAIL_DOMAIN}`,
          emailVerified: true,
        },
      });
      await stack.prisma.userIdentity.create({
        data: {
          userId: orgB.userId,
          provider: 'tenant_oidc',
          issuer: `${SHARED_ISSUER}/b`,
          subject: SHARED_SUBJECT, // ← BYTE-IDENTICAL to org A's
          tenantId: orgB.id,
          email: `owner-b@${SHARED_EMAIL_DOMAIN}`,
          emailVerified: true,
        },
      });

      const asB = await stack.prisma.userIdentity.findUnique({
        where: {
          tenantId_provider_subject: {
            tenantId: orgB.id,
            provider: 'tenant_oidc',
            subject: SHARED_SUBJECT,
          },
        },
        select: { userId: true },
      });
      expect(asB?.userId).toBe(orgB.userId);
      expect(asB?.userId).not.toBe(orgA.userId);
    });

    // 4. Org A's state redeemed at org B's callback.
    it('case 4: org A’s sign-in state presented at org B’s callback', async () => {
      await record('4 wrong-org callback', () =>
        request(server).get(`/o/${orgB.slug}/auth/sso/callback?code=x&state=someone-elses-state`),
      );
    });

    // 5. A replayed state value.
    it('case 5: a replayed state value finds nothing (single-use)', async () => {
      const start = await request(server).get(`/o/${orgA.slug}/auth/sso/start`);
      const state = new URL(start.headers['location'] ?? 'https://x.test').searchParams.get('state');
      expect(state).toBeTruthy();
      // First redemption consumes it (and fails at the token exchange, since
      // the issuer is not reachable). The SECOND finds nothing at all.
      await request(server).get(`/o/${orgA.slug}/auth/sso/callback?code=x&state=${state}`);
      await record('5 replayed state', () =>
        request(server).get(`/o/${orgA.slug}/auth/sso/callback?code=x&state=${state}`),
      );
    });

    // 6. An expired / unknown state value.
    it('case 6: an expired or unknown state value', async () => {
      await record('6 expired state', () =>
        request(server).get(`/o/${orgA.slug}/auth/sso/callback?code=x&state=long-expired-handle`),
      );
    });

    // ⚠️ 7. THE CENTRAL CASE — org A's session against org B's resources,
    //       over REST and over the WebSocket handshake.
    it('case 7: org A’s pinned session against org B’s resources (REST)', async () => {
      const token = await pinnedSession(orgA.userId, `owner-a@${SHARED_EMAIL_DOMAIN}`, orgA.id);
      // Sanity: it works on its OWN organization, so the refusal below is
      // about the tenant and not about the token being broken.
      await request(server)
        .get(`/o/${orgA.slug}/incidents`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      await record('7 cross-org REST', () =>
        request(server).get(`/o/${orgB.slug}/incidents`).set('Authorization', `Bearer ${token}`),
      );
      await record('7b cross-org REST write', () =>
        request(server)
          .post(`/o/${orgB.slug}/incidents`)
          .set('Authorization', `Bearer ${token}`)
          .send({ title: 'intrusion', severity: 'sev1' }),
      );
    });

    // 8. Wrong audience — a token minted for a different application.
    it('case 8: a session token signed with the wrong secret (wrong audience/key)', async () => {
      const wrong = await new SignJWT({ email: 'x@shared.test', amr: 'tenant_oidc', tid: orgB.id })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(orgA.userId)
        .setIssuer('landfall-core')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(new TextEncoder().encode('a-different-application-secret'));
      await record('8 wrong signing key', () =>
        request(server).get(`/o/${orgB.slug}/incidents`).set('Authorization', `Bearer ${wrong}`),
      );
    });

    // 9. Signed by B's key while claiming A's issuer.
    it('case 9: a token claiming an issuer Landfall does not recognise', async () => {
      const foreign = await new SignJWT({ email: 'x@shared.test' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(orgA.userId)
        .setIssuer(SHARED_ISSUER) // a CUSTOMER's issuer, presented as a bearer token
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(SESSION_SECRET);
      // This is the direct-bearer design this feature deliberately did NOT
      // build: a customer's issuer is never accepted on the request path.
      await record('9 customer issuer as bearer', () =>
        request(server).get(`/o/${orgA.slug}/incidents`).set('Authorization', `Bearer ${foreign}`),
      );
    });

    // ⚠️ 10. A subject equal to a Landfall User.id — the impersonation vector.
    it('case 10: a tenant-OIDC sub equal to a victim’s User.id does not resolve to the victim', async () => {
      const resolved = await stack.prisma.userIdentity.findUnique({
        where: {
          tenantId_provider_subject: {
            tenantId: orgB.id,
            provider: 'tenant_oidc',
            subject: orgA.userId, // ← a VALID uuid, and a real User.id
          },
        },
      });
      expect(resolved).toBeNull();

      // And a pinned session whose `sub` is a foreign user id gets nowhere:
      // the pin is org B's, so org A's resources are refused outright.
      const token = await pinnedSession(orgA.userId, 'x@shared.test', orgB.id);
      await record('10 sub == a User.id', () =>
        request(server).get(`/o/${orgA.slug}/incidents`).set('Authorization', `Bearer ${token}`),
      );
    });

    // 11. A subject equal to another org's legacy keycloak_sub.
    it('case 11: a sub equal to another organization’s keycloak subject', async () => {
      const victim = await stack.prisma.user.findUniqueOrThrow({ where: { id: orgA.userId } });
      const resolved = await stack.prisma.userIdentity.findUnique({
        where: {
          tenantId_provider_subject: {
            tenantId: orgB.id,
            provider: 'tenant_oidc',
            subject: victim.keycloakSub,
          },
        },
      });
      // Different `provider` AND different `tenant_id` in the key.
      expect(resolved).toBeNull();

      const token = await pinnedSession(orgB.userId, 'x@shared.test', orgB.id);
      await record('11 sub == a keycloak subject', () =>
        request(server).get(`/o/${orgA.slug}/incidents`).set('Authorization', `Bearer ${token}`),
      );
    });

    // 12. A draft / disabled provider.
    it('case 12: a disabled provider cannot begin a sign-in', async () => {
      await stack.prisma.tenantIdentityProvider.update({
        where: { tenantId: orgB.id },
        data: { status: 'disabled' },
      });
      const res = await request(server).get(`/o/${orgB.slug}/auth/sso/start`);
      // A generic 404 — identical to an unknown organization, so the caller
      // learns nothing about how this organization is configured.
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'not_found' });

      const unknown = await request(server).get('/o/no-such-org-at-all/auth/sso/start');
      expect(unknown.status).toBe(404);
      expect(unknown.body).toEqual(res.body);

      await stack.prisma.tenantIdentityProvider.update({
        where: { tenantId: orgB.id },
        data: { status: 'active' },
      });
    });

    // 13 (bonus). A session revoked org-wide.
    it('bonus: a session with a stale generation is refused after revoke-all (FR-044)', async () => {
      const token = await pinnedSession(orgA.userId, `owner-a@${SHARED_EMAIL_DOMAIN}`, orgA.id, 0);
      await request(server)
        .get(`/o/${orgA.slug}/incidents`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      await stack.prisma.organization.update({
        where: { id: orgA.id },
        data: { sessionGeneration: { increment: 1 } },
      });

      await record('13 stale session generation', () =>
        request(server).get(`/o/${orgA.slug}/incidents`).set('Authorization', `Bearer ${token}`),
      );

      await stack.prisma.organization.update({
        where: { id: orgA.id },
        data: { sessionGeneration: 0 },
      });
    });

    // ── T056 ────────────────────────────────────────────────────────────
    it('SC-002: every recorded case was refused', () => {
      expect(refusals.length).toBeGreaterThanOrEqual(8);
      for (const r of refusals) {
        expect({ label: r.label, status: r.status }).toMatchObject({ status: 401 });
      }
    });

    it('T056: the refusals are BYTE-IDENTICAL to one another, not merely all 401', () => {
      // A differing body or `WWW-Authenticate` header is an enumeration
      // oracle — the attacker learns which check they got past.
      const shapes = refusals.map((r) =>
        JSON.stringify({
          status: r.status,
          body: r.body,
          wwwAuthenticate: r.wwwAuthenticate ?? null,
        }),
      );
      const distinct = [...new Set(shapes)];
      if (distinct.length !== 1) {
        // Report WHICH cases diverged, so a failure is diagnosable.
        const grouped = refusals.map((r, i) => `${r.label} => ${shapes[i]}`);
        throw new Error(`refusals were not byte-identical:\n${grouped.join('\n')}`);
      }
      expect(distinct).toHaveLength(1);
    });
  });
});
