// Client-side *reading* of the incident-scoped guest/edge session token
// (feature 021/024's `EDGE_SESSION_AUDIENCE` JWT, minted by the share-redeem
// endpoint for named guests).
//
// This does NOT verify anything — the client has no key and needs none. The
// server verifies the token on every request; all the client needs to know is
// which incident the token claims to be scoped to, so the route guard can
// decide whether to even *try* rendering a guarded page with it. A forged
// payload gets a rendered shell whose every API call is refused — exactly
// what an expired real token gets.
//
// Why the guard needs this at all: `GET /me` deliberately rejects guest/edge
// sessions (they are valid only on their incident's routes), so the
// `RequireSession` check — "does /me resolve?" — would bounce every guest
// straight back to sign-in and no guest could ever reach the war room they
// were invited into.

export interface EdgeSessionScope {
  slug: string;
  incidentId: string;
  kind: string | null;
  name: string | null;
}

/** Decode (not verify) an edge/guest session token's scope. `null` for
 * anything that isn't a well-formed edge-scoped JWT. */
export function decodeEdgeScope(token: string | null): EdgeSessionScope | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(
      atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')),
    ) as Record<string, unknown>;
    const edge = payload['edge'] as { slug?: unknown; incidentId?: unknown } | undefined;
    if (!edge || typeof edge.slug !== 'string' || typeof edge.incidentId !== 'string') return null;
    return {
      slug: edge.slug,
      incidentId: edge.incidentId,
      kind: typeof payload['kind'] === 'string' ? payload['kind'] : null,
      name: typeof payload['name'] === 'string' ? payload['name'] : null,
    };
  } catch {
    return null;
  }
}
