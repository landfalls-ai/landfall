import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  SetMetadata,
} from '@nestjs/common';
import { TenantContext } from './tenant-context';
import type { AuthenticatedRequest, AuthenticatedUser } from './types';

/** Metadata key under which {@link RequireRole} stores required roles. */
export const ROLES_METADATA_KEY = 'landfall:required-roles';

/** Metadata key under which {@link RequirePermission} stores its requirement. */
export const PERMISSION_METADATA_KEY = 'landfall:required-permission';

/** The kind of object a permission is checked against in OpenFGA. */
export type PermissionObjectType = 'organization' | 'incident';

/** Options describing how {@link PoliciesGuard} resolves the target object. */
export interface RequirePermissionOptions {
  /** Which OpenFGA object type the relation is checked against. */
  objectType: PermissionObjectType;
  /**
   * Route param carrying the object id. For `incident` this defaults to `id`;
   * for `organization` it names the slug param used to resolve the tenant id
   * (defaults to `slug`) when no {@link TenantContext.tenantId} is present.
   */
  param?: string;
  /**
   * When the target object is **confirmed not to exist** — the lookup ran and
   * returned nothing, most commonly an `organization` slug with no such row —
   * let the request through instead of the default `ForbiddenException`. There
   * is no tuple to check against a nonexistent object, so "not allowed" and
   * "does not exist" collapse to the same answer anyway — this just lets the
   * handler's own logic be the one to say so, which matters for a route whose
   * design requires an unknown organization and a known-but-disabled one to be
   * indistinguishable responses (declared-intent, story #192/#231). Default
   * `false`: every other route keeps the guard's default-deny
   * `ForbiddenException`.
   *
   * Narrow by construction, and deliberately so: this applies ONLY to
   * confirmed absence. A lookup that *errored* (or a route carrying no param
   * to resolve from) still denies, because "we could not find out" is not
   * evidence of absence — treating it as such would turn a transient database
   * failure into a skipped permission check. {@link PoliciesGuard} keeps the
   * two apart; do not widen it back into one "unresolved" signal.
   */
  notFoundOnUnresolved?: boolean;
}

/** The requirement stored by {@link RequirePermission} and read by the guard. */
export interface PermissionRequirement extends RequirePermissionOptions {
  /** The OpenFGA relation the caller must hold on the resolved object. */
  relation: string;
}

/**
 * Declares the roles required to invoke a route or controller. Read by
 * {@link RolesGuard}; access is granted when the caller holds at least one
 * (T018, FR-022).
 */
export const RequireRole = (...roles: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_METADATA_KEY, roles);

/**
 * Declares a fine-grained permission required to invoke a route or controller
 * (US4, T049). Read by {@link PoliciesGuard}, which resolves the target object
 * (an organization or incident) from the request and asks OpenFGA whether the
 * caller holds `relation` on it. Access is default-deny.
 *
 * @example `@RequirePermission('approver', { objectType: 'incident' })`
 * @example `@RequirePermission('admin', { objectType: 'organization' })`
 */
export const RequirePermission = (
  relation: string,
  opts: RequirePermissionOptions,
): MethodDecorator & ClassDecorator =>
  SetMetadata<string, PermissionRequirement>(PERMISSION_METADATA_KEY, {
    relation,
    objectType: opts.objectType,
    param: opts.param,
    notFoundOnUnresolved: opts.notFoundOnUnresolved,
  });

/**
 * Param decorator returning the authenticated {@link AuthenticatedUser} (as set
 * by {@link JwtAuthGuard}), or `undefined` when the route is unauthenticated.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser | undefined => {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    return request.user;
  },
);

/**
 * Reads the organization tenant id that {@link PoliciesGuard} resolved and
 * checked for this request (see `AuthenticatedRequest.orgTenant`).
 *
 * Use it in place of calling `resolveTenantIdBySlug` in a handler: the lookup
 * already happened in the guard, and the handler then acts on exactly the
 * tenant the caller was authorized against.
 *
 * - Throws `ServiceUnavailableException` when the guard's lookup errored
 *   (reachable only on the edge short-circuit, which does not deny on it).
 * - Throws `NotFoundException` when the slug names no organization (only
 *   possible past the guard on a `notFoundOnUnresolved` route).
 * - Throws `InternalServerErrorException` when the guard resolved nothing,
 *   which means the route has no `organization` `@RequirePermission`. That is
 *   a wiring mistake, so it fails loudly rather than returning `undefined`.
 */
export const OrgTenantId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string =>
    orgTenantIdOf(context.switchToHttp().getRequest<AuthenticatedRequest>()),
);

/** The value behind {@link OrgTenantId}, for callers holding the request. */
export function orgTenantIdOf(request: Pick<AuthenticatedRequest, 'orgTenant'>): string {
  const org = request.orgTenant;
  if (!org) {
    throw new InternalServerErrorException(
      '@OrgTenantId() needs an organization @RequirePermission and PoliciesGuard on the route',
    );
  }
  if (org.lookupFailed) {
    throw new ServiceUnavailableException('The organization could not be resolved; retry');
  }
  if (!org.tenantId) {
    throw new NotFoundException(`Organization not found: ${org.slug}`);
  }
  return org.tenantId;
}

/**
 * Param decorator returning the request-scoped {@link TenantContext}, or a
 * single field from it when a key is passed — e.g. `@CurrentTenant('tenantId')`.
 */
export const CurrentTenant = createParamDecorator(
  (
    field: keyof TenantContext | undefined,
    context: ExecutionContext,
  ): TenantContext | TenantContext[keyof TenantContext] | undefined => {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const tenant = request.tenantContext;
    if (!tenant) {
      return undefined;
    }
    return field ? tenant[field] : tenant;
  },
);
