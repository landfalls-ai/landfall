import {
  createParamDecorator,
  ExecutionContext,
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
