// mcp-token.ts — the CONNECTOR CREDENTIAL FAMILY (feature 042, FR-008;
// contracts/oauth.md §5). Deliberately, structurally separate from the platform
// session token that `token-verifier.ts` handles.
//
// ── Why a separate family at all ────────────────────────────────────────────
//
// The connector's authorization server accepts SELF-REGISTERED clients over the
// public internet (RFC 7591): anyone can register an application called
// "Claude", and a manager can be persuaded to approve it. If that consent
// produced an ordinary Landfall session, one tap would hand a stranger's
// application full platform API access — a privilege escalation created by this
// feature, on a public endpoint. So the credential it mints is strictly
// narrower, and is refused everywhere else.
//
//                       Session token            Connector access token
//   iss                 `landfall-core`          `landfall-mcp`
//   aud                 absent / `landfall-edge` `landfall-mcp`
//   key                 AUTH_SESSION_SECRET      MCP_TOKEN_SECRET
//   TTL                 8 h                      30 min
//   claims              user                     user + tid + gid + scope + resource
//   accepted by         REST guard, realtime,    THE CONNECTOR ONLY
//                       edge join
//
// THREE independent mechanisms keep the families apart, and any ONE of them
// alone would suffice:
//
//   1. a distinct SIGNING KEY — a session token cannot verify here, nor the
//      reverse, whatever the claims say;
//   2. a distinct ISSUER — `verifyLandfallToken` rejects an unrecognized `iss`
//      before it looks at anything else, so a connector token is refused by the
//      REST guard, the WebSocket handshake and the edge-join path without any
//      of them needing to know this file exists;
//   3. a distinct AUDIENCE — pinned here and never taught to the session
//      verifier.
//
// `verifyLandfallToken` is deliberately NOT taught about `landfall-mcp`. That
// omission is the design.

import { decodeJwt, jwtVerify } from 'jose';

/** The issuer stamped on every connector credential. NEVER `landfall-core`. */
export const MCP_TOKEN_ISSUER = 'landfall-mcp';

/** The audience stamped on every connector credential. */
export const MCP_TOKEN_AUDIENCE = 'landfall-mcp';

/** The two scopes a connector credential may carry. */
export type McpTokenScope = 'mcp:read' | 'mcp:ack';

/** A verified connector credential. */
export interface McpPrincipal {
  /** The Landfall `User.id` of the manager who consented. */
  sub: string;
  /** The organization this connection may read. NEVER widened after issue. */
  tenantId: string;
  /** The grant — the unit of revocation, re-checked from the database per request. */
  grantId: string;
  /** Exactly what the human approved. */
  scopes: McpTokenScope[];
  /** The RFC 8707 resource URL this credential is bound to. */
  resource: string;
  /** Expiry, seconds since epoch. */
  expiresAt: number;
}

export interface McpVerifyOptions {
  /** `MCP_TOKEN_SECRET` as bytes. NEVER `AUTH_SESSION_SECRET`. */
  secret: Uint8Array;
  /**
   * The resource URL of the endpoint the request actually arrived at. A
   * mismatch is refused, which is what stops a credential minted for
   * organization A being replayed at organization B, or an organization-wide
   * credential being used at an incident-scoped path.
   */
  expectedResource: string;
}

function narrowScopes(raw: unknown): McpTokenScope[] {
  const list =
    typeof raw === 'string' ? raw.split(/\s+/) : Array.isArray(raw) ? raw.map(String) : [];
  const out: McpTokenScope[] = [];
  for (const s of list) {
    if ((s === 'mcp:read' || s === 'mcp:ack') && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * Verify a CONNECTOR access token. Throws on anything that is not one
 * (default-deny).
 *
 * Algorithm-pinned HS256, issuer-pinned, audience-pinned, and resource-checked —
 * mirroring `token-verifier.ts`'s per-issuer pinning discipline, for the same
 * alg-confusion reason.
 */
export async function verifyMcpAccessToken(
  token: string,
  opts: McpVerifyOptions,
): Promise<McpPrincipal> {
  // Refuse anything that is not claiming to be ours BEFORE touching the key, so
  // a session token gets the same refusal as a random string.
  let unverifiedIss: string | undefined;
  try {
    unverifiedIss = decodeJwt(token).iss;
  } catch {
    throw new Error('malformed connector token');
  }
  if (unverifiedIss !== MCP_TOKEN_ISSUER) {
    throw new Error('not a connector token');
  }

  const { payload } = await jwtVerify(token, opts.secret, {
    issuer: MCP_TOKEN_ISSUER,
    audience: MCP_TOKEN_AUDIENCE,
    algorithms: ['HS256'],
  });

  const sub = payload.sub;
  const tenantId = payload['tid'];
  const grantId = payload['gid'];
  const resource = payload['resource'];
  if (typeof sub !== 'string' || sub === '') throw new Error('connector token has no subject');
  if (typeof tenantId !== 'string' || tenantId === '') {
    throw new Error('connector token has no organization pin');
  }
  if (typeof grantId !== 'string' || grantId === '') {
    throw new Error('connector token has no grant');
  }
  if (typeof resource !== 'string' || resource === '') {
    throw new Error('connector token has no resource');
  }
  if (normalizeResource(resource) !== normalizeResource(opts.expectedResource)) {
    // A credential for another organization, or for an incident-scoped path,
    // presented here. Refused with no further detail.
    throw new Error('connector token is not valid for this resource');
  }

  const scopes = narrowScopes(payload['scope']);
  if (scopes.length === 0) throw new Error('connector token carries no usable scope');

  return {
    sub,
    tenantId,
    grantId,
    scopes,
    resource,
    expiresAt: typeof payload.exp === 'number' ? payload.exp : 0,
  };
}

/** Trailing-slash- and case-insensitive-host comparison of two resource URLs. */
function normalizeResource(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/$/, '')}`;
  } catch {
    return url.replace(/\/$/, '');
  }
}
