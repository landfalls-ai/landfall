// mcp-token.spec.ts — the credential-family separation (feature 042, T009;
// FR-008, SC-010).
//
// The claim this file exists to prove: a credential the hosted connector mints
// is accepted by the connector and by NOTHING ELSE in the platform, and a
// platform session is accepted everywhere else and NOT by the connector. Both
// directions are tested, because a one-directional check would pass on a build
// where the connector happily accepted session tokens — which is the failure
// that would turn one consent tap into full API access.
import { SignJWT } from 'jose';
import { verifyMcpAccessToken, MCP_TOKEN_AUDIENCE, MCP_TOKEN_ISSUER } from '../src/mcp-token';
import { verifyLandfallToken, LANDFALL_SESSION_ISSUER } from '../src/token-verifier';

const MCP_SECRET = new TextEncoder().encode('mcp-secret-mcp-secret-mcp-secret-32');
const SESSION_SECRET = new TextEncoder().encode('session-secret-session-secret-32b');
const RESOURCE = 'https://api-dev.landfalls.ai/o/acme/mcp';

async function mintConnectorToken(
  over: Record<string, unknown> = {},
  opts: { secret?: Uint8Array; issuer?: string; audience?: string; expired?: boolean } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    tid: 'tenant-a',
    gid: 'grant-1',
    scope: 'mcp:read',
    resource: RESOURCE,
    ...over,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('user-1')
    .setIssuer(opts.issuer ?? MCP_TOKEN_ISSUER)
    .setAudience(opts.audience ?? MCP_TOKEN_AUDIENCE)
    .setIssuedAt(opts.expired ? now - 7200 : now)
    .setExpirationTime(opts.expired ? now - 3600 : now + 1800)
    .sign(opts.secret ?? MCP_SECRET);
}

async function mintSessionToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ email: 'priya@acme.example' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('user-1')
    .setIssuer(LANDFALL_SESSION_ISSUER)
    .setIssuedAt(now)
    .setExpirationTime(now + 28800)
    .sign(SESSION_SECRET);
}

describe('a connector token verifies at the connector', () => {
  it('returns the pinned organization, grant, scopes and resource', async () => {
    const token = await mintConnectorToken();
    const principal = await verifyMcpAccessToken(token, {
      secret: MCP_SECRET,
      expectedResource: RESOURCE,
    });
    expect(principal).toMatchObject({
      sub: 'user-1',
      tenantId: 'tenant-a',
      grantId: 'grant-1',
      scopes: ['mcp:read'],
      resource: RESOURCE,
    });
  });

  it('narrows scope to the two connector scopes and drops anything else', async () => {
    const token = await mintConnectorToken({ scope: 'mcp:read mcp:ack openid admin:all' });
    const principal = await verifyMcpAccessToken(token, {
      secret: MCP_SECRET,
      expectedResource: RESOURCE,
    });
    expect(principal.scopes).toEqual(['mcp:read', 'mcp:ack']);
  });

  it('tolerates a trailing slash on the resource comparison', async () => {
    const token = await mintConnectorToken();
    await expect(
      verifyMcpAccessToken(token, { secret: MCP_SECRET, expectedResource: `${RESOURCE}/` }),
    ).resolves.toBeDefined();
  });
});

describe('⚠️ SC-010 — the two families never cross', () => {
  it('a CONNECTOR token is REJECTED by verifyLandfallToken (the REST/realtime/edge verifier)', async () => {
    const token = await mintConnectorToken();
    await expect(
      verifyLandfallToken(token, { sessionSecret: SESSION_SECRET }),
    ).rejects.toThrow(/unrecognized token issuer/);
    // …and it is rejected even if the connector secret were somehow the session
    // secret, because the ISSUER is checked first.
    await expect(
      verifyLandfallToken(token, { sessionSecret: MCP_SECRET }),
    ).rejects.toThrow(/unrecognized token issuer/);
  });

  it('a SESSION token is REJECTED by verifyMcpAccessToken', async () => {
    const token = await mintSessionToken();
    await expect(
      verifyMcpAccessToken(token, { secret: SESSION_SECRET, expectedResource: RESOURCE }),
    ).rejects.toThrow(/not a connector token/);
  });

  it('a token signed with AUTH_SESSION_SECRET but claiming aud=landfall-mcp is REJECTED', async () => {
    // This is the key-mix-up case the startup check also guards. Even if an
    // attacker could stamp the right issuer and audience, the wrong key fails.
    const token = await mintConnectorToken({}, { secret: SESSION_SECRET });
    await expect(
      verifyMcpAccessToken(token, { secret: MCP_SECRET, expectedResource: RESOURCE }),
    ).rejects.toThrow();
  });

  it('a token with the right key but the WRONG AUDIENCE is rejected', async () => {
    const token = await mintConnectorToken({}, { audience: 'landfall-edge' });
    await expect(
      verifyMcpAccessToken(token, { secret: MCP_SECRET, expectedResource: RESOURCE }),
    ).rejects.toThrow();
  });
});

describe('per-request pinning', () => {
  it('REJECTS a credential replayed at another organization (SC-009)', async () => {
    const token = await mintConnectorToken(); // minted for /o/acme/mcp
    await expect(
      verifyMcpAccessToken(token, {
        secret: MCP_SECRET,
        expectedResource: 'https://api-dev.landfalls.ai/o/globex/mcp',
      }),
    ).rejects.toThrow(/not valid for this resource/);
  });

  it('REJECTS an organization-wide credential at an incident-scoped resource (FR-033)', async () => {
    const token = await mintConnectorToken();
    await expect(
      verifyMcpAccessToken(token, {
        secret: MCP_SECRET,
        expectedResource: 'https://api-dev.landfalls.ai/o/acme/i/42/mcp',
      }),
    ).rejects.toThrow(/not valid for this resource/);
  });

  it('REJECTS an expired credential', async () => {
    const token = await mintConnectorToken({}, { expired: true });
    await expect(
      verifyMcpAccessToken(token, { secret: MCP_SECRET, expectedResource: RESOURCE }),
    ).rejects.toThrow();
  });

  it('REJECTS a credential missing its organization pin, grant, resource, or scope', async () => {
    for (const missing of ['tid', 'gid', 'resource', 'scope']) {
      const claims: Record<string, unknown> = {
        tid: 'tenant-a',
        gid: 'grant-1',
        scope: 'mcp:read',
        resource: RESOURCE,
      };
      delete claims[missing];
      const now = Math.floor(Date.now() / 1000);
      const token = await new SignJWT(claims)
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('user-1')
        .setIssuer(MCP_TOKEN_ISSUER)
        .setAudience(MCP_TOKEN_AUDIENCE)
        .setIssuedAt(now)
        .setExpirationTime(now + 1800)
        .sign(MCP_SECRET);
      await expect(
        verifyMcpAccessToken(token, { secret: MCP_SECRET, expectedResource: RESOURCE }),
      ).rejects.toThrow();
    }
  });

  it('REJECTS a malformed token', async () => {
    await expect(
      verifyMcpAccessToken('not.a.token', { secret: MCP_SECRET, expectedResource: RESOURCE }),
    ).rejects.toThrow(/malformed connector token/);
  });
});
