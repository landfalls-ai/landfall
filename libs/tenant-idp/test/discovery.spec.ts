// Feature 043, task T022 — discovery document validation.

import { discoveryUrlFor, validateDiscovery } from '../src/discovery';

const ISSUER = 'https://acme.okta.com';

function doc(overrides: Record<string, unknown> = {}) {
  return {
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/oauth2/v1/authorize`,
    token_endpoint: `${ISSUER}/oauth2/v1/token`,
    jwks_uri: `${ISSUER}/oauth2/v1/keys`,
    userinfo_endpoint: `${ISSUER}/oauth2/v1/userinfo`,
    response_types_supported: ['code', 'id_token', 'code id_token'],
    code_challenge_methods_supported: ['S256'],
    id_token_signing_alg_values_supported: ['RS256'],
    scopes_supported: ['openid', 'email', 'profile'],
    ...overrides,
  };
}

describe('validateDiscovery', () => {
  it('accepts a conformant document and captures everything a sign-in needs', () => {
    const verdict = validateDiscovery(doc(), { expectedIssuer: ISSUER });
    expect(verdict.ok).toBe(true);
    if (!verdict.ok) return;
    expect(verdict.metadata.authorizationEndpoint).toBe(`${ISSUER}/oauth2/v1/authorize`);
    expect(verdict.metadata.jwksUri).toBe(`${ISSUER}/oauth2/v1/keys`);
    expect(verdict.metadata.idTokenSigningAlgValues).toEqual(['RS256']);
  });

  // The issuer comparison is EXACT. A trailing slash is not a typo to forgive:
  // RFC 8414 requires the document's issuer to equal the one used to build its
  // URL, so a mismatch is either a real misconfiguration or someone serving a
  // discovery document for an issuer they do not control.
  it.each([
    [`${ISSUER}/`],
    [ISSUER.toUpperCase()],
    ['https://acme.okta.com.evil.test'],
    ['https://evil.test'],
  ])('refuses a document declaring the different issuer %s', (declared) => {
    const verdict = validateDiscovery(doc({ issuer: declared }), { expectedIssuer: ISSUER });
    expect(verdict).toMatchObject({ ok: false, reason: 'issuer_mismatch' });
  });

  it('refuses a document missing a required endpoint', () => {
    for (const key of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
      const partial = doc();
      delete (partial as Record<string, unknown>)[key];
      expect(validateDiscovery(partial, { expectedIssuer: ISSUER })).toMatchObject({
        ok: false,
        reason: 'missing_endpoint',
      });
    }
  });

  it('refuses http endpoints unless the insecure override is on', () => {
    const insecure = doc({ token_endpoint: 'http://acme.okta.com/oauth2/v1/token' });
    expect(validateDiscovery(insecure, { expectedIssuer: ISSUER })).toMatchObject({
      ok: false,
      reason: 'endpoint_not_https',
    });
    expect(
      validateDiscovery(insecure, { expectedIssuer: ISSUER, allowInsecureHttp: true }),
    ).toMatchObject({ ok: true });
  });

  it('refuses a provider that does not advertise the code response type', () => {
    expect(
      validateDiscovery(doc({ response_types_supported: ['id_token', 'token'] }), {
        expectedIssuer: ISSUER,
      }),
    ).toMatchObject({ ok: false, reason: 'no_code_response_type' });
  });

  // PKCE absence is refused, unlike `response_types_supported` absence. Silence
  // here is meaningful: an authorization-code flow without S256 PKCE is
  // interceptable, and a customer-configured provider is the one place we
  // cannot assume competent defaults.
  it('refuses a provider that does not advertise S256 PKCE, including when the field is absent', () => {
    expect(
      validateDiscovery(doc({ code_challenge_methods_supported: ['plain'] }), {
        expectedIssuer: ISSUER,
      }),
    ).toMatchObject({ ok: false, reason: 'no_s256_pkce' });
    const absent = doc();
    delete (absent as Record<string, unknown>)['code_challenge_methods_supported'];
    expect(validateDiscovery(absent, { expectedIssuer: ISSUER })).toMatchObject({
      ok: false,
      reason: 'no_s256_pkce',
    });
  });

  it('refuses a provider advertising only symmetric or unsigned algorithms', () => {
    for (const algs of [['HS256'], ['none'], ['HS256', 'none']]) {
      expect(
        validateDiscovery(doc({ id_token_signing_alg_values_supported: algs }), {
          expectedIssuer: ISSUER,
        }),
      ).toMatchObject({ ok: false, reason: 'no_acceptable_alg' });
    }
  });

  it('keeps only the acceptable algorithms when a provider advertises a mixture', () => {
    const verdict = validateDiscovery(
      doc({ id_token_signing_alg_values_supported: ['RS256', 'HS256', 'ES256', 'none'] }),
      { expectedIssuer: ISSUER },
    );
    expect(verdict.ok && verdict.metadata.idTokenSigningAlgValues).toEqual(['RS256', 'ES256']);
  });

  it('refuses a non-object document', () => {
    for (const bad of [null, 'text', 42, []]) {
      expect(validateDiscovery(bad, { expectedIssuer: ISSUER })).toMatchObject({ ok: false });
    }
  });
});

describe('discoveryUrlFor', () => {
  it('appends the well-known path, tolerating a trailing slash on the issuer', () => {
    expect(discoveryUrlFor(ISSUER)).toBe(`${ISSUER}/.well-known/openid-configuration`);
    expect(discoveryUrlFor(`${ISSUER}/`)).toBe(`${ISSUER}/.well-known/openid-configuration`);
  });
});
