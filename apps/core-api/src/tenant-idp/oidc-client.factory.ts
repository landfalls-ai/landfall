// oidc-client.factory.ts — feature 043, task T028.
//
// The ONE file that touches `openid-client` (via `openid-client.loader.ts`,
// which contains the ESM interop). Everything protocol-shaped lives here:
// authorization-URL construction, code exchange, and ID-token validation.
//
// The critical wiring is `customFetch`: the library's network layer IS
// `safe-fetch`, not a parallel one. That was the decisive property in choosing
// this library (research Decision 5) — a library that did its own networking
// would force a choice between the library and the SSRF controls.

import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AppConfigService } from '@landfall/config';
import {
  safeFetch,
  SafeFetchError,
  SIZE_CAPS,
  type DiscoveredMetadata,
} from '@landfall/tenant-idp';
import { loadOpenIdClient } from './openid-client.loader';
import { providerFetchPolicy } from './provider-fetch-policy';

/** Everything the callback needs to verify an assertion for ONE organization. */
export interface ProviderContext {
  issuer: string;
  clientId: string;
  clientSecret: string;
  metadata: DiscoveredMetadata;
}

/** The claims Landfall reads out of a verified ID token. Nothing else is used. */
export interface VerifiedClaims {
  /** The subject EXACTLY as the provider stated it. Opaque. Never parsed. */
  sub: string;
  email?: string;
  emailVerified: boolean;
  displayName?: string;
}

@Injectable()
export class OidcClientFactory {
  private readonly logger = new Logger(OidcClientFactory.name);

  constructor(private readonly config: AppConfigService) {}

  /** PKCE S256: a fresh verifier and its challenge. */
  static pkce(): { verifier: string; challenge: string } {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    return { verifier, challenge };
  }

  /**
   * Build the authorization URL from CACHED discovery metadata.
   *
   * No network call (FR-023). Beginning a sign-in must not depend on the
   * provider being reachable at that instant, and must not be a way to make
   * Landfall emit an outbound request on demand.
   */
  buildAuthorizationUrl(params: {
    metadata: DiscoveredMetadata;
    clientId: string;
    redirectUri: string;
    scopes: string[];
    state: string;
    nonce: string;
    codeChallenge: string;
  }): string {
    const url = new URL(params.metadata.authorizationEndpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', params.clientId);
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set('scope', params.scopes.join(' '));
    url.searchParams.set('state', params.state);
    url.searchParams.set('nonce', params.nonce);
    url.searchParams.set('code_challenge', params.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  /**
   * Exchange the authorization code and validate the ID token against THIS
   * organization's provider.
   *
   * Every check named in contracts/auth-flows.md §3 step 6 is delegated to
   * `openid-client`, which is OpenID-certified: `iss` exactly, `aud`/`azp`,
   * `exp`/`iat`/`nbf` within skew, `nonce`, and the signing algorithm pinned to
   * the asymmetric set the provider advertised. Hand-writing these is how
   * relying parties get subtly broken; that is why the library is here.
   */
  async exchangeAndVerify(params: {
    provider: ProviderContext;
    redirectUri: string;
    code: string;
    codeVerifier: string;
    nonce: string;
  }): Promise<VerifiedClaims> {
    const oidc = await loadOpenIdClient();
    const { allowInsecureHttp } = this.config.tenantIdp;

    const configuration = new oidc.Configuration(
      {
        issuer: params.provider.issuer,
        authorization_endpoint: params.provider.metadata.authorizationEndpoint,
        token_endpoint: params.provider.metadata.tokenEndpoint,
        jwks_uri: params.provider.metadata.jwksUri,
        ...(params.provider.metadata.userinfoEndpoint
          ? { userinfo_endpoint: params.provider.metadata.userinfoEndpoint }
          : {}),
        id_token_signing_alg_values_supported: params.provider.metadata.idTokenSigningAlgValues,
      } as never,
      params.provider.clientId,
      params.provider.clientSecret,
    );

    // THE WIRING THAT MATTERS. Every request openid-client makes — token
    // exchange, JWKS fetch — goes through the guarded fetch. The library does
    // not get its own network.
    configuration[oidc.customFetch] = ((input: string | URL | Request, init?: RequestInit) =>
      this.guardedFetch(input, init, allowInsecureHttp)) as never;

    // A plain-text provider is only ever reachable in local development, and
    // `allowInsecureHttp` is clamped to false in production by AppConfigService.
    if (allowInsecureHttp) {
      oidc.allowInsecureRequests(configuration);
    }

    const currentUrl = new URL(params.redirectUri);
    currentUrl.searchParams.set('code', params.code);
    // openid-client re-checks `state` itself; ours was already redeemed
    // single-use from Redis, so the value passed here is only to satisfy the
    // library's own check. The AUTHORITATIVE state check already happened.
    currentUrl.searchParams.set('state', 'checked-server-side');

    const tokens = await oidc.authorizationCodeGrant(configuration, currentUrl, {
      pkceCodeVerifier: params.codeVerifier,
      expectedNonce: params.nonce,
      expectedState: 'checked-server-side',
      idTokenExpected: true,
    });

    const claims = tokens.claims();
    if (!claims?.sub) throw new Error('ID token carried no subject');

    return {
      sub: String(claims.sub),
      email: typeof claims['email'] === 'string' ? claims['email'] : undefined,
      // Default FALSE. An absent `email_verified` is not a verified email, and
      // the linking policy depends on this being right (research Decision 8).
      emailVerified: claims['email_verified'] === true,
      displayName:
        typeof claims['name'] === 'string'
          ? claims['name']
          : typeof claims['preferred_username'] === 'string'
            ? claims['preferred_username']
            : undefined,
    };
  }

  /** `safe-fetch`, adapted to the `fetch` signature `openid-client` expects. */
  private async guardedFetch(
    input: string | URL | Request,
    init: RequestInit | undefined,
    allowInsecureHttp: boolean,
  ): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = ((init?.method ?? 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET') as
      | 'GET'
      | 'POST';

    const headers: Record<string, string> = {};
    const raw = init?.headers;
    if (raw instanceof Headers) raw.forEach((v, k) => (headers[k] = v));
    else if (Array.isArray(raw)) for (const [k, v] of raw) headers[k] = v;
    else if (raw) Object.assign(headers, raw);

    try {
      const result = await safeFetch(url, {
        method,
        headers,
        body: typeof init?.body === 'string' ? init.body : undefined,
        ...providerFetchPolicy(allowInsecureHttp),
        maxBytes: SIZE_CAPS.jwks,
        timeoutMs: 5_000,
      });
      return new Response(result.body, { status: result.status, headers: result.headers });
    } catch (error) {
      if (error instanceof SafeFetchError) {
        this.logger.warn(`provider fetch refused (${error.reason}): ${error.message}`);
      }
      throw error;
    }
  }
}
