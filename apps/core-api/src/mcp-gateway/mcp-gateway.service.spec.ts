// mcp-gateway.service.spec.ts — offline unit coverage of the OAuth discovery
// metadata + the Dynamic Client Registration (RFC 7591) proxy (feature 030).
// No Nest, no DB, NO REAL NETWORK: a mock fetch stands in for Keycloak, so this
// proves the safe-DCR gate + the sanitized forward deterministically.
import { McpGatewayService, type FetchLike } from './mcp-gateway.service';

/** A stub AppConfigService exposing only what the service reads. */
const config = {
  keycloak: { url: 'https://keycloak.example.com', realm: 'landfall', clientId: '', clientSecret: '', cliClientId: '' },
  publicBaseUrl: 'https://landfall.example.com',
  authSessionSecret: 'x',
  mcpGateway: { enabled: true, mobileClientId: 'landfall-mobile', rateLimit: 60 },
} as unknown as ConstructorParameters<typeof McpGatewayService>[0];

const prisma = {} as unknown as ConstructorParameters<typeof McpGatewayService>[1];
const reader = {} as unknown as ConstructorParameters<typeof McpGatewayService>[2];
const audit = { async record() {} } as unknown as ConstructorParameters<typeof McpGatewayService>[3];

function makeService(fetchImpl: FetchLike) {
  return new McpGatewayService(config, prisma, reader, audit, fetchImpl);
}

describe('McpGatewayService — OAuth discovery metadata', () => {
  const svc = makeService((async () => ({ status: 200, json: async () => ({}), text: async () => '' })) as FetchLike);

  it('protected-resource metadata names the per-tenant resource + the Keycloak realm', () => {
    const md = svc.protectedResourceMetadata('acme');
    expect(md.resource).toBe('https://landfall.example.com/o/acme/mcp');
    expect(md.authorization_servers).toEqual(['https://keycloak.example.com/realms/landfall']);
  });

  it('authorization-server metadata references Keycloak + the DCR proxy endpoint', () => {
    const md = svc.authorizationServerMetadata();
    expect(md.issuer).toBe('https://keycloak.example.com/realms/landfall');
    expect(md.registration_endpoint).toBe('https://landfall.example.com/mcp/register');
    expect(md.code_challenge_methods_supported).toEqual(['S256']);
    expect(md.token_endpoint_auth_methods_supported).toEqual(['none']);
  });

  it('WWW-Authenticate points at the per-tenant protected-resource metadata', () => {
    expect(svc.wwwAuthenticate('acme')).toContain('/.well-known/oauth-protected-resource/o/acme/mcp');
  });
});

describe('McpGatewayService — DCR proxy (RFC 7591, safe policy, mock Keycloak)', () => {
  it('REJECTS an unsafe registration (confidential client) with 400 and NEVER calls Keycloak', async () => {
    let called = false;
    const svc = makeService((async () => {
      called = true;
      return { status: 201, json: async () => ({ client_id: 'nope' }), text: async () => '' };
    }) as FetchLike);
    const res = await svc.register({ redirect_uris: ['https://x/cb'], token_endpoint_auth_method: 'client_secret_basic' });
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toBe('invalid_client_metadata');
    expect(called).toBe(false); // safe gate rejected before any upstream call
  });

  it('forwards a SANITIZED public PKCE client to Keycloak and relays a 201', async () => {
    let forwardedUrl = '';
    let forwardedBody: Record<string, unknown> = {};
    const svc = makeService((async (url, init) => {
      forwardedUrl = url;
      forwardedBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
      return { status: 201, json: async () => ({ client_id: 'landfall-mobile-xyz' }), text: async () => '' };
    }) as FetchLike);

    const res = await svc.register({
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      // a malicious attempt to widen capability — must be pinned/ignored:
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      client_name: 'Claude iOS',
    });

    expect(forwardedUrl).toBe('https://keycloak.example.com/realms/landfall/clients-registrations/openid-connect');
    expect(forwardedBody.token_endpoint_auth_method).toBe('none');
    expect(forwardedBody.grant_types).toEqual(['authorization_code', 'refresh_token']);
    expect(forwardedBody.response_types).toEqual(['code']);
    expect(forwardedBody.redirect_uris).toEqual(['https://claude.ai/api/mcp/auth_callback']);
    expect(res.status).toBe(201);
    expect((res.body as { client_id: string }).client_id).toBe('landfall-mobile-xyz');
  });

  it('returns 502 (never throws / never egresses) when the Keycloak upstream fails', async () => {
    const svc = makeService((async () => {
      throw new Error('ECONNREFUSED');
    }) as FetchLike);
    const res = await svc.register({ redirect_uris: ['https://x/cb'] });
    expect(res.status).toBe(502);
  });
});
