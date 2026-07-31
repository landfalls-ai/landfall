// discovery.ts — feature 043, task T022.
//
// Parse and check an OIDC discovery document. Pure: the fetching is
// safe-fetch's job, the checking is this file's, and keeping them apart is what
// lets the checks be tested exhaustively without a network.

import { ACCEPTED_ALGS, type AcceptedAlg } from './jwks-policy';

/** Exactly what a sign-in needs, resolved once at configuration time. */
export interface DiscoveredMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  userinfoEndpoint: string | null;
  endSessionEndpoint: string | null;
  idTokenSigningAlgValues: AcceptedAlg[];
  scopesSupported: string[];
  /** When this snapshot was taken. Refreshed only by explicit re-validation. */
  resolvedAt: string;
}

export type DiscoveryRefusalReason =
  | 'malformed'
  | 'issuer_mismatch'
  | 'missing_endpoint'
  | 'endpoint_not_https'
  | 'no_code_response_type'
  | 'no_s256_pkce'
  | 'no_acceptable_alg';

export type DiscoveryVerdict =
  | { ok: true; metadata: DiscoveredMetadata }
  | { ok: false; reason: DiscoveryRefusalReason; detail: string };

function bad(reason: DiscoveryRefusalReason, detail: string): DiscoveryVerdict {
  return { ok: false, reason, detail };
}

function str(doc: Record<string, unknown>, key: string): string | undefined {
  const v = doc[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function strArray(doc: Record<string, unknown>, key: string): string[] {
  const v = doc[key];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export interface DiscoveryOptions {
  /** The issuer the administrator declared. Must match the document EXACTLY. */
  expectedIssuer: string;
  /** Permits `http://` endpoints. Only ever true in local development. */
  allowInsecureHttp?: boolean;
}

/**
 * Validate a discovery document against the administrator's declared issuer and
 * the platform's minimum protocol requirements.
 *
 * The issuer comparison is **exact** — no trailing-slash tolerance, no case
 * folding. RFC 8414 requires the document's `issuer` to equal the one used to
 * construct its URL, so a mismatch is either a real misconfiguration or someone
 * serving a discovery document for an issuer they do not control. Both deserve
 * a refusal, and papering over the first would silently accept the second.
 */
export function validateDiscovery(raw: unknown, opts: DiscoveryOptions): DiscoveryVerdict {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return bad('malformed', 'discovery document is not a JSON object');
  }
  const doc = raw as Record<string, unknown>;

  const issuer = str(doc, 'issuer');
  if (!issuer) return bad('malformed', 'discovery document has no `issuer`');
  if (issuer !== opts.expectedIssuer) {
    return bad(
      'issuer_mismatch',
      `the provider's discovery document declares issuer "${issuer}", which does not exactly match the configured issuer "${opts.expectedIssuer}"`,
    );
  }

  const authorizationEndpoint = str(doc, 'authorization_endpoint');
  const tokenEndpoint = str(doc, 'token_endpoint');
  const jwksUri = str(doc, 'jwks_uri');
  for (const [name, value] of [
    ['authorization_endpoint', authorizationEndpoint],
    ['token_endpoint', tokenEndpoint],
    ['jwks_uri', jwksUri],
  ] as const) {
    if (!value) return bad('missing_endpoint', `discovery document has no \`${name}\``);
  }

  const userinfoEndpoint = str(doc, 'userinfo_endpoint') ?? null;
  const endSessionEndpoint = str(doc, 'end_session_endpoint') ?? null;

  for (const endpoint of [
    authorizationEndpoint!,
    tokenEndpoint!,
    jwksUri!,
    userinfoEndpoint,
    endSessionEndpoint,
  ]) {
    if (!endpoint) continue;
    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      return bad('malformed', `endpoint is not a valid URL: ${endpoint}`);
    }
    if (parsed.protocol !== 'https:' && !(opts.allowInsecureHttp && parsed.protocol === 'http:')) {
      return bad('endpoint_not_https', `endpoint is not https: ${endpoint}`);
    }
  }

  // `response_types_supported` is REQUIRED by the spec, but real providers omit
  // it. Absent ⇒ assume the mandatory-to-implement `code`, rather than refusing
  // a conformant-in-practice provider over a missing advertisement.
  const responseTypes = strArray(doc, 'response_types_supported');
  if (responseTypes.length > 0 && !responseTypes.some((t) => t.split(' ').includes('code'))) {
    return bad(
      'no_code_response_type',
      'the provider does not advertise the `code` response type; Landfall uses the authorization-code flow exclusively',
    );
  }

  // PKCE. Absent ⇒ refuse: unlike `response_types_supported`, silence here is
  // meaningful. An authorization-code flow without S256 PKCE is interceptable,
  // and this is a per-tenant, customer-configured provider — the one place we
  // cannot assume competent defaults.
  const pkceMethods = strArray(doc, 'code_challenge_methods_supported');
  if (!pkceMethods.includes('S256')) {
    return bad(
      'no_s256_pkce',
      'the provider does not advertise S256 PKCE support; Landfall requires it on every authorization-code flow',
    );
  }

  const advertised = strArray(doc, 'id_token_signing_alg_values_supported');
  const acceptable = (advertised.length > 0 ? advertised : ['RS256']).filter((a): a is AcceptedAlg =>
    (ACCEPTED_ALGS as readonly string[]).includes(a),
  );
  if (acceptable.length === 0) {
    return bad(
      'no_acceptable_alg',
      `the provider advertises no acceptable ID-token signing algorithm (saw: ${advertised.join(', ') || 'none'}); symmetric and unsigned algorithms are refused`,
    );
  }

  return {
    ok: true,
    metadata: {
      issuer,
      authorizationEndpoint: authorizationEndpoint!,
      tokenEndpoint: tokenEndpoint!,
      jwksUri: jwksUri!,
      userinfoEndpoint,
      endSessionEndpoint,
      idTokenSigningAlgValues: acceptable,
      scopesSupported: strArray(doc, 'scopes_supported'),
      resolvedAt: new Date().toISOString(),
    },
  };
}

/** The conventional discovery URL for an issuer, per RFC 8414 / OIDC Discovery. */
export function discoveryUrlFor(issuer: string): string {
  return `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
}
