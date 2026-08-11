// token-verifier.ts — the ONE token verifier shared by REST (SessionAuthGuard),
// the realtime WebSocket gateway, and the edge-join path (feature 024, US1).
//
// It accepts EITHER of Landfall's two token families and normalizes them to a
// single principal, so an identity accepted on one surface is accepted on all:
//   • native session JWT   — iss `landfall-core`, HS256, signed with the shared
//     AUTH_SESSION_SECRET (magic-link + edge sessions).
//   • Keycloak access token — iss `${KEYCLOAK_URL}/realms/<realm>`, RS256,
//     verified against the realm JWKS. **Landfall personnel only** since
//     feature 043 slice 6 — see `keycloak-org-gate.ts` and `VerifyOptions`.
//
// SECURITY: the algorithm allow-list is pinned PER ISSUER (HS256-only vs
// RS256-only) so an RS256-claimed token can never be verified with the HS
// secret, nor vice-versa (classic alg-confusion). Unknown issuer → reject.
import { createRemoteJWKSet, decodeJwt, jwtVerify, type JWTPayload, type JWTVerifyGetKey, type KeyLike } from 'jose';
import {
  KeycloakOrganizationRefused,
  type KeycloakAcceptanceReason,
  type KeycloakOrgAuthorizer,
} from './keycloak-org-gate';

/** Issuer stamped on native Landfall session tokens (magic-link + edge). */
export const LANDFALL_SESSION_ISSUER = 'landfall-core';

/** Audience marking an incident-scoped EDGE session token (021/024). */
export const EDGE_SESSION_AUDIENCE = 'landfall-edge';

/** The one-incident scope carried by an edge/guest session token. */
export interface EdgeScope {
  slug: string;
  incidentId: string;
}

/** Participant kind derivable from the token alone. */
export type PrincipalKind = 'member' | 'guest';

/**
 * How the person actually proved who they are (feature 043, FR-020).
 * `'api_key'` (feature 102) marks a request authenticated by a personal
 * long-lived API key rather than any interactive sign-in — observable
 * specifically so a future policy (e.g. `sso_required`) can tell the two
 * apart, per FR-011's decision that API keys are a deliberately separate
 * credential class.
 */
export type AuthMethod = 'pwd' | 'tenant_oidc' | 'keycloak' | 'api_key';

/** The caller resolved from any accepted token. */
export interface Principal {
  /**
   * For every credential LANDFALL issues (native, tenant-oidc, CLI) this is the
   * Landfall `User.id` — never an IdP subject. The one exception is a Keycloak
   * access token, which is a third-party token presented directly and whose
   * `sub` is the Keycloak subject; it is resolved to a user through
   * `UserIdentity` (provider `keycloak`) exactly like any other external
   * subject.
   *
   * SECURITY (feature 043): a value arriving here from an external issuer MUST
   * NOT be compared against `User.id`. Doing so is an impersonation primitive
   * the moment customers can mint their own subjects.
   */
  sub: string;
  email?: string;
  displayName?: string;
  kind: PrincipalKind;
  /** Present iff the token is incident-scoped (edge/guest session). */
  edge?: EdgeScope;
  /** Keycloak realm/resource roles, when present. */
  roles?: string[];
  /**
   * Which token family verified this principal. `'api-key'` (feature 102) is
   * NOT a JWT — it is resolved by `SessionAuthGuard`'s separate `lf_key_`-
   * prefix branch (`apps/core-api/src/api-keys/api-key-verifier.ts`), never
   * by this file's JWT verification. It is listed here purely so downstream
   * consumers of `Principal` stay exhaustive over every credential family.
   */
  issuer: 'native' | 'keycloak' | 'tenant-oidc' | 'api-key';
  /**
   * THE ORGANIZATION PIN (feature 043, FR-019). Single-valued and **mandatory**
   * on a session minted through a tenant OIDC provider. Absent on a native
   * session, which may legitimately span every organization the person belongs
   * to. When present, every tenant-scoped route must refuse unless the route's
   * resolved tenant equals it — asserted in the APPLICATION layer, before any
   * query, because row-level security is inert on `dev`.
   *
   * An `'api-key'` principal ALWAYS carries this (feature 102) — a key is
   * minted for exactly one organization and never spans several, unlike an
   * unpinned native browser session.
   */
  tid?: string;
  /** How this person authenticated. Enables `ssoRequired` enforcement (FR-020). */
  amr?: AuthMethod;
  /**
   * Feature 102, FR-012. Present iff `issuer === 'api-key'` — the specific
   * `ApiKey.id` that authenticated this request. Exists so every audit record
   * for a request an API key authenticated is traceable to that key, not
   * merely to its owning user (a compromised-key investigation needs to tell
   * one key's activity apart from the same user's other credentials).
   */
  apiKeyId?: string;
  /**
   * `Organization.sessionGeneration` at issue time. A session whose `sgen` is
   * below the organization's current value is refused, which is how the
   * org-wide "revoke all sessions" action works without a session-table scan
   * (FR-044).
   */
  sgen?: number;
  /**
   * Present ONLY on a Keycloak principal (feature 043 slice 6): which rule let
   * it through. `deprecated-broker-path` is FR-049's dated transition window
   * and MUST be audited by the caller on every single use — that auditing is
   * the whole point of the window being a window rather than a permanent
   * exception.
   */
  keycloakAcceptedVia?: KeycloakAcceptanceReason;
}

