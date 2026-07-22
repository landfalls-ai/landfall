// @landfall/auth — enterprise OIDC auth for the Landfall platform.
//
// Landfall is an OIDC relying party to Keycloak: incoming requests carry
// Keycloak-issued JWTs, verified here against the realm JWKS. This library
// provides the request-scoped tenant/caller context, the authN/authZ guards,
// the route decorators, and the tenant-resolution middleware (T017, T018).

export { TenantContext } from './tenant-context';
export { JwtAuthGuard } from './jwt-auth.guard';
export { RolesGuard } from './roles.guard';
export { PoliciesGuard } from './policies.guard';
export { OpenFgaService } from './openfga.service';
export type { RelationTuple } from './openfga.service';
export { TenantContextMiddleware } from './tenant-context.middleware';
export {
  RequireRole,
  RequirePermission,
  CurrentUser,
  CurrentTenant,
  ROLES_METADATA_KEY,
  PERMISSION_METADATA_KEY,
} from './decorators';
export type {
  PermissionObjectType,
  PermissionRequirement,
  RequirePermissionOptions,
} from './decorators';
export { AuthModule } from './auth.module';
export type { AuthenticatedUser, AuthenticatedRequest } from './types';
