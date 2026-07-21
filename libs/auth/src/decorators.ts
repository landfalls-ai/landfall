import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { TenantContext } from './tenant-context';
import type { AuthenticatedRequest, AuthenticatedUser } from './types';

/** Metadata key under which {@link RequireRole} stores required roles. */
export const ROLES_METADATA_KEY = 'situ:required-roles';

/**
 * Declares the roles required to invoke a route or controller. Read by
 * {@link RolesGuard}; access is granted when the caller holds at least one
 * (T018, FR-022).
 */
export const RequireRole = (...roles: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_METADATA_KEY, roles);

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