/**
 * Reads the edge scope out of verified claims, or `undefined` for a plain
 * session, or `'invalid'` for a token whose audience/scope must NOT be widened
 * to a full session (e.g. an unredeemed join ticket). Fail-closed by default.
 */
export function edgeScopeFromClaims(payload: Record<string, unknown>): EdgeScope | undefined | 'invalid' {
  const aud = payload['aud'];
  const isEdgeAud = aud === EDGE_SESSION_AUDIENCE || (Array.isArray(aud) && aud.includes(EDGE_SESSION_AUDIENCE));
  const edge = payload['edge'] as { slug?: unknown; incidentId?: unknown } | undefined;
  if (aud === undefined && edge === undefined) return undefined; // plain session
  if (isEdgeAud && typeof edge?.slug === 'string' && typeof edge?.incidentId === 'string') {
    return { slug: edge.slug, incidentId: edge.incidentId };
  }
  return 'invalid';
}

/** RS256 verification input for the Keycloak issuer (a JWKS resolver or a key). */
export type KeycloakKeyInput = JWTVerifyGetKey | KeyLike | Uint8Array;

export interface VerifyOptions {
  /** HS256 secret for native tokens (AUTH_SESSION_SECRET as bytes). */
  sessionSecret: Uint8Array;
  /**
   * Keycloak issuer + key source + the FR-050 organization gate; omit the whole
   * object to disable the Keycloak branch (`dev` before feature 044 ran without
   * one at all, and that is a supported state, not a failure).
   *
   * `authorize` is REQUIRED. See `keycloak-org-gate.ts` for why an optional
   * field would have re-created the exact defect this slice removes.
   */
  keycloak?: { issuer: string; keys: KeycloakKeyInput; authorize: KeycloakOrgAuthorizer };
}

function rolesFrom(payload: JWTPayload, clientId?: string): string[] | undefined {
  const realm = (payload['realm_access'] as { roles?: string[] } | undefined)?.roles ?? [];
  const res = clientId
    ? ((payload['resource_access'] as Record<string, { roles?: string[] }> | undefined)?.[clientId]?.roles ?? [])
    : [];
  const all = [...realm, ...res];
  return all.length ? [...new Set(all)] : undefined;
}

/**
 * Verify a bearer token against whichever issuer it claims, normalize to a
 * {@link Principal}. Throws on any invalid/unknown/expired token (default-deny).
 */
