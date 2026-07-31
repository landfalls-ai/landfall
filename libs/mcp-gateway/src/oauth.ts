// oauth.ts — pure builders + policy for the remote gateway's OAuth / MCP
// authorization discovery (feature 030, DCR decision).
//
// ⚠️ DECLARED DEAD by feature 043, FR-052. ⚠️
//
// Everything below points at Keycloak, and after feature 043 Keycloak is the
// identity provider for LANDFALL'S OWN PERSONNEL only — customer organizations
// authenticate against their own providers and never touch it. A Dynamic
// Client Registration proxy in front of Keycloak therefore has no customer it
// can serve.
//
// It is stated here rather than silently deleted because the code is still
// reachable and someone will read it: the successor is **feature 042**, which
// makes Landfall its own OAuth authorization server for the hosted connector.
// Until 042 lands, this surface remains DEFAULT-OFF (`MCP_GATEWAY_ENABLED`)
// and has never been enabled in any environment — which is why declaring it
// dead costs nothing and breaks nobody.
//
// The hosted MCP server advertises, per the MCP authorization spec:
//   • protected-resource metadata (RFC 9728) → which authorization server(s)
//     protect this resource (the existing Keycloak realm);
//   • authorization-server metadata (RFC 8414) → the OAuth endpoints, PKCE
//     support, AND a `registration_endpoint` so a client that has no
//     pre-registered client can DYNAMICALLY REGISTER (RFC 7591).
//
// Dynamic Client Registration is what lets Claude iOS / ChatGPT auto-register
// without a human pre-provisioning a client. It MUST stay SAFE: registration is
// constrained to a public PKCE-S256 authorization-code client with restricted
// redirect URIs and grant types. `enforceSafeRegistration` is the pure gate the
// gateway applies to every registration request BEFORE forwarding it to
// Keycloak — it never permits arbitrary/unrestricted client creation. These are
// all pure functions (no network) so the discovery + DCR policy is unit-tested
// offline against a mock Keycloak.

/** Protected-resource metadata (RFC 9728) advertised at the well-known path. */
export interface ProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  bearer_methods_supported: string[];
}

/** Authorization-server metadata (RFC 8414) — references the Keycloak realm. */
export interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  registration_endpoint: string;
  response_types_supported: string[];
  grant_types_supported: string[];
  code_challenge_methods_supported: string[];
  token_endpoint_auth_methods_supported: string[];
  scopes_supported: string[];
}

/** Build the protected-resource metadata pointing at the Keycloak realm issuer. */
export function buildProtectedResourceMetadata(input: {
  resourceUrl: string;
  keycloakIssuer: string;
}): ProtectedResourceMetadata {
  return {
    resource: input.resourceUrl,
    authorization_servers: [input.keycloakIssuer],
    bearer_methods_supported: ['header'],
  };
}

/**
 * Build the authorization-server metadata. All endpoints reference the existing
 * Keycloak realm; `registration_endpoint` points at the gateway's DCR proxy
 * (which enforces {@link enforceSafeRegistration} and forwards to Keycloak).
 */
export function buildAuthorizationServerMetadata(input: {
  keycloakIssuer: string;
  registrationEndpoint: string;
}): AuthorizationServerMetadata {
  const issuer = input.keycloakIssuer.replace(/\/$/, '');
  return {
    issuer,
    authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
    token_endpoint: `${issuer}/protocol/openid-connect/token`,
    jwks_uri: `${issuer}/protocol/openid-connect/certs`,
    registration_endpoint: input.registrationEndpoint,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['openid', 'email', 'profile'],
  };
}

/** The safe Dynamic Client Registration policy the gateway enforces. */
export const SAFE_DCR_POLICY = {
  /** Only a PUBLIC client (no secret) — mobile apps cannot hold a secret. */
  tokenEndpointAuthMethod: 'none' as const,
  /** PKCE with S256 is REQUIRED. */
  codeChallengeMethod: 'S256' as const,
  /** Only authorization-code (+ refresh) — no implicit/password/client-credentials. */
  allowedGrantTypes: ['authorization_code', 'refresh_token'] as const,
  allowedResponseTypes: ['code'] as const,
  /** Redirect URIs must be https OR a non-http custom/native scheme (no plain http). */
  allowedRedirectSchemes: ['https'] as const,
  scopes: ['openid', 'email', 'profile'] as const,
};

