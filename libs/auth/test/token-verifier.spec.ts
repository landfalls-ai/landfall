// token-verifier.spec.ts — feature 024 (US1) GATE for the unified verifier.
// Proves: native HS256 sessions AND Keycloak RS256 tokens are both accepted and
// normalized; algorithm-confusion is rejected; edge scope is preserved; a
// Keycloak token never accidentally gains edge scope; unknown issuers fail closed.
import { SignJWT, generateKeyPair, exportJWK, importJWK, type JWTVerifyGetKey } from 'jose';
import { verifyLandfallToken, LANDFALL_SESSION_ISSUER, EDGE_SESSION_AUDIENCE } from '../src/token-verifier';

const SESSION_SECRET = new TextEncoder().encode('test-session-secret');
const KC_ISSUER = 'http://localhost:8080/realms/landfall';

/** Build a local RS256 key pair + a JWKS resolver (stand-in for Keycloak certs). */
async function rsaSetup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'test-key';
  jwk.alg = 'RS256';
  const pub = await importJWK(jwk, 'RS256');
  const keys: JWTVerifyGetKey = async () => pub as never;
  return { privateKey, keys };
}

describe('verifyLandfallToken — dual-issuer (feature 024)', () => {
  it('accepts a native HS256 session and returns a member principal', async () => {
    const token = await new SignJWT({ email: 'gm@acme.com' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(SESSION_SECRET);
    const p = await verifyLandfallToken(token, { sessionSecret: SESSION_SECRET });
    expect(p).toMatchObject({ sub: 'user-1', email: 'gm@acme.com', kind: 'member', issuer: 'native' });
    expect(p.edge).toBeUndefined();
  });

  it('preserves edge scope + guest kind on an edge/guest session', async () => {
    const token = await new SignJWT({ email: 'dana@vendor.com', edge: { slug: 'acme', incidentId: 'inc-1' } })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('guest:abc')
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setAudience(EDGE_SESSION_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(SESSION_SECRET);
    const p = await verifyLandfallToken(token, { sessionSecret: SESSION_SECRET });
    expect(p.kind).toBe('guest');
    expect(p.edge).toEqual({ slug: 'acme', incidentId: 'inc-1' });
  });

  it('accepts a Keycloak RS256 token and never grants edge scope', async () => {
    const { privateKey, keys } = await rsaSetup();
    const token = await new SignJWT({ email: 'sso@acme.com', name: 'Sso User' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject('kc-user')
      .setIssuer(KC_ISSUER)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey);
    const p = await verifyLandfallToken(token, {
      sessionSecret: SESSION_SECRET,
      keycloak: { issuer: KC_ISSUER, keys },
    });
    expect(p).toMatchObject({ sub: 'kc-user', kind: 'member', issuer: 'keycloak', displayName: 'Sso User' });
    expect(p.edge).toBeUndefined();
  });

  it('rejects alg-confusion: an RS256-issuer token must NOT verify with the HS secret', async () => {
    // A token claiming the native issuer but signed RS256 → HS branch rejects it.
    const { privateKey } = await rsaSetup();
    const forged = await new SignJWT({ email: 'x@x.com' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject('attacker')
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey);
    await expect(verifyLandfallToken(forged, { sessionSecret: SESSION_SECRET })).rejects.toThrow();
  });

  it('rejects an HS256 token whose issuer is unknown', async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u')
      .setIssuer('someone-else')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(SESSION_SECRET);
    await expect(verifyLandfallToken(token, { sessionSecret: SESSION_SECRET })).rejects.toThrow(/unrecognized token issuer/);
  });

  it('rejects a malformed token', async () => {
    await expect(verifyLandfallToken('not-a-jwt', { sessionSecret: SESSION_SECRET })).rejects.toThrow(/malformed/);
  });
});

// ── Feature 043 additions ──────────────────────────────────────────────────
describe('verifyLandfallToken — the organization pin (feature 043)', () => {
  async function sign(claims: Record<string, unknown>): Promise<string> {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(SESSION_SECRET);
  }

  it('propagates tid / amr / sgen and reports issuer `tenant-oidc`', async () => {
    const token = await sign({
      email: 'a@acme.test',
      amr: 'tenant_oidc',
      tid: 'org-a',
      sgen: 4,
    });
    const p = await verifyLandfallToken(token, { sessionSecret: SESSION_SECRET });
    expect(p.issuer).toBe('tenant-oidc');
    expect(p.tid).toBe('org-a');
    expect(p.amr).toBe('tenant_oidc');
    expect(p.sgen).toBe(4);
  });

  // FR-019. A tenant-OIDC session without a pin is not a session missing a
  // field — it is an UNPINNED session spanning every organization the person
  // belongs to, which is a privilege widening. Fail closed.
  it('REFUSES a token claiming amr=tenant_oidc with no tid', async () => {
    const token = await sign({ email: 'a@acme.test', amr: 'tenant_oidc' });
    await expect(
      verifyLandfallToken(token, { sessionSecret: SESSION_SECRET }),
    ).rejects.toThrow(/organization pin/i);
  });

  it('treats an unrecognised amr as absent rather than trusting it', async () => {
    const token = await sign({ email: 'a@acme.test', amr: 'totally-made-up', tid: 'org-a' });
    const p = await verifyLandfallToken(token, { sessionSecret: SESSION_SECRET });
    expect(p.amr).toBeUndefined();
    expect(p.issuer).toBe('native');
  });

  it('leaves an ordinary native session unpinned', async () => {
    const token = await sign({ email: 'a@acme.test' });
    const p = await verifyLandfallToken(token, { sessionSecret: SESSION_SECRET });
    expect(p.issuer).toBe('native');
    expect(p.tid).toBeUndefined();
    expect(p.sgen).toBeUndefined();
  });
});