export async function verifyLandfallToken(token: string, opts: VerifyOptions): Promise<Principal> {
  let unverifiedIss: string | undefined;
  try {
    unverifiedIss = decodeJwt(token).iss;
  } catch {
    throw new Error('malformed token');
  }

  // --- native session (HS256) ---
  if (unverifiedIss === LANDFALL_SESSION_ISSUER) {
    const { payload } = await jwtVerify(token, opts.sessionSecret, {
      issuer: LANDFALL_SESSION_ISSUER,
      algorithms: ['HS256'],
    });
    if (!payload.sub) throw new Error('token has no subject');
    const scope = edgeScopeFromClaims(payload as Record<string, unknown>);
    if (scope === 'invalid') throw new Error('token audience/scope is not a valid session');
    const sub = payload.sub;
    const kind: PrincipalKind = sub.startsWith('guest:') ? 'guest' : 'member';
    // Feature 043: a native-family session may have been minted by the tenant
    // OIDC callback. It is the SAME token family (HS256, `landfall-core`) —
    // only the `amr`/`tid`/`sgen` claims distinguish it, and `tid` is what the
    // org pin is asserted against downstream.
    const amr = readAuthMethod(payload['amr']);
    const tid = typeof payload['tid'] === 'string' ? (payload['tid'] as string) : undefined;
    const sgen = typeof payload['sgen'] === 'number' ? (payload['sgen'] as number) : undefined;
    // FR-019: the pin is MANDATORY on a tenant-OIDC session. A token claiming
    // `amr: tenant_oidc` without a `tid` is malformed, and accepting it would
    // produce an unpinned session that spans every org the person belongs to —
    // precisely the privilege widening the pin exists to prevent. Fail closed.
    if (amr === 'tenant_oidc' && !tid) {
      throw new Error('tenant-oidc session is missing its mandatory organization pin');
    }
    return {
      sub,
      email: typeof payload['email'] === 'string' ? (payload['email'] as string) : undefined,
      kind,
      ...(scope ? { edge: scope } : {}),
      issuer: amr === 'tenant_oidc' ? 'tenant-oidc' : 'native',
      ...(tid ? { tid } : {}),
      ...(amr ? { amr } : {}),
      ...(sgen !== undefined ? { sgen } : {}),
    };
  }

  // --- Keycloak access token (RS256/JWKS) ---
  if (opts.keycloak && unverifiedIss === opts.keycloak.issuer) {
    const { payload } = await jwtVerify(token, opts.keycloak.keys as JWTVerifyGetKey, {
      issuer: opts.keycloak.issuer,
      algorithms: ['RS256'],
    });
    if (!payload.sub) throw new Error('token has no subject');

    // ⚠️ FR-050 (feature 043 slice 6, task T076). An authentic Keycloak token is
    // NOT sufficient. Keycloak speaks only for Landfall's own personnel — plus,
    // while FR-049's dated window is open, for an organization that was once
    // brokered through it. Anyone else has a password or their organization's
    // own provider, and this branch must refuse them.
    //
    // This runs AFTER signature verification on purpose: an unauthentic token
    // must never reach a database lookup keyed on its subject.
    const acceptance = await opts.keycloak.authorize(payload.sub);
    if (!acceptance.accept) {
      throw new KeycloakOrganizationRefused(acceptance.reason);
    }

    // A Keycloak token never carries our edge audience → always a plain member session.
    return {
      sub: payload.sub,
      email: typeof payload['email'] === 'string' ? (payload['email'] as string) : undefined,
      displayName: typeof payload['name'] === 'string' ? (payload['name'] as string) : undefined,
      kind: 'member',
      roles: rolesFrom(payload),
      issuer: 'keycloak',
      amr: 'keycloak',
      keycloakAcceptedVia: acceptance.reason,
    };
  }

  throw new Error(`unrecognized token issuer: ${unverifiedIss ?? '(none)'}`);
}

/** Narrow an untrusted `amr` claim to the closed set, or `undefined`. */
function readAuthMethod(value: unknown): AuthMethod | undefined {
  return value === 'pwd' || value === 'tenant_oidc' || value === 'keycloak' ? value : undefined;
}

/** Module cache of remote JWK sets keyed by JWKS URL (jose caches keys within). */
const jwksCache = new Map<string, JWTVerifyGetKey>();

/**
 * Build the {@link VerifyOptions.keycloak} input from Keycloak URL + realm,
 * reusing a cached remote JWK set. Used by the REST guard and WS gateway so
 * both accept Keycloak-issued tokens identically.
 */
export function keycloakVerifyInput(url: string, realm: string): { issuer: string; keys: KeycloakKeyInput } {
  const issuer = `${url.replace(/\/$/, '')}/realms/${realm}`;
  const jwksUri = `${issuer}/protocol/openid-connect/certs`;
  let keys = jwksCache.get(jwksUri);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(jwksUri));
    jwksCache.set(jwksUri, keys);
  }
  return { issuer, keys };
}