/** A client-registration request as received from an MCP client (RFC 7591). */
export interface ClientRegistrationRequest {
  redirect_uris?: unknown;
  token_endpoint_auth_method?: unknown;
  grant_types?: unknown;
  response_types?: unknown;
  client_name?: unknown;
  scope?: unknown;
  [k: string]: unknown;
}

/** The sanitized payload the gateway forwards to Keycloak's DCR endpoint. */
export interface SafeClientRegistration {
  redirect_uris: string[];
  token_endpoint_auth_method: 'none';
  grant_types: string[];
  response_types: string[];
  client_name: string;
  scope: string;
}

export type EnforceResult =
  | { ok: true; sanitized: SafeClientRegistration }
  | { ok: false; error: string };

/** A redirect URI is allowed iff https OR a non-http native/custom scheme. */
function isAllowedRedirectUri(uri: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  // plain http (incl. loopback) is NOT allowed for the mobile client — https or
  // a native custom scheme (e.g. `com.example.app:`) only.
  if (scheme === 'http') return false;
  if (scheme === 'https') return true;
  // A custom/native scheme (anything else) is acceptable for a public mobile client.
  return scheme.length > 0;
}

/**
 * Enforce the safe DCR policy on a registration request. Returns a sanitized
 * payload (public client, PKCE-S256-implied, restricted grants/redirects) or a
 * rejection. NEVER passes through client-supplied auth methods, grant types, or
 * response types verbatim — it pins them to the safe set, so a malicious
 * request can never widen the client's capability (product-owner DCR decision).
 */
export function enforceSafeRegistration(req: ClientRegistrationRequest): EnforceResult {
  // redirect_uris — required, must be a non-empty array of allowed URIs.
  const rawUris = req.redirect_uris;
  if (!Array.isArray(rawUris) || rawUris.length === 0) {
    return { ok: false, error: 'redirect_uris is required and must be a non-empty array' };
  }
  const redirectUris: string[] = [];
  for (const u of rawUris) {
    if (typeof u !== 'string' || !isAllowedRedirectUri(u)) {
      return { ok: false, error: `redirect_uri not allowed: ${String(u)}` };
    }
    redirectUris.push(u);
  }

  // token_endpoint_auth_method — if supplied it MUST be `none` (public client).
  if (
    req.token_endpoint_auth_method !== undefined &&
    req.token_endpoint_auth_method !== SAFE_DCR_POLICY.tokenEndpointAuthMethod
  ) {
    return { ok: false, error: 'only public clients (token_endpoint_auth_method=none) may register' };
  }

  // grant_types — if supplied, must be a subset of the allowed set.
  if (req.grant_types !== undefined) {
    if (!Array.isArray(req.grant_types)) {
      return { ok: false, error: 'grant_types must be an array' };
    }
    for (const g of req.grant_types) {
      if (!SAFE_DCR_POLICY.allowedGrantTypes.includes(g as never)) {
        return { ok: false, error: `grant_type not allowed: ${String(g)}` };
      }
    }
  }

  // response_types — if supplied, must be a subset of the allowed set.
  if (req.response_types !== undefined) {
    if (!Array.isArray(req.response_types)) {
      return { ok: false, error: 'response_types must be an array' };
    }
    for (const r of req.response_types) {
      if (!SAFE_DCR_POLICY.allowedResponseTypes.includes(r as never)) {
        return { ok: false, error: `response_type not allowed: ${String(r)}` };
      }
    }
  }

  const clientName =
    typeof req.client_name === 'string' && req.client_name.trim() !== ''
      ? req.client_name.trim().slice(0, 120)
      : 'landfall-mobile';

  return {
    ok: true,
    sanitized: {
      redirect_uris: redirectUris,
      token_endpoint_auth_method: 'none',
      // pin to the full safe set regardless of what was requested
      grant_types: [...SAFE_DCR_POLICY.allowedGrantTypes],
      response_types: [...SAFE_DCR_POLICY.allowedResponseTypes],
      client_name: clientName,
      scope: SAFE_DCR_POLICY.scopes.join(' '),
    },
  };
}
