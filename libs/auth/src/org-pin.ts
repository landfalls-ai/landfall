// org-pin.ts — feature 043, FR-019 / FR-030, tasks T047 + T048.
//
// The organization pin, expressed once as a pure predicate so the REST guard,
// the WebSocket handshake and the MCP gateway assert it identically. A socket
// is as much a tenant boundary as a route; three copies of this rule would be
// three chances to get it wrong.
//
// ── Why this lives in the application layer ────────────────────────────────
// Postgres row-level security is the natural home for "this session may only
// see tenant X". It is not sufficient here: `dev` connects as the database
// superuser, and Postgres exempts superusers from RLS. On the ONLY live
// environment this feature runs on, the database enforces nothing. So the pin
// is asserted here, before any query is issued, and the isolation battery runs
// with RLS explicitly disabled to prove that this — and not the database — is
// what holds the boundary.

/** Raised when a pinned session is presented outside its organization. */
export class OrgPinViolation extends Error {
  constructor(
    readonly reason: 'wrong_tenant' | 'stale_generation' | 'unresolved_tenant',
    message: string,
  ) {
    super(message);
    this.name = 'OrgPinViolation';
  }
}

export interface OrgPinInput {
  /** `principal.tid` — absent for an unpinned (native) session. */
  pinnedTenantId?: string;
  /** `principal.sgen` — the session generation at issue time. */
  sessionGeneration?: number;
  /**
   * The tenant this request actually targets, resolved from the route
   * (`:slug`, `:incidentId`, …) or the socket handshake. `undefined` means the
   * request is not tenant-scoped at all.
   */
  routeTenantId?: string;
  /** `Organization.sessionGeneration` as it stands NOW. */
  currentSessionGeneration?: number;
}

/**
 * Assert that a pinned session may act on this request. Throws
 * {@link OrgPinViolation} otherwise; returns silently for an unpinned session
 * (a native session legitimately spans every organization its owner belongs
 * to, and is constrained by membership + policy checks instead).
 *
 * Fail-closed in both directions:
 *  - a pinned session on a route whose tenant cannot be resolved is refused,
 *    because "we could not tell which organization this touches" is not a
 *    reason to allow it;
 *  - a `sgen` below the organization's current generation is refused, which is
 *    how org-wide session revocation takes effect (FR-044).
 */
export function assertOrgPin(input: OrgPinInput): void {
  const { pinnedTenantId } = input;
  if (!pinnedTenantId) return;

  if (!input.routeTenantId) {
    throw new OrgPinViolation(
      'unresolved_tenant',
      'a tenant-pinned session was presented on a request whose organization could not be resolved',
    );
  }
  if (input.routeTenantId !== pinnedTenantId) {
    throw new OrgPinViolation(
      'wrong_tenant',
      'a tenant-pinned session was presented on a resource belonging to another organization',
    );
  }
  const current = input.currentSessionGeneration;
  if (current !== undefined && (input.sessionGeneration ?? -1) < current) {
    throw new OrgPinViolation(
      'stale_generation',
      'this session was revoked by an organization-wide revocation',
    );
  }
}
