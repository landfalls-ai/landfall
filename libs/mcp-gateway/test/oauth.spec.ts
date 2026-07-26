// oauth.spec.ts — the OAuth / MCP-authorization discovery + Dynamic Client
// Registration (RFC 7591) safe-policy gate (feature 030, DCR decision). All
// pure/offline: no real network, no real Keycloak. Proves the metadata points
// at the existing Keycloak realm and that enforceSafeRegistration NEVER permits
// a confidential client, a disallowed grant, or a plain-http redirect.
import {
  buildProtectedResourceMetadata,
  buildAuthorizationServerMetadata,
  enforceSafeRegistration,
  SAFE_DCR_POLICY,
} from '../src/oauth';

const KC_ISSUER = 'https://keycloak.example.com/realms/landfall';

describe('OAuth discovery metadata', () => {
  it('protected-resource metadata points at the Keycloak realm as the authorization server', () => {
    const md = buildProtectedResourceMetadata({
      resourceUrl: 'https://landfall.example.com/o/acme/mcp',
      keycloakIssuer: KC_ISSUER,
    });
    expect(md.resource).toBe('https://landfall.example.com/o/acme/mcp');
    expect(md.authorization_servers).toEqual([KC_ISSUER]);
    expect(md.bearer_methods_supported).toEqual(['header']);
  });

  it('authorization-server metadata references Keycloak endpoints + advertises a registration_endpoint (DCR)', () => {
    const md = buildAuthorizationServerMetadata({
      keycloakIssuer: KC_ISSUER,
      registrationEndpoint: 'https://landfall.example.com/o/acme/mcp/register',
    });
    expect(md.issuer).toBe(KC_ISSUER);
    expect(md.authorization_endpoint).toBe(`${KC_ISSUER}/protocol/openid-connect/auth`);
    expect(md.token_endpoint).toBe(`${KC_ISSUER}/protocol/openid-connect/token`);
    expect(md.jwks_uri).toBe(`${KC_ISSUER}/protocol/openid-connect/certs`);
    expect(md.registration_endpoint).toBe('https://landfall.example.com/o/acme/mcp/register');
    // PKCE S256 + public client only + authorization-code flow.
    expect(md.code_challenge_methods_supported).toEqual(['S256']);
    expect(md.token_endpoint_auth_methods_supported).toEqual(['none']);
    expect(md.response_types_supported).toEqual(['code']);
    expect(md.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
  });
});

describe('enforceSafeRegistration (RFC 7591 — safe DCR policy)', () => {
  it('accepts a public PKCE client with an https redirect and pins the safe fields', () => {
    const res = enforceSafeRegistration({
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      client_name: 'Claude iOS',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.sanitized.token_endpoint_auth_method).toBe('none');
    expect(res.sanitized.grant_types).toEqual(['authorization_code', 'refresh_token']);
    expect(res.sanitized.response_types).toEqual(['code']);
    expect(res.sanitized.redirect_uris).toEqual(['https://claude.ai/api/mcp/auth_callback']);
    expect(res.sanitized.scope).toBe('openid email profile');
  });

  it('accepts a native custom-scheme redirect (mobile universal/deep link)', () => {
    const res = enforceSafeRegistration({ redirect_uris: ['com.openai.chatgpt://auth'] });
    expect(res.ok).toBe(true);
  });

  it('REJECTS a confidential client (token_endpoint_auth_method != none)', () => {
    const res = enforceSafeRegistration({
      redirect_uris: ['https://x/cb'],
      token_endpoint_auth_method: 'client_secret_basic',
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toContain('public clients');
  });

  it('REJECTS a disallowed grant type (client_credentials / password / implicit)', () => {
    for (const grant of ['client_credentials', 'password', 'implicit']) {
      const res = enforceSafeRegistration({ redirect_uris: ['https://x/cb'], grant_types: ['authorization_code', grant] });
      expect(res.ok).toBe(false);
    }
  });

  it('REJECTS a plain-http (non-loopback and loopback) redirect uri', () => {
    for (const uri of ['http://evil.example.com/cb', 'http://127.0.0.1/cb', 'http://localhost/cb']) {
      const res = enforceSafeRegistration({ redirect_uris: [uri] });
      expect(res.ok).toBe(false);
    }
  });

  it('REJECTS a missing / empty redirect_uris', () => {
    expect(enforceSafeRegistration({}).ok).toBe(false);
    expect(enforceSafeRegistration({ redirect_uris: [] }).ok).toBe(false);
    expect(enforceSafeRegistration({ redirect_uris: 'https://x/cb' }).ok).toBe(false);
  });

  it('does not pass client-supplied grant/response verbatim — always pins the safe set', () => {
    const res = enforceSafeRegistration({ redirect_uris: ['https://x/cb'], grant_types: ['authorization_code'] });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // even though only authorization_code was requested, refresh_token is pinned
    expect(res.sanitized.grant_types).toEqual([...SAFE_DCR_POLICY.allowedGrantTypes]);
  });
});
