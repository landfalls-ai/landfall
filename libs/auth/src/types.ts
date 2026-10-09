/**
 * Shared HTTP/auth typing for the `@landfall/auth` library.
 *
 * These minimal shapes avoid a hard dependency on `express` types while giving
 * the guards, middleware and param decorators a well-typed request object.
 */
import type { TenantContext } from './tenant-context';

/** The authenticated caller, as resolved from a verified Keycloak JWT. */
export interface AuthenticatedUser {
  /** Keycloak subject (stable user id). */
  sub: string;
  /** Email claim, when present in the token. */
  email?: string;
  /** Flattened realm + client roles granted to the caller. */
  roles: string[];
  /** Incident scope, iff this is an edge/guest session token (feature 021/024). */
  edge?: { slug: string; incidentId: string };
  /** member | guest, when resolved from the token (feature 024). */
  kind?: 'member' | 'guest';
}

/**
 * The subset of the incoming HTTP request the auth layer reads from and writes
 * to. Kept structural so it is satisfied by Express (and compatible) requests.
 */
export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  /** Route params, when a matched route populated them. */
  params?: Record<string, string | undefined>;
  /** Path portion of the URL (no query string), when the adapter provides it. */
  path?: string;
  /** Raw request URL (may include the query string). */
  url?: string;
  originalUrl?: string;
  /** Populated by {@link JwtAuthGuard} on successful verification. */
  user?: AuthenticatedUser;
  /** The request-scoped {@link TenantContext}, attached for param decorators. */
  tenantContext?: TenantContext;
  /**
   * The organization {@link PoliciesGuard} checked this request against, set
   * whenever it resolves an `organization` requirement. `tenantId` is `null`
   * when the slug names no organization (only reachable past the guard on a
   * `notFoundOnUnresolved` route). Read it with `@OrgTenantId()` instead of
   * resolving the slug again in the handler. `lookupFailed` marks a lookup
   * that errored (only reachable past the guard on the edge short-circuit).
   */
  orgTenant?: { slug: string; tenantId: string | null; lookupFailed?: true };
}
